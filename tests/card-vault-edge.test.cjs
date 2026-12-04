const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createTestPasskeyVaultEnv, enrollReadyVault } = require('./card-vault-fixture.cjs');
const cardInput = { alias: 'Visa', bin_6: '411111', card_last4: '1111', fullPan: '4111111111111111', funding_type: 'HYBRID' };
async function createCard(env) {
  assert.equal((await env.service.createCardWithOptionalSecret(cardInput)).success, true);
  const card = env.db.getCards()[0];
  return { cardId: card.id, cardUid: card.card_uid };
}
async function exportVerifiedBackup(env) {
  const result = await env.service.createPortableRecoveryContainerFile({ recoveryPassphrase: env.recoveryPassphrase });
  assert.equal(result.success, true, JSON.stringify(result));
  const backup = result.data;
  const proof = { filePath: backup.filePath, recoveryPassphrase: env.recoveryPassphrase, recoveryKeyDisplay: backup.recoveryKeyDisplay };
  assert.equal((await env.service.verifyPortableRecoveryContainerFromDisk(proof)).success, true);
  return proof;
}

test('V2 recovery rebuilds a fresh DB/device directly in V2 and can copy restored PAN with its new passkey', async (context) => {
  const original = await enrollReadyVault(context);
  await createCard(original);
  const recovery = await exportVerifiedBackup(original);
  const fresh = await createTestPasskeyVaultEnv(context);
  const result = await fresh.service.restoreVaultFromRecoveryContainer({ ...recovery, enrollNewPasskeyLabel: 'Replacement iPhone' });
  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.data.mode, 'V2_PASSKEY');
  assert.equal(result.data.restoredSecretsCount, 1);
  const restored = fresh.db.getCards()[0];
  assert.equal(restored.funding_type, 'HYBRID');
  assert.equal((await fresh.service.copyCardNumber({ cardId: restored.id, cardUid: restored.card_uid })).success, true);
  assert.equal(fresh.clipboardWrites[0].pan, cardInput.fullPan);
});

test('V2 lost-phone recovery replaces protectors on existing DB and discards the old device key only after commit', async (context) => {
  const env = await enrollReadyVault(context);
  const proof = await createCard(env);
  const recovery = await exportVerifiedBackup(env);
  const previousKeyFile = env.deviceKeyStore.getFilePath();
  env.passkeyMock.credentials.clear();
  const result = await env.service.restoreVaultFromRecoveryContainer({ ...recovery, enrollNewPasskeyLabel: 'Replacement iPhone' });
  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(fs.existsSync(previousKeyFile), false);
  assert.equal((await env.service.copyCardNumber(proof)).success, true);
  assert.equal(env.service.getStatus().activeCredentialsCount, 1);
});

test('V2 stale backup cannot reset generations, mark newer secrets backed up, or overwrite existing vault during restore', async (context) => {
  const env = await enrollReadyVault(context);
  const staleProof = { filePath: env.backup.filePath, recoveryPassphrase: env.recoveryPassphrase, recoveryKeyDisplay: env.backup.recoveryKeyDisplay };
  const cardProof = await createCard(env);
  const generation = env.db.getCardVaultPolicyRow().dataGeneration;
  assert.equal((await env.service.verifyPortableRecoveryContainerFromDisk(staleProof)).success, false);
  assert.equal((await env.service.restoreVaultFromRecoveryContainer(staleProof)).success, false);
  assert.equal(env.db.getCardVaultPolicyRow().dataGeneration, generation);
  assert.equal((await env.service.copyCardNumber(cardProof)).success, true);
});

test('V2 wrong recovery factors and canceled new enrollment never mutate DB or old device key', async (context) => {
  const env = await enrollReadyVault(context);
  const cardProof = await createCard(env);
  const recovery = await exportVerifiedBackup(env);
  const originalKeyPath = env.deviceKeyStore.getFilePath();
  const originalKey = fs.readFileSync(originalKeyPath);
  assert.equal((await env.service.restoreVaultFromRecoveryContainer({ ...recovery, recoveryPassphrase: 'WrongPassphraseHere#2026' })).success, false);
  env.passkeyMock.setGetAssertionDelayMs(80);
  const pending = env.service.restoreVaultFromRecoveryContainer(recovery);
  await new Promise((resolve) => setTimeout(resolve, 5));
  env.service.cancelActivePasskeyCeremony();
  assert.equal((await pending).success, false);
  assert.deepEqual(fs.readFileSync(originalKeyPath), originalKey);
  env.passkeyMock.setGetAssertionDelayMs(0);
  assert.equal((await env.service.copyCardNumber(cardProof)).success, true);
});

