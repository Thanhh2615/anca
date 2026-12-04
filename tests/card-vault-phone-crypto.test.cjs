const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

test('Phase 1 Crypto - P1-01: Device key + outer envelope without U cannot open root', () => {
  const {
    wrapPhoneRootProtector,
    unwrapPhoneRootProtector,
  } = require('../.test-build/main/card-vault-phone-crypto.js');

  const vaultRootKey = crypto.randomBytes(32);
  const unlockSecretU = crypto.randomBytes(32);
  const deviceRootKey = crypto.randomBytes(32);
  const remoteContextSalt = crypto.randomBytes(32);

  const context = {
    protocolVersion: 1,
    profile: 'V2_PHONE_WEB_PRF',
    vaultId: 'vault-synthetic-1',
    keyId: 'key-synthetic-1',
    protectorId: 'prot-synthetic-1',
    credentialId: 'cred-synthetic-1',
    deviceKeyId: 'devkey-synthetic-1',
    protectorGeneration: 1,
  };

  const protectorRecord = wrapPhoneRootProtector({
    vaultRootKey,
    unlockSecretU,
    deviceRootKey,
    remoteContextSalt,
    ...context,
  });

  // Correct keys can open root
  const recoveredRoot = unwrapPhoneRootProtector({
    protector: protectorRecord,
    unlockSecretU,
    deviceRootKey,
    expectedContext: context,
  });
  assert.equal(recoveredRoot.toString('hex'), vaultRootKey.toString('hex'));

  // Without U (or wrong U), root cannot be opened
  const wrongU = crypto.randomBytes(32);
  assert.throws(
    () =>
      unwrapPhoneRootProtector({
        protector: protectorRecord,
        unlockSecretU: wrongU,
        deviceRootKey,
        expectedContext: context,
      }),
    /INTEGRITY_FAILED|auth|decryption failed|tag/i,
    'Unwrapping without correct U must fail'
  );

  const allZeroU = Buffer.alloc(32, 0);
  assert.throws(
    () =>
      unwrapPhoneRootProtector({
        protector: protectorRecord,
        unlockSecretU: allZeroU,
        deviceRootKey,
        expectedContext: context,
      }),
    /INTEGRITY_FAILED|VALIDATION_ERROR|all-zero/i,
    'All-zero U must be rejected'
  );
});

test('Phase 1 Crypto - P1-02: PRF + PhoneSecretEnvelope without device key cannot open root; phone output never contains root', () => {
  const {
    wrapPhoneSecretEnvelope,
    unwrapPhoneSecretEnvelope,
    wrapPhoneRootProtector,
    unwrapPhoneRootProtector,
  } = require('../.test-build/main/card-vault-phone-crypto.js');

  const vaultRootKey = crypto.randomBytes(32);
  const unlockSecretU = crypto.randomBytes(32);
  const deviceRootKey = crypto.randomBytes(32);
  const prf32 = crypto.randomBytes(32);
  const contextSalt = crypto.randomBytes(32);
  const remoteContextSalt = crypto.randomBytes(32);

  const phoneContext = {
    protocolVersion: 1,
    profile: 'V2_PHONE_WEB_PRF',
    vaultId: 'vault-synthetic-1',
    credentialId: 'cred-synthetic-1',
    protectorId: 'prot-synthetic-1',
    rpId: 'anca-pc.local',
  };

  const pcContext = {
    protocolVersion: 1,
    profile: 'V2_PHONE_WEB_PRF',
    vaultId: 'vault-synthetic-1',
    keyId: 'key-synthetic-1',
    protectorId: 'prot-synthetic-1',
    credentialId: 'cred-synthetic-1',
    deviceKeyId: 'devkey-synthetic-1',
    protectorGeneration: 1,
  };

  // Phone wraps U
  const phoneEnvelope = wrapPhoneSecretEnvelope({
    unlockSecretU,
    prf32,
    contextSalt,
    context: phoneContext,
  });

  // Phone unwraps U: output is ONLY U (32 bytes), never contains vaultRootKey or deviceRootKey
  const phoneRecoveredU = unwrapPhoneSecretEnvelope({
    envelope: phoneEnvelope,
    prf32,
    contextSalt,
    context: phoneContext,
  });

  assert.equal(phoneRecoveredU.byteLength, 32);
  assert.equal(phoneRecoveredU.toString('hex'), unlockSecretU.toString('hex'));
  assert.notEqual(phoneRecoveredU.toString('hex'), vaultRootKey.toString('hex'));
  assert.notEqual(phoneRecoveredU.toString('hex'), deviceRootKey.toString('hex'));

  // PC root protector created
  const protectorRecord = wrapPhoneRootProtector({
    vaultRootKey,
    unlockSecretU,
    deviceRootKey,
    remoteContextSalt,
    ...pcContext,
  });

  // An attacker with PRF + phoneEnvelope (or phoneRecoveredU) but WITHOUT deviceRootKey cannot open root
  const wrongDeviceKey = crypto.randomBytes(32);
  assert.throws(
    () =>
      unwrapPhoneRootProtector({
        protector: protectorRecord,
        unlockSecretU: phoneRecoveredU,
        deviceRootKey: wrongDeviceKey,
        expectedContext: pcContext,
      }),
    /INTEGRITY_FAILED|auth|decryption failed|tag/i,
    'Unwrapping without device key must fail at outer layer'
  );
});

