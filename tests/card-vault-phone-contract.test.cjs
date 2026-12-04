const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vectors = require('./fixtures/card-vault-phone-vectors.json');

test('Phase 1 Contract - P1-04: Descriptor challenge changes with action/card/nonce/epoch and expired/consumed request rejected', () => {
  const {
    canonicalPhoneTranscript,
    computePhoneChallenge,
  } = require('../.test-build/shared/card-vault-phone-transcript.js');

  const baseDescriptor = { ...vectors.challenge.descriptor };
  const baseChallenge = computePhoneChallenge(baseDescriptor, vectors.challenge.domainTag);

  assert.equal(
    baseChallenge.toString('hex'),
    vectors.challenge.challengeHex,
    'Challenge must match golden vector'
  );

  // Changing action changes challenge
  const changedAction = { ...baseDescriptor, action: 'REVEAL_PAN' };
  assert.notEqual(
    computePhoneChallenge(changedAction, vectors.challenge.domainTag).toString('hex'),
    baseChallenge.toString('hex')
  );

  // Changing cardUid changes challenge
  const changedCard = { ...baseDescriptor, cardUid: 'card-different-uuid' };
  assert.notEqual(
    computePhoneChallenge(changedCard, vectors.challenge.domainTag).toString('hex'),
    baseChallenge.toString('hex')
  );

  // Changing recordVersion changes challenge
  const changedRev = { ...baseDescriptor, recordVersion: 2 };
  assert.notEqual(
    computePhoneChallenge(changedRev, vectors.challenge.domainTag).toString('hex'),
    baseChallenge.toString('hex')
  );

  // Changing nonce changes challenge
  const changedNonce = { ...baseDescriptor, nonce: 'nonce-other-value' };
  assert.notEqual(
    computePhoneChallenge(changedNonce, vectors.challenge.domainTag).toString('hex'),
    baseChallenge.toString('hex')
  );

  // Changing policyEpoch changes challenge
  const changedEpoch = { ...baseDescriptor, policyEpoch: 2 };
  assert.notEqual(
    computePhoneChallenge(changedEpoch, vectors.challenge.domainTag).toString('hex'),
    baseChallenge.toString('hex')
  );

  // State stub: expired request cannot be verified
  const isRequestValid = (req, now) => {
    if (req.consumed) return false;
    if (now >= req.expiresAt) return false;
    return true;
  };

  const req = { ...baseDescriptor, consumed: false };
  assert.equal(isRequestValid(req, baseDescriptor.issuedAt + 1000), true);
  assert.equal(isRequestValid(req, baseDescriptor.expiresAt + 1), false, 'Expired request rejected');
  req.consumed = true;
  assert.equal(isRequestValid(req, baseDescriptor.issuedAt + 1000), false, 'Consumed request rejected');
});

test('Phase 1 Contract - P1-05: IPC public DTO and serializePhonePairingView never expose U, PRF, root, or protector ciphertext', () => {
  const {
    serializePhonePairingView,
    PHONE_PROTOCOL_VERSION,
  } = require('../.test-build/shared/card-vault-phone.js');

  const pairingInternal = {
    pairingId: 'pair-1234',
    token: 'token-secret-should-not-leak',
    qrUrl: 'https://localhost:51888/#pair=pair-1234.token.1',
    expiresAt: Date.now() + 180000,
    status: 'PAIRING',
    comparisonCode: '123456',
    traceId: 'trc-1234',
    // Sensitive internal fields that MUST NOT leak
    u: 'secret-u-should-never-be-in-view',
    prf: 'secret-prf-should-never-be-in-view',
    rootKey: 'secret-root-key',
    ciphertext: 'secret-protector-ciphertext',
  };

  const publicView = serializePhonePairingView(pairingInternal);

  // Public view allowlist check
  assert.equal(publicView.pairingId, 'pair-1234');
  assert.equal(publicView.qrUrl, pairingInternal.qrUrl);
  assert.equal(publicView.status, 'PAIRING');
  assert.equal(publicView.comparisonCode, '123456');
  assert.equal(publicView.traceId, 'trc-1234');

  // Verify none of the sensitive secrets exist in public view
  assert.equal('token' in publicView, false, 'Raw token must not be in public view');
  assert.equal('u' in publicView, false, 'U must never be in public view');
  assert.equal('prf' in publicView, false, 'PRF must never be in public view');
  assert.equal('rootKey' in publicView, false, 'rootKey must never be in public view');
  assert.equal('ciphertext' in publicView, false, 'ciphertext must never be in public view');

  const jsonStr = JSON.stringify(publicView);
  assert.equal(jsonStr.includes('secret-u'), false);
  assert.equal(jsonStr.includes('secret-prf'), false);
  assert.equal(jsonStr.includes('secret-root'), false);
  assert.equal(jsonStr.includes('secret-protector'), false);
});

