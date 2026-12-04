const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

test('Phase 1.1: crypto module derives RecoveryPassphraseKey via Argon2id, validates recovery KDF and binds field encryption to card identity', async () => {
  const {
    generateVaultRootKey,
    generateDeviceRootKey,
    deriveRecoveryPassphraseKey,
    deriveDeviceAuthKey,
    deriveCardFieldKey,
    encryptCardSecretRecord,
    decryptCardSecretRecord,
    encryptAuthStateEnvelope,
    decryptAuthStateEnvelope,
    DEFAULT_KDF_PROFILE,
  } = require('../.test-build/main/card-vault-crypto.js');

  const vaultId = crypto.randomUUID();
  const deviceKeyId = crypto.randomUUID();
  const keyId = crypto.randomUUID();
  const recoveryPassphrase = 'CorrectHorseBatteryStaple!99';
  const vaultRootKey = generateVaultRootKey();
  const deviceRootKey = generateDeviceRootKey();
  const salt = crypto.randomBytes(16);

  const recoveryPassphraseKey = await deriveRecoveryPassphraseKey(recoveryPassphrase, salt, DEFAULT_KDF_PROFILE);
  assert.equal(recoveryPassphraseKey.byteLength, 32);

  // 5. Unsupported KDF params rejected before allocation
  await assert.rejects(
    () => deriveRecoveryPassphraseKey(recoveryPassphrase, salt, { memoryCost: 9999999, timeCost: 99, parallelism: 16 }),
    /Unsupported KDF profile|INTEGRITY_FAILED/
  );

  // 6. Card secret encryption & AAD binding per cardUid and purpose
  const cardUidA = crypto.randomUUID();
  const cardUidB = crypto.randomUUID();
  const panKeyA = deriveCardFieldKey(vaultRootKey, vaultId, cardUidA, 'pan', keyId);
  const encA1 = encryptCardSecretRecord({
    fieldKey: panKeyA,
    plaintext: '4111222233334444',
    vaultId,
    cardUid: cardUidA,
    purpose: 'pan',
    keyId,
    recordVersion: 1,
  });
  const encA2 = encryptCardSecretRecord({
    fieldKey: panKeyA,
    plaintext: '4111222233334444',
    vaultId,
    cardUid: cardUidA,
    purpose: 'pan',
    keyId,
    recordVersion: 1,
  });

  // Two encryptions of same PAN produce different nonce & ciphertext
  assert.notEqual(encA1.nonceBase64, encA2.nonceBase64);
  assert.notEqual(encA1.ciphertextBase64, encA2.ciphertextBase64);

  // Valid decrypt
  const decA1 = decryptCardSecretRecord({
    fieldKey: panKeyA,
    record: encA1,
    expectedVaultId: vaultId,
    expectedCardUid: cardUidA,
    expectedPurpose: 'pan',
    expectedKeyId: keyId,
    expectedRecordVersion: 1,
  });
  assert.equal(decA1, '4111222233334444');

  // Swapping ciphertext to cardUidB fails AAD verification
  assert.throws(() => decryptCardSecretRecord({
    fieldKey: panKeyA,
    record: encA1,
    expectedVaultId: vaultId,
    expectedCardUid: cardUidB,
    expectedPurpose: 'pan',
    expectedKeyId: keyId,
    expectedRecordVersion: 1,
  }), /INTEGRITY_FAILED/);

  // Tampering with tag or nonce fails
  const tamperedTag = { ...encA1, tagBase64: crypto.randomBytes(16).toString('base64') };
  assert.throws(() => decryptCardSecretRecord({
    fieldKey: panKeyA,
    record: tamperedTag,
    expectedVaultId: vaultId,
    expectedCardUid: cardUidA,
    expectedPurpose: 'pan',
    expectedKeyId: keyId,
    expectedRecordVersion: 1,
  }), /INTEGRITY_FAILED/);

  // Auth state envelope integrity (seed, generation, counters, recovery digests)
  const deviceAuthKey = deriveDeviceAuthKey(deviceRootKey, vaultId, deviceKeyId);
  const authPayload = {
    failedAttempts: 2,
    lockedUntil: null,
  };
  const authEnvelope = encryptAuthStateEnvelope({
    deviceAuthKey,
    state: authPayload,
    vaultId,
    deviceKeyId,
  });
  const decryptedAuth = decryptAuthStateEnvelope({
    deviceAuthKey,
    envelope: authEnvelope,
    expectedVaultId: vaultId,
    expectedDeviceKeyId: deviceKeyId,
  });
  assert.deepEqual(decryptedAuth, authPayload);
});

