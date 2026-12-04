const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTestPasskeyVaultEnv, enrollReadyVault } = require('./card-vault-fixture.cjs');

const pan = '4111111111111111';
const createInput = { alias: 'Primary Visa', bin_6: '411111', card_last4: '1111', fullPan: pan, secretNote: 'Private note' };
const proofFor = (card) => ({ cardId: card.id, cardUid: card.card_uid });
async function storeCard(env) {
  const created = await env.service.createCardWithOptionalSecret(createInput);
  assert.equal(created.success, true, JSON.stringify(created));
  return env.db.getCards()[0];
}

test('V2 setup requires verified recovery before storing PAN, then supports per-action copy/reveal/delete', async (context) => {
  const pending = await createTestPasskeyVaultEnv(context);
  assert.equal((await pending.service.enrollPasskeyCredential({ label: 'iPhone' })).success, true);
  assert.equal(pending.service.getStatus().state, 'SETUP_PENDING');
  const denied = await pending.service.createCardWithOptionalSecret(createInput);
  assert.equal(denied.success, false);
  assert.equal(denied.error.code, 'RECOVERY_NOT_VERIFIED');
  assert.equal(pending.db.getCards().length, 0);

  const env = await enrollReadyVault(context);
  const card = await storeCard(env);
  assert.equal(env.service.getStatus().mode, 'V2_PASSKEY');
  assert.equal(env.service.getStatus().recoveryStatus, 'STALE_BACKUP_REQUIRED');
  assert.equal(env.db.exportAllData().card_vault_secrets, undefined);
  assert.equal(JSON.stringify(env.db.exportAllData()).includes(pan), false);
  assert.throws(() => env.db.deleteCard(card.id), /bảo vệ|Passkey/i);
  const revealed = await env.service.revealCardNumber(proofFor(card));
  assert.equal(revealed.success, true, JSON.stringify(revealed));
  assert.equal(revealed.data.fullPan, pan);
  assert.equal(revealed.data.secretNote, 'Private note');
  const copied = await env.service.copyCardNumber(proofFor(card));
  assert.equal(copied.success, true, JSON.stringify(copied));
  assert.equal('fullPan' in copied.data, false);
  assert.equal(env.clipboardWrites[0].pan, pan);
  assert.equal(env.clipboardWrites[0].ttlSeconds, 60);
  assert.equal((await env.service.deleteProtectedCard(proofFor(card))).success, true);
  assert.equal(env.db.getCards().length, 0);
});

test('V2 concurrent operations are blocked; owned-dialog blur preserves assertion and hard lock cancels it', async (context) => {
  const env = await enrollReadyVault(context);
  const card = await storeCard(env);
  env.passkeyMock.setGetAssertionDelayMs(60);
  const copy = env.service.copyCardNumber(proofFor(card));
  assert.equal(env.service.getCeremonyState(), 'AwaitingNative');
  const parallel = await env.service.revealCardNumber(proofFor(card));
  assert.equal(parallel.success, false);
  assert.equal(parallel.error.code, 'CONCURRENT_REQUEST');
  assert.equal(env.service.handleSecurityLifecycleEvent('window_blur').keptActiveCeremony, true);
  assert.equal((await copy).success, true);
  const secondCopy = env.service.copyCardNumber(proofFor(card));
  env.service.handleSecurityLifecycleEvent('os_lock_screen');
  assert.equal((await secondCopy).success, false);
  assert.equal(env.clipboardWrites.length, 1);
  assert.equal(env.getClipboardClearedCount(), 1);
});

test('V2 new-card assertion cancellation never inserts partial metadata or ciphertext', async (context) => {
  const env = await enrollReadyVault(context);
  env.passkeyMock.setGetAssertionDelayMs(60);
  const creating = env.service.createCardWithOptionalSecret(createInput);
  env.service.cancelActivePasskeyCeremony();
  assert.equal((await creating).success, false);
  assert.equal(env.db.getCards().length, 0);
  assert.equal(env.db.getAllCardVaultSecrets().length, 0);
});

