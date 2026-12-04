const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

function makeRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try {
          parsed = JSON.parse(bodyStr);
        } catch {
          parsed = bodyStr;
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: parsed,
          rawBody: bodyStr,
        });
      });
    });

    req.on('error', reject);

    if (postData) {
      if (typeof postData === 'string') {
        req.write(postData);
      } else {
        req.write(JSON.stringify(postData));
      }
    }
    req.end();
  });
}

test('Phase 2 HTTP - P2-04: startPhoneBridge enforces loopback binding, security headers, CSRF and 64 KiB limit', async () => {
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');
  const { startPhoneBridge } = require('../.test-build/main/card-vault-phone-http.js');

  const coordinator = createPhonePairingCoordinator({
    expectedOrigin: 'http://127.0.0.1',
    rpId: 'anca-pc.local',
  });

  const pairingView = coordinator.beginPairing({ synthetic: true });
  const fragment = pairingView.qrUrl.split('#pair=')[1];
  const [pairingId, token] = fragment.split('.');

  const bridge = await startPhoneBridge({
    coordinator,
    expectedOrigin: 'http://127.0.0.1',
    port: 0,
    rateLimitMaxClaimsPerMinute: 5,
  });

  try {
    const port = bridge.port;
    assert.ok(port > 0);

    // 1. Health check & security headers
    const health = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/health',
      method: 'GET',
    });

    assert.equal(health.statusCode, 200);
    assert.equal(health.body.status, 'ok');
    assert.ok(health.headers['content-security-policy'].includes("default-src 'none'"));
    assert.equal(health.headers['x-content-type-options'], 'nosniff');
    assert.equal(health.headers['cache-control'], 'no-store, no-cache, must-revalidate');

    // 2. Claim without session cookie returns 401
    const unauthClaim = await makeRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/pairing/claim',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { pairingId, token }
    );
    assert.equal(unauthClaim.statusCode, 401);

    // 3. Session bootstrap issues cookie and CSRF token
    const bootstrap = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/api/session/bootstrap',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });

    assert.equal(bootstrap.statusCode, 200);
    assert.ok(bootstrap.body.csrfToken);
    const setCookie = bootstrap.headers['set-cookie']?.[0];
    assert.ok(setCookie);
    assert.ok(setCookie.includes('sid='));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Strict'));

    const sidCookie = setCookie.split(';')[0];
    const csrfToken = bootstrap.body.csrfToken;

    // 4. Claim with bad CSRF returns 403
    const badCsrf = await makeRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/pairing/claim',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'x-csrf-token': 'wrong-csrf-token',
        },
      },
      { pairingId, token }
    );
    assert.equal(badCsrf.statusCode, 403);

    // 5. Oversized payload > 64 KiB returns 413
    const largePayload = JSON.stringify({
      pairingId,
      token,
      extraJunk: 'A'.repeat(70 * 1024),
    });

    const oversizedRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/pairing/claim',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'x-csrf-token': csrfToken,
        },
      },
      largePayload
    );
    assert.equal(oversizedRes.statusCode, 413);

    // 6. Valid claim succeeds
    const validClaim = await makeRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/pairing/claim',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'x-csrf-token': csrfToken,
        },
      },
      { pairingId, token }
    );

    assert.equal(validClaim.statusCode, 200);
    assert.ok(validClaim.body.candidateId.startsWith('cand-'));
    assert.equal(validClaim.body.comparisonCode, pairingView.comparisonCode);

    // 7. Replay claim returns 409
    const replayClaim = await makeRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/pairing/claim',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'x-csrf-token': csrfToken,
        },
      },
      { pairingId, token }
    );
    assert.equal(replayClaim.statusCode, 409);

    // 8. Session endpoint reports CANDIDATE_PENDING
    const sessionRes = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/api/session',
      method: 'GET',
      headers: { Cookie: sidCookie },
    });
    assert.equal(sessionRes.statusCode, 200);
    assert.equal(sessionRes.body.status, 'CANDIDATE_PENDING');
    assert.equal(sessionRes.body.comparisonCode, pairingView.comparisonCode);

    // 9. Unknown pairing API path is rejected as NOT_FOUND (all real pairing endpoints now exist)
    const unimpled = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/api/pairing/test/registration-options',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(unimpled.statusCode, 404);
    assert.equal(unimpled.body.error, 'NOT_FOUND');

    // 10. Malformed percent-encoded cookies and cookies containing '=' must not crash the server
    const malformedCookieRes = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/api/session',
      method: 'GET',
      headers: { Cookie: 'bad=%E0%A4%A; ' + sidCookie + '; extra=val=ue' },
    });
    assert.equal(malformedCookieRes.statusCode, 200);
    assert.equal(malformedCookieRes.body.status, 'CANDIDATE_PENDING');

    // 11. Prototype-pollution path lookup on static assets must return 404
    const protoAssetRes = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/toString',
      method: 'GET',
    });
    assert.equal(protoAssetRes.statusCode, 404);

    // 12. Exceeding session cap evicts oldest session cleanly
    let firstSid = null;
    for (let i = 0; i < 260; i += 1) {
      const boot = await makeRequest({
        hostname: '127.0.0.1',
        port,
        path: '/api/session/bootstrap',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      assert.equal(boot.statusCode, 200);
      if (i === 0) firstSid = boot.headers['set-cookie'][0].split(';')[0];
    }
    const evictedRes = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/api/session',
      method: 'GET',
      headers: { Cookie: firstSid },
    });
    assert.equal(evictedRes.statusCode, 401);
    // 13. Malformed JSON returns 400 VALIDATION_ERROR instead of 500
    const badJsonRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/pairing/claim',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: (await makeRequest({
            hostname: '127.0.0.1',
            port,
            path: '/api/session/bootstrap',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
          })).headers['set-cookie'][0].split(';')[0],
          'x-csrf-token': 'invalid-will-check-order',
        },
      },
      '{not-valid-json'
    );
    assert.equal(badJsonRes.statusCode, 403);

    const freshBoot = await makeRequest({
      hostname: '127.0.0.1',
      port,
      path: '/api/session/bootstrap',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const freshSid = freshBoot.headers['set-cookie'][0].split(';')[0];
    const malformedJsonRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/pairing/claim',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: freshSid,
          'x-csrf-token': freshBoot.body.csrfToken,
        },
      },
      '{not-valid-json'
    );
    assert.equal(malformedJsonRes.statusCode, 400);
    assert.equal(malformedJsonRes.body.error, 'VALIDATION_ERROR');
  } finally {
    await bridge.close();
  }
});

test('startPhoneBridge rejects disallowed or malformed Host headers before URL parsing', async () => {
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');
  const { startPhoneBridge } = require('../.test-build/main/card-vault-phone-http.js');

  const coordinator = createPhonePairingCoordinator({
    expectedOrigin: 'http://127.0.0.1',
    rpId: 'anca-pc.local',
  });
  const bridge = await startPhoneBridge({
    coordinator,
    expectedOrigin: 'http://127.0.0.1',
    allowedHosts: ['allowed.local'],
    port: 0,
  });

  try {
    const res = await makeRequest({
      hostname: '127.0.0.1',
      port: bridge.port,
      path: '/health',
      method: 'GET',
      headers: { Host: 'invalid host name!!' },
    });
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error, 'INVALID_HOST');
  } finally {
    await bridge.close();
  }
});