test('V2 canceled readback and owned file dialogs cannot complete after hard lifecycle cancellation', async (context) => {
  const env = await enrollReadyVault(context);
  const proof = { filePath: env.backup.filePath, recoveryPassphrase: env.recoveryPassphrase, recoveryKeyDisplay: env.backup.recoveryKeyDisplay };
  const verifying = env.service.verifyPortableRecoveryContainerFromDisk(proof);
  env.service.cancelActivePasskeyCeremony();
  assert.equal((await verifying).success, false);
  let finishSelection;
  const selection = env.service.selectRecoveryFile(() => new Promise((resolve) => { finishSelection = resolve; }));
  assert.equal(env.service.handleSecurityLifecycleEvent('window_blur').keptActiveCeremony, true);
  env.service.handleSecurityLifecycleEvent('window_hide');
  finishSelection({ filePath: 'ignored' });
  assert.equal((await selection).success, false);
});

test('V2 persistence failure before clipboard never exposes PAN; retry remains possible', async (context) => {
  const env = await enrollReadyVault(context);
  const proof = await createCard(env);
  const persist = env.db.persistDatabase;
  env.db.persistDatabase = () => { throw new Error('simulated disk failure'); };
  const result = await env.service.copyCardNumber(proof);
  env.db.persistDatabase = persist;
  assert.equal(result.success, false);
  assert.equal(env.clipboardWrites.length, 0);
  assert.equal((await env.service.copyCardNumber(proof)).success, true);
});

test('V2 failed initial setup commit leaves neither configuration nor orphan device key', async (context) => {
  const env = await createTestPasskeyVaultEnv(context);
  env.db.persistDatabase = () => { throw new Error('simulated setup disk failure'); };
  const result = await env.service.enrollPasskeyCredential({ label: 'Primary iPhone' });
  assert.equal(result.success, false);
  assert.equal(env.db.getCardVaultConfigRow(), null);
  assert.equal(env.deviceKeyStore.exists(), false);
});

test('V2 failed recovery commit preserves the old working vault and removes the staged device key', async (context) => {
  const env = await enrollReadyVault(context);
  const proof = await createCard(env);
  const recovery = await exportVerifiedBackup(env);
  const originalPath = env.deviceKeyStore.getFilePath();
  const originalBytes = fs.readFileSync(originalPath);
  const persist = env.db.persistDatabase;
  env.db.persistDatabase = () => { throw new Error('simulated restore disk failure'); };
  assert.equal((await env.service.restoreVaultFromRecoveryContainer(recovery)).success, false);
  env.db.persistDatabase = persist;
  assert.deepEqual(fs.readFileSync(originalPath), originalBytes);
  assert.equal(fs.readdirSync(env.vaultDir).length, 1);
  assert.equal((await env.service.copyCardNumber(proof)).success, true);
});

test('V2 recovery refuses a wrong RecoveryKey or modified ciphertext', async (context) => {
  const env = await enrollReadyVault(context);
  const proof = { filePath: env.backup.filePath, recoveryPassphrase: env.recoveryPassphrase, recoveryKeyDisplay: env.backup.recoveryKeyDisplay };
  const wrongKey = '0'.repeat(64);
  assert.equal((await env.service.verifyPortableRecoveryContainerFromDisk({ ...proof, recoveryKeyDisplay: wrongKey })).success, false);
  const container = JSON.parse(fs.readFileSync(proof.filePath, 'utf8'));
  container.outerCiphertextBase64 = Buffer.alloc(64).toString('base64');
  fs.writeFileSync(proof.filePath, JSON.stringify(container));
  assert.equal((await env.service.verifyPortableRecoveryContainerFromDisk(proof)).success, false);
});