test('V2 backup passkey decrypts existing cards, revoked credentials cannot unlock and the last key cannot be revoked', async (context) => {
  const env = await enrollReadyVault(context);
  const card = await storeCard(env);
  const backup = await env.service.enrollPasskeyCredential({ label: 'Backup iPhone', existingCredentialId: env.credentialId });
  assert.equal(backup.success, true, JSON.stringify(backup));
  const backupId = backup.data.credential.credentialId;
  const copied = await env.service.copyCardNumber({ ...proofFor(card), credentialId: backupId });
  assert.equal(copied.success, true, JSON.stringify(copied));
  assert.equal((await env.service.revokePasskeyCredential({ targetCredentialId: env.credentialId, authorizingCredentialId: backupId })).success, true);
  assert.equal((await env.service.copyCardNumber({ ...proofFor(card), credentialId: env.credentialId })).success, false);
  assert.equal((await env.service.revokePasskeyCredential({ targetCredentialId: backupId, authorizingCredentialId: backupId })).success, false);
});

test('V2 assertions reject zero PRF, wrong signature, missing UV and replay before clipboard side effects', async (context) => {
  const env = await enrollReadyVault(context);
  const card = await storeCard(env);
  env.passkeyMock.setForceZeroPrf(true);
  const zeroPrf = await env.service.copyCardNumber(proofFor(card));
  assert.equal(zeroPrf.success, false);
  assert.equal(zeroPrf.error.code, 'PASSKEY_PRF_UNAVAILABLE');
  env.passkeyMock.setForceZeroPrf(false);
  const getAssertion = env.passkeyMock.adapter.getAssertion;
  for (const mutate of [
    (assertion) => ({ ...assertion, signature: Buffer.alloc(64) }),
    (assertion) => { assertion.authenticatorData[32] = 1; return assertion; },
    (assertion) => ({ ...assertion, credentialIdBase64: 'foreign-key' }),
  ]) {
    env.passkeyMock.adapter.getAssertion = async (...args) => mutate(await getAssertion(...args));
    assert.equal((await env.service.copyCardNumber(proofFor(card))).success, false);
  }
  let cached;
  env.passkeyMock.adapter.getAssertion = async (...args) => { cached ??= await getAssertion(...args); return { ...cached, prfOutput32: Buffer.from(cached.prfOutput32) }; };
  assert.equal((await env.service.copyCardNumber(proofFor(card))).success, true);
  assert.equal((await env.service.copyCardNumber(proofFor(card))).success, false);
  assert.equal(env.clipboardWrites.length, 1);
});

test('V2 startup without PRF support or invalid enrollment signature leaves no config or device key', async (context) => {
  const env = await createTestPasskeyVaultEnv(context);
  const capability = env.passkeyMock.adapter.getCapabilityReport;
  env.passkeyMock.adapter.getCapabilityReport = () => ({ ...capability(), prfSupported: false });
  assert.equal((await env.service.enrollPasskeyCredential({ label: 'iPhone' })).success, false);
  env.passkeyMock.adapter.getCapabilityReport = capability;
  const getAssertion = env.passkeyMock.adapter.getAssertion;
  env.passkeyMock.adapter.getAssertion = async (...args) => ({ ...await getAssertion(...args), signature: Buffer.alloc(64) });
  assert.equal((await env.service.enrollPasskeyCredential({ label: 'iPhone' })).success, false);
  assert.equal(env.db.getCardVaultConfigRow(), null);
  assert.equal(env.deviceKeyStore.exists(), false);
});


test('V2 enrollment rejects unstable PRF output before committing the vault', async (context) => {
  const env = await createTestPasskeyVaultEnv(context);
  const getAssertion = env.passkeyMock.adapter.getAssertion;
  env.passkeyMock.adapter.getAssertion = async (...args) => ({ ...await getAssertion(...args), prfOutput32: require('node:crypto').randomBytes(32) });
  const enrolled = await env.service.enrollPasskeyCredential({ label: 'Unstable PRF device' });
  assert.equal(enrolled.success, false);
  assert.equal(env.db.getCardVaultConfigRow(), null);
});
