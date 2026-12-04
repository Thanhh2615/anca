const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

async function createDatabase(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-vault-db-test-'));
  const filePath = path.join(directory, 'account.sqlite');
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(filePath, undefined, credentialStorage);
  await database.init();
  return database;
}

test('saving a card tolerates a transient Windows file lock without inserting it twice', { skip: process.platform !== 'win32' }, async (context) => {
  const database = await createDatabase(context);
  const originalRename = fs.renameSync;
  const attempts = { count: 0 };
  context.mock.method(fs, 'renameSync', (...args) => {
    attempts.count += 1;
    if (attempts.count < 3) throw Object.assign(new Error('Temporary Windows sharing lock'), { code: 'EPERM' });
    return originalRename(...args);
  });
  const cardId = database.createCard({ alias: 'Retry card', bin_6: '411111', card_last4: '1111' });
  assert.equal(database.getCards().length, 1);
  assert.equal(database.getCardById(cardId).alias, 'Retry card');
});

test('a persistent Windows file lock keeps the previous cards intact and a later retry inserts only once', async (context) => {
  const database = await createDatabase(context);
  const originalRename = fs.renameSync;
  const locked = { active: true };
  context.mock.method(fs, 'renameSync', (...args) => {
    if (locked.active) throw Object.assign(new Error('Persistent Windows sharing lock'), { code: 'EPERM' });
    return originalRename(...args);
  });
  const input = { alias: 'Retry after failure', bin_6: '411111', card_last4: '1111' };
  assert.throws(() => database.createCard(input), { code: 'EPERM' });
  assert.equal(database.getCards().length, 0);
  locked.active = false;
  database.createCard(input);
  assert.equal(database.getCards().length, 1);
});

test('card funding type survives create, edit and JSON backup without guessing old cards', async context => {
  const database = await createDatabase(context);
  const oldId = database.createCard({ alias: 'Unclassified card', bin_6: '411111', card_last4: '1111' });
  assert.equal(database.getCardById(oldId).funding_type, null);
  const cardId = database.createCard({ alias: 'Hybrid card', bin_6: '411111', card_last4: '1111', funding_type: 'HYBRID' });
  assert.equal(database.getCardById(cardId).funding_type, 'HYBRID');
  database.updateCard(cardId, { funding_type: 'DEBIT' });
  assert.equal(database.getCards().find(card => card.id === cardId).funding_type, 'DEBIT');
  const backup = database.exportAllData();
  assert.equal(backup.bank_cards.find(card => card.id === cardId).funding_type, 'DEBIT');
  database.importAllData(backup);
  assert.equal(database.getCardById(cardId).funding_type, 'DEBIT');
  database.updateCard(cardId, { funding_type: null });
  assert.equal(database.getCardById(cardId).funding_type, null);
});