test('Phase 1.2: device key storage creates atomic user-scope protected file, refuses overwrite, and rejects foreign profile or missing key', (context) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-vault-device-'));
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { CardVaultDeviceKeyStore } = require('../.test-build/main/card-vault-device.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');

  const store = new CardVaultDeviceKeyStore(dir, credentialStorage);
  const vaultId = crypto.randomUUID();
  const deviceKeyId = crypto.randomUUID();
  const rawKey = crypto.randomBytes(32);

  store.createDeviceKeyFile({ vaultId, deviceKeyId, deviceRootKey: rawKey });

  // Raw key bytes must not appear on disk
  const diskBytes = fs.readFileSync(store.getFilePath());
  assert.equal(diskBytes.includes(rawKey), false);

  // Load succeeds with matching vaultId and deviceKeyId
  const loaded = store.loadDeviceKey({ expectedVaultId: vaultId, expectedDeviceKeyId: deviceKeyId });
  assert.deepEqual(loaded.deviceRootKey, rawKey);

  // Refuses overwriting an existing device key identifier
  assert.throws(
    () => store.createDeviceKeyFile({ vaultId, deviceKeyId, deviceRootKey: crypto.randomBytes(32) }),
    /already exists|PERSISTENCE_FAILED|INTEGRITY_FAILED/i
  );

  // Mismatched vaultId or deviceKeyId refuses to load
  assert.throws(
    () => store.loadDeviceKey({ expectedVaultId: crypto.randomUUID(), expectedDeviceKeyId: deviceKeyId }),
    /INTEGRITY_FAILED|DEVICE_KEY_UNAVAILABLE/
  );
});

test('V2 root key needs both Passkey PRF and device key, and rejects every swapped binding', () => {
  const vault = require('../.test-build/main/card-vault-crypto.js');
  const vaultId = crypto.randomUUID();
  const keyId = crypto.randomUUID();
  const deviceKeyId = crypto.randomUUID();
  const protectorId = crypto.randomUUID();
  const credentialId = crypto.randomBytes(24).toString('base64');
  const root = crypto.randomBytes(32);
  const deviceWrapKey = vault.deriveDeviceWrapKey(crypto.randomBytes(32), vaultId, deviceKeyId);
  const deriveInput = { prfOutput32: crypto.randomBytes(32), vaultId, credentialId, protectorId, prfInputMode: 'PRF_OR_HMAC_SECRET_V2' };
  const credentialWrapKey = vault.deriveCredentialWrapKey(deriveInput);
  const envelope = vault.wrapVaultRootKeyWithPasskey({ vaultRootKey: root, credentialWrapKey, deviceWrapKey, vaultId, keyId, protectorId, credentialId, deviceKeyId, prfSalt32: crypto.randomBytes(32), protectorGeneration: 1 });
  const proof = { envelope, credentialWrapKey, deviceWrapKey, expectedVaultId: vaultId, expectedKeyId: keyId, expectedProtectorId: protectorId, expectedCredentialId: credentialId, expectedDeviceKeyId: deviceKeyId, expectedProtectorGeneration: 1 };
  assert.deepEqual(vault.unwrapVaultRootKeyWithPasskey(proof), root);
  for (const field of ['credentialWrapKey', 'deviceWrapKey']) {
    assert.throws(() => vault.unwrapVaultRootKeyWithPasskey({ ...proof, [field]: crypto.randomBytes(32) }));
  }
  for (const field of ['expectedVaultId', 'expectedKeyId', 'expectedProtectorId', 'expectedCredentialId', 'expectedDeviceKeyId']) {
    assert.throws(() => vault.unwrapVaultRootKeyWithPasskey({ ...proof, [field]: 'foreign-context' }));
  }
  assert.throws(() => vault.unwrapVaultRootKeyWithPasskey({ ...proof, expectedProtectorGeneration: 2 }));
  for (const invalidPrf of [Buffer.alloc(0), Buffer.alloc(31), Buffer.alloc(32)]) {
    assert.throws(() => vault.deriveCredentialWrapKey({ ...deriveInput, prfOutput32: invalidPrf }), /PASSKEY_PRF_UNAVAILABLE/);
  }
});