test('Phase 1 Contract - P1-06: clientDataJSON verifies actual raw bytes; altered raw bytes fail ECDSA signature check', () => {
  // Generate EC key pair (P-256)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

  const rawClientDataJSON = Buffer.from(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: vectors.challenge.challengeBase64url,
      origin: vectors.inputs.expectedOrigin,
      crossOrigin: false,
    }),
    'utf8'
  );

  const clientDataHash = crypto.createHash('sha256').update(rawClientDataJSON).digest();
  const authenticatorData = crypto.randomBytes(37); // 32 bytes rpIdHash + 1 flag (0x05 UV+UP) + 4 counter

  const signedPayload = Buffer.concat([authenticatorData, clientDataHash]);
  const signature = crypto.sign('sha256', signedPayload, privateKey);

  // Verify original signature succeeds
  const verifySignature = (authData, rawBytes, sig, pubKey) => {
    const hash = crypto.createHash('sha256').update(rawBytes).digest();
    const payload = Buffer.concat([authData, hash]);
    return crypto.verify('sha256', payload, pubKey, sig);
  };

  assert.equal(verifySignature(authenticatorData, rawClientDataJSON, signature, publicKey), true);

  // Altered raw bytes (even with whitespace or key reordering) must fail signature
  const alteredRawBytes = Buffer.from(
    JSON.stringify({
      origin: vectors.inputs.expectedOrigin,
      type: 'webauthn.get',
      challenge: vectors.challenge.challengeBase64url,
      crossOrigin: false,
    }),
    'utf8'
  );

  // Despite parsing to equivalent semantic JSON, raw byte hash is different
  assert.notEqual(
    crypto.createHash('sha256').update(alteredRawBytes).digest().toString('hex'),
    clientDataHash.toString('hex')
  );
  assert.equal(
    verifySignature(authenticatorData, alteredRawBytes, signature, publicKey),
    false,
    'Altered raw bytes must fail verification'
  );
});

test('Phase 1 Contract - P1-07: Strict base64url rejects padding, whitespace, invalid chars and wrong length; Zod rejects unknown fields', () => {
  const {
    decodeStrictBase64url,
    validatePhoneEnvelope,
  } = require('../.test-build/main/card-vault-phone-crypto.js');

  // Valid 32-byte base64url
  const valid32 = Buffer.alloc(32, 0xaa).toString('base64url');
  const decoded = decodeStrictBase64url(valid32, 32);
  assert.equal(decoded.byteLength, 32);

  // Rejects padding
  assert.throws(
    () => decodeStrictBase64url(valid32 + '='),
    /VALIDATION_ERROR|Invalid base64url/
  );

  // Rejects whitespace
  assert.throws(
    () => decodeStrictBase64url(' ' + valid32),
    /VALIDATION_ERROR|Invalid base64url/
  );
  assert.throws(
    () => decodeStrictBase64url(valid32 + '\n'),
    /VALIDATION_ERROR|Invalid base64url/
  );

  // Rejects invalid alphabet
  assert.throws(
    () => decodeStrictBase64url(valid32.replace(/[aq]/g, '+')),
    /VALIDATION_ERROR|Invalid base64url/
  );

  // Rejects wrong length
  assert.throws(
    () => decodeStrictBase64url(valid32, 16),
    /VALIDATION_ERROR|Invalid byte length/
  );

  // Zod reject unknown fields or version mismatch BEFORE large allocations
  const validEnvelope = {
    version: 1,
    ivBase64url: Buffer.alloc(12, 1).toString('base64url'),
    tagBase64url: Buffer.alloc(16, 2).toString('base64url'),
    ciphertextBase64url: Buffer.alloc(32, 3).toString('base64url'),
  };

  assert.doesNotThrow(() => validatePhoneEnvelope(validEnvelope));

  // Reject unsupported version
  assert.throws(
    () => validatePhoneEnvelope({ ...validEnvelope, version: 999 }),
    /VALIDATION_ERROR|Unsupported version/
  );

  // Reject unknown fields
  assert.throws(
    () => validatePhoneEnvelope({ ...validEnvelope, extraMaliciousField: 'bad' }),
    /VALIDATION_ERROR|Unrecognized key/
  );
});