test('Phase 1.3: bank_cards gets stable card_uid, projection allowlist excludes secrets, and export/import guards protect vault', async (context) => {
  const database = await createDatabase(context);

  const cardId1 = database.createCard({
    alias: 'Primary Visa',
    bin_6: '411122',
    card_last4: '4444',
    bank_name: 'Vietcombank',
    card_type: 'VISA',
    expiry_month_year: '12/29',
  });
  const cardId2 = database.createCard({
    alias: 'Secondary Master',
    bin_6: '510995',
    card_last4: '8888',
  });

  const cards = database.getCards();
  assert.equal(cards.length, 2);
  const c1 = cards.find((c) => c.id === cardId1);
  const c2 = cards.find((c) => c.id === cardId2);

  // Stable card_uid must exist and be distinct UUIDs
  assert.ok(typeof c1.card_uid === 'string' && c1.card_uid.length >= 16);
  assert.ok(typeof c2.card_uid === 'string' && c2.card_uid.length >= 16);
  assert.notEqual(c1.card_uid, c2.card_uid);
  assert.equal(c1.has_full_number, false);
  assert.equal(c1.has_secret_note, false);

  // Rejects alias or notes containing raw PAN/CVV pattern in createCard / updateCard
  assert.throws(
    () => database.createCard({ alias: '4111222233334444|12/28|123', bin_6: '411122', card_last4: '4444' }),
    /PAN|CVV|bí mật/i
  );
  assert.throws(
    () => database.updateCard(cardId1, { notes: 'My full card is 4111 2222 3333 4444' }),
    /PAN|CVV|bí mật/i
  );

  // Store vault config & auth & secret in atomic transaction
  const vaultId = crypto.randomUUID();
  const keyId = crypto.randomUUID();
  const deviceKeyId = crypto.randomUUID();
  const dummyConfigEnvelope = {
    version: 1,
    vaultId,
    keyId,
    deviceKeyId,
    saltBase64: crypto.randomBytes(16).toString('base64'),
    kdfProfile: { memoryCost: 65536, timeCost: 3, parallelism: 4, outputLen: 32 },
    innerNonceBase64: crypto.randomBytes(12).toString('base64'),
    innerTagBase64: crypto.randomBytes(16).toString('base64'),
    outerNonceBase64: crypto.randomBytes(12).toString('base64'),
    outerTagBase64: crypto.randomBytes(16).toString('base64'),
    outerCiphertextBase64: crypto.randomBytes(32).toString('base64'),
  };
  const dummyAuthEnvelope = {
    formatVersion: 1,
    vaultId,
    deviceKeyId,
    nonceBase64: crypto.randomBytes(12).toString('base64'),
    tagBase64: crypto.randomBytes(16).toString('base64'),
    ciphertextBase64: crypto.randomBytes(64).toString('base64'),
  };

  database.installPasskeyVaultTransaction({
    vaultId,
    cryptoVersion: 2,
    mode: 'V2_PASSKEY',
    credential: { credentialId: 'test-id', label: 'Fixture', rpId: 'anca.local', cosePublicKeyBase64: 'fixture', signCount: 1, transports: [], prfSupported: true, protectorId: crypto.randomUUID(), prfSaltBase64: crypto.randomBytes(32).toString('base64'), protectorGeneration: 1, protectorEnvelopeJson: '{}' },
    canaryRecordJson: '{}', recoveryContainerId: null, recoveryFilePath: null, recoveryVerifiedAt: null, dataGeneration: 1, secrets: [],
    keyId,
    deviceKeyId,
    configEnvelopeJson: JSON.stringify(dummyConfigEnvelope),
    authEnvelopeJson: JSON.stringify(dummyAuthEnvelope),
  });

  const panRecord = {
    formatVersion: 1,
    keyId,
    recordVersion: 1,
    nonceBase64: crypto.randomBytes(12).toString('base64'),
    tagBase64: crypto.randomBytes(16).toString('base64'),
    ciphertextBase64: crypto.randomBytes(32).toString('base64'),
  };

  database.upsertCardVaultSecretTransaction({
    cardId: cardId1,
    cardUid: c1.card_uid,
    keyId,
    recordVersion: 1,
    panRecordJson: JSON.stringify(panRecord),
    noteRecordJson: null,
  });

  // Projection check: getCards shows has_full_number = true, never leaks panRecordJson or ciphertext
  const updatedCards = database.getCards();
  const updatedC1 = updatedCards.find((c) => c.id === cardId1);
  assert.equal(updatedC1.has_full_number, true);
  assert.equal(updatedC1.has_secret_note, false);
  assert.equal('pan_record_json' in updatedC1, false);
  assert.equal(JSON.stringify(updatedCards).includes(panRecord.ciphertextBase64), false);

  // Export check: exportAllData never includes vault config, auth state, or card secrets
  const exported = database.exportAllData();
  const exportedJson = JSON.stringify(exported);
  assert.equal('card_vault_config' in exported, false);
  assert.equal('card_vault_auth' in exported, false);
  assert.equal('card_vault_secrets' in exported, false);
  assert.equal(exportedJson.includes(panRecord.ciphertextBase64), false);
  assert.equal(exportedJson.includes(dummyConfigEnvelope.outerCiphertextBase64), false);

  // Import check: generic importAllData is blocked when vault has protected PAN secrets
  assert.throws(
    () => database.importAllData(exported),
    /kho thẻ đang chứa số thẻ đầy đủ|vault/i
  );

  // Delete check: unauthenticated deleteCard(cardId1) is blocked when card has protected PAN secret
  assert.throws(
    () => database.deleteCard(cardId1),
    /xác thực 2FA|bảo vệ/i
  );

  // Delete legacy card without secret works normally
  assert.equal(database.deleteCard(cardId2), true);
});