test('Phase 1 Crypto - P1-03: Tampered AAD / IDs / salt / generation or swapped ciphertext/tag rejects', () => {
  const {
    wrapPhoneRootProtector,
    unwrapPhoneRootProtector,
  } = require('../.test-build/main/card-vault-phone-crypto.js');

  const vaultRootKey = crypto.randomBytes(32);
  const unlockSecretU = crypto.randomBytes(32);
  const deviceRootKey = crypto.randomBytes(32);
  const remoteContextSalt = crypto.randomBytes(32);

  const context = {
    protocolVersion: 1,
    profile: 'V2_PHONE_WEB_PRF',
    vaultId: 'vault-synthetic-1',
    keyId: 'key-synthetic-1',
    protectorId: 'prot-synthetic-1',
    credentialId: 'cred-synthetic-1',
    deviceKeyId: 'devkey-synthetic-1',
    protectorGeneration: 1,
  };

  const protectorRecord = wrapPhoneRootProtector({
    vaultRootKey,
    unlockSecretU,
    deviceRootKey,
    remoteContextSalt,
    ...context,
  });

  // Context mismatches reject:
  const mismatchFields = [
    { protocolVersion: 2 },
    { profile: 'V2_PASSKEY' },
    { vaultId: 'vault-tampered' },
    { keyId: 'key-tampered' },
    { protectorId: 'prot-tampered' },
    { credentialId: 'cred-tampered' },
    { deviceKeyId: 'devkey-tampered' },
    { protectorGeneration: 2 },
  ];

  for (const patch of mismatchFields) {
    assert.throws(
      () =>
        unwrapPhoneRootProtector({
          protector: protectorRecord,
          unlockSecretU,
          deviceRootKey,
          expectedContext: { ...context, ...patch },
        }),
      /INTEGRITY_FAILED|VALIDATION_ERROR/i,
      `Mismatch on ${Object.keys(patch)[0]} must reject`
    );
  }

  // Tampering outer ciphertext rejects
  const tamperedOuterCiphertext = { ...protectorRecord };
  const rawCiphertext = Buffer.from(tamperedOuterCiphertext.outerCiphertextBase64url, 'base64url');
  rawCiphertext[0] ^= 0x01;
  tamperedOuterCiphertext.outerCiphertextBase64url = rawCiphertext.toString('base64url');

  assert.throws(
    () =>
      unwrapPhoneRootProtector({
        protector: tamperedOuterCiphertext,
        unlockSecretU,
        deviceRootKey,
        expectedContext: context,
      }),
    /INTEGRITY_FAILED|auth|decryption failed|tag/i,
    'Tampered outer ciphertext must reject'
  );

  // Tampering outer tag rejects
  const tamperedOuterTag = { ...protectorRecord };
  const rawTag = Buffer.from(tamperedOuterTag.outerTagBase64url, 'base64url');
  rawTag[0] ^= 0x01;
  tamperedOuterTag.outerTagBase64url = rawTag.toString('base64url');

  assert.throws(
    () =>
      unwrapPhoneRootProtector({
        protector: tamperedOuterTag,
        unlockSecretU,
        deviceRootKey,
        expectedContext: context,
      }),
    /INTEGRITY_FAILED|auth|decryption failed|tag/i,
    'Tampered outer tag must reject'
  );

  // Swapped ciphertext and tag rejects
  assert.throws(
    () =>
      unwrapPhoneRootProtector({
        protector: {
          ...protectorRecord,
          outerCiphertextBase64url: protectorRecord.outerTagBase64url,
          outerTagBase64url: protectorRecord.outerCiphertextBase64url,
        },
        unlockSecretU,
        deviceRootKey,
        expectedContext: context,
      }),
    /VALIDATION_ERROR|INTEGRITY_FAILED|Invalid byte length|auth/i,
    'Swapped ciphertext and tag must reject'
  );
});

test('Phase 1 Crypto - P1-07 Extended: Strict base64url and envelope validation edge cases', () => {
  const {
    decodeStrictBase64url,
    validatePhoneEnvelope,
  } = require('../.test-build/main/card-vault-phone-crypto.js');

  // Exact byte length checks
  const buf16 = crypto.randomBytes(16);
  const b64u16 = buf16.toString('base64url');
  assert.equal(decodeStrictBase64url(b64u16, 16).equals(buf16), true);

  assert.throws(
    () => decodeStrictBase64url(b64u16, 32),
    /VALIDATION_ERROR|Invalid byte length/
  );

  // Non-canonical / padded base64url must be rejected
  assert.throws(() => decodeStrictBase64url(b64u16 + '=='), /VALIDATION_ERROR|Invalid base64url/);
  assert.throws(() => decodeStrictBase64url(b64u16 + '='), /VALIDATION_ERROR|Invalid base64url/);
  assert.throws(() => decodeStrictBase64url('+' + b64u16.slice(1)), /VALIDATION_ERROR|Invalid base64url/);
  assert.throws(() => decodeStrictBase64url('/' + b64u16.slice(1)), /VALIDATION_ERROR|Invalid base64url/);

  // Envelope validation rejects missing fields
  assert.throws(
    () => validatePhoneEnvelope({ version: 1, ivBase64url: b64u16 }),
    /VALIDATION_ERROR|Required/i
  );

  // Envelope validation rejects non-integer version
  assert.throws(
    () =>
      validatePhoneEnvelope({
        version: 1.5,
        ivBase64url: b64u16,
        tagBase64url: b64u16,
        ciphertextBase64url: b64u16,
      }),
    /VALIDATION_ERROR|Unsupported version|Expected/i
  );
});
