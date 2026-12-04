const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateTotpToken } = require('../.test-build/main/totp.js');

test('generates RFC 6238 TOTP locally and reports the actual remaining window', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  assert.deepEqual(generateTotpToken(secret, 59000), { token: '287082', expiresInSeconds: 1 });
  assert.deepEqual(generateTotpToken(secret, 1111111109000), { token: '081804', expiresInSeconds: 1 });
});

test('rejects malformed TOTP secrets without making network requests', () => {
  assert.throws(() => generateTotpToken('not-base32-secret!', 59000), /Base32/);
});
