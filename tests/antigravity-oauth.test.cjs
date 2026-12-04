const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  createOAuthRequestProof,
  isOAuthCallbackStateValid,
  exchangeGoogleAuthorizationCode,
  verifyGoogleAccountIdentity,
} = require('../.test-build/main/antigravity-oauth.js');

test('OAuth proof uses one unpredictable state and an S256 PKCE challenge', () => {
  const proof = createOAuthRequestProof();
  const expectedChallenge = crypto.createHash('sha256').update(proof.codeVerifier).digest('base64url');

  assert.equal(proof.codeChallenge, expectedChallenge);
  assert.equal(isOAuthCallbackStateValid(proof.state, proof.state), true);
  assert.equal(isOAuthCallbackStateValid(proof.state, 'attacker-state'), false);
  assert.equal(isOAuthCallbackStateValid(proof.state, null), false);
});

test('authorization code exchange sends the PKCE verifier, client_secret, and honors abort', async () => {
  let requestUrl;
  let requestOptions;
  const token = await exchangeGoogleAuthorizationCode('test-code', 'http://127.0.0.1/callback', 'verifier-123', new AbortController().signal,
    async (url, options) => {
      requestUrl = String(url);
      requestOptions = options;
      const params = new URLSearchParams(options.body);
      if (!params.get('client_secret')) {
        return new Response(JSON.stringify({ error: 'invalid_request', error_description: 'client_secret is missing.' }), { status: 400 });
      }
      return Response.json({ access_token: 'access-token' });
    });

  assert.equal(token, 'access-token');
  assert.match(requestUrl, /oauth2\.googleapis\.com\/token/);
  const params = new URLSearchParams(requestOptions.body);
  assert.equal(params.get('code_verifier'), 'verifier-123');
  assert.ok(params.get('client_secret'));
  assert.ok(requestOptions.signal);
});

test('only the selected verified Google identity may continue the OAuth check', async () => {
  const expectedEmail = 'owner@example.com';
  const matchingFetcher = async () => Response.json({ sub: 'google-user-1', email: expectedEmail, email_verified: true });
  const mismatchingFetcher = async () => Response.json({ sub: 'google-user-2', email: 'other@example.com', email_verified: true });

  await verifyGoogleAccountIdentity('access-token', expectedEmail, new AbortController().signal, matchingFetcher);
  await assert.rejects(
    verifyGoogleAccountIdentity('access-token', expectedEmail, new AbortController().signal, mismatchingFetcher),
    /does not match/
  );
});

test('Google identity requests stop when the OAuth operation is aborted', async () => {
  const controller = new AbortController();
  const pendingFetcher = async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  const pending = verifyGoogleAccountIdentity('access-token', 'owner@example.com', controller.signal, pendingFetcher);
  controller.abort();

  await assert.rejects(pending, { name: 'AbortError' });
});
