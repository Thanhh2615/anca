const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { createTestPasskeyVaultEnv } = require('./card-vault-fixture.cjs');

test('V2-only: a fresh vault enrolls a passkey directly without password, OTP or cutover', async (context) => {
  const env = await createTestPasskeyVaultEnv(context);
  const result = await env.service.enrollPasskeyCredential({ label: 'Primary iPhone' });
  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.data.status.mode, 'V2_PASSKEY');
  assert.equal(result.data.status.activeCredentialsCount, 1);
  assert.equal(result.data.status.recoveryStatus, 'NOT_CREATED');
});
test('Plan V2 Phase 0 & Crypto: native webauthn.dll probe, action-binding challenge separation, and authenticatorData flags/counter parser', () => {
  const {
    Win32NativePasskeyAdapter,
    computeActionBindingChallenge,
    parseAndVerifyAuthenticatorData,
  } = require('../.test-build/main/card-vault-passkey.js');

  // 1. Probe real Windows webauthn.dll on win32
  const nativeAdapter = new Win32NativePasskeyAdapter();
  const cap = nativeAdapter.getCapabilityReport();
  if (process.platform === 'win32') {
    assert.equal(cap.available, true);
    assert.ok(cap.apiVersion >= 4, `Expected webauthn.dll API >= 4, got ${cap.apiVersion}`);
    assert.equal(cap.prfSupported, true);
  }

  // 2. Action-binding challenge changes when any bound field changes (distinct from prfSalt32)
  const nonce = crypto.randomBytes(32);
  const c1 = computeActionBindingChallenge({
    challengeNonce32: nonce,
    vaultId: 'vault-1',
    cardUid: 'card-1',
    actionType: 'VAULT_COPY_PAN',
    payloadDigestBase64: 'digestA',
    credentialPolicyGeneration: 1,
  });
  const c2 = computeActionBindingChallenge({
    challengeNonce32: nonce,
    vaultId: 'vault-1',
    cardUid: 'card-2',
    actionType: 'VAULT_COPY_PAN',
    payloadDigestBase64: 'digestA',
    credentialPolicyGeneration: 1,
  });
  const c3 = computeActionBindingChallenge({
    challengeNonce32: nonce,
    vaultId: 'vault-1',
    cardUid: 'card-1',
    actionType: 'VAULT_REVEAL_PAN',
    payloadDigestBase64: 'digestA',
    credentialPolicyGeneration: 1,
  });
  assert.equal(c1.length, 32);
  assert.notDeepEqual(c1, c2);
  assert.notDeepEqual(c1, c3);

  // 3. AuthenticatorData parser validates RP ID hash, UP (0x01), UV (0x04), and big-endian signCount
  const rpId = 'anca.local';
  const rpIdHash = crypto.createHash('sha256').update(rpId, 'utf8').digest();
  const flagsBuf = Buffer.from([0x05]); // UP=1, UV=1
  const counterBuf = Buffer.alloc(4);
  counterBuf.writeUInt32BE(42, 0);
  const validAuthData = Buffer.concat([rpIdHash, flagsBuf, counterBuf]);

  const parsed = parseAndVerifyAuthenticatorData({
    authenticatorData: validAuthData,
    expectedRpId: rpId,
    requireUserVerification: true,
  });
  assert.equal(parsed.userPresent, true);
  assert.equal(parsed.userVerified, true);
  assert.equal(parsed.signCount, 42);

  // Missing UV flag (only UP=0x01) when requireUserVerification=true -> throws INVALID_PROOF
  const noUvAuthData = Buffer.concat([rpIdHash, Buffer.from([0x01]), counterBuf]);
  assert.throws(
    () =>
      parseAndVerifyAuthenticatorData({
        authenticatorData: noUvAuthData,
        expectedRpId: rpId,
        requireUserVerification: true,
      }),
    (err) => err.code === 'INVALID_PROOF'
  );
});

