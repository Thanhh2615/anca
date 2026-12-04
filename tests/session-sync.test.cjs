const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CommandCodeSessionService } = require('../.test-build/main/commandcode-session.js');

const extensionOrigin = `chrome-extension://${'a'.repeat(32)}`;
const createHarness = (overrides = {}) => {
  const account = { id: 1, provider: 'commandcode', name: 'Work', createdAt: 0, updatedAt: 0 };
  const saved = [];
  const service = new CommandCodeSessionService({
    getAccount: (id) => id === account.id ? account : null,
    saveCookie: (id, cookie) => { saved.push({ id, cookie }); account.cookie = cookie; },
    saveQuota: () => {},
    verifySession: async () => ({ id: 'user-1', email: 'work@example.com' }),
    checkQuota: async () => ({ checkedAt: Date.now(), status: 'OK' }),
    loadBindings: () => [],
    saveBindings: () => {},
    onUpdated: () => {},
    ...overrides,
  });
  return { service, saved, account };
};

test('a one-time pairing binds a verified browser cookie to the selected account', async () => {
  const { service, saved } = createHarness();
  const pairing = service.createPairing(1, 'work@example.com');
  const result = await service.exchangePairing(pairing.code, extensionOrigin, 'first-cookie');
  assert.equal(result.email, 'work@example.com');
  assert.equal(saved[0].cookie, '__Secure-commandcode_prod_.session_token=first-cookie');
  await assert.rejects(service.exchangePairing(pairing.code, extensionOrigin, 'first-cookie'));
  await service.syncCookie(result.token, extensionOrigin, 'rotated-cookie');
  assert.equal(saved[1].cookie, '__Secure-commandcode_prod_.session_token=rotated-cookie');
});

test('switching Google accounts cannot overwrite an existing binding cookie', async () => {
  const identity = { id: 'user-1', email: 'work@example.com' };
  const { service, saved } = createHarness({ verifySession: async () => ({ ...identity }) });
  const pairing = service.createPairing(1, 'work@example.com');
  const binding = await service.exchangePairing(pairing.code, extensionOrigin, 'first-cookie');
  identity.id = 'other-user';
  identity.email = 'other@example.com';
  await assert.rejects(service.syncCookie(binding.token, extensionOrigin, 'other-cookie'), /tài khoản khác/);
  assert.equal(saved.length, 1);
});

test('expired credentials mark login required without discarding the last cookie', async () => {
  const { service, saved } = createHarness();
  const pairing = service.createPairing(1, 'work@example.com');
  const binding = await service.exchangePairing(pairing.code, extensionOrigin, 'first-cookie');
  const status = await service.syncCookie(binding.token, extensionOrigin, null);
  assert.equal(status.needsLogin, true);
  assert.equal(saved.length, 1);
  const refreshed = await service.syncCookie(binding.token, extensionOrigin, 'second-cookie');
  assert.equal(refreshed.needsLogin, false);
  assert.equal(saved.length, 2);
});

test('pairing rejects the wrong email, expired codes, other extensions and revoked tokens', async () => {
  const clock = { now: 0 };
  const { service, saved } = createHarness({ now: () => clock.now });
  const wrong = service.createPairing(1, 'other@example.com');
  await assert.rejects(service.exchangePairing(wrong.code, extensionOrigin, 'cookie'), /Email/);
  assert.equal(saved.length, 0);
  const expired = service.createPairing(1, 'work@example.com');
  clock.now += 300001;
  await assert.rejects(service.exchangePairing(expired.code, extensionOrigin, 'cookie'));
  const pairing = service.createPairing(1, 'work@example.com');
  const binding = await service.exchangePairing(pairing.code, extensionOrigin, 'cookie');
  assert.throws(() => service.syncCookie(binding.token, `chrome-extension://${'b'.repeat(32)}`, 'cookie'));
  service.disconnect(1);
  assert.throws(() => service.syncCookie(binding.token, extensionOrigin, 'cookie'));
});

test('manual quota checks cannot send browser cookies to custom hosts', async () => {
  const { checkCommandCodeQuota } = require('../.test-build/main/quota-checker.js');
  const result = await checkCommandCodeQuota({ id: 1, provider: 'commandcode', cookie: 'secret', endpoint: 'http://127.0.0.1:1/billing/credits', name: 'Work' });
  assert.match(result.errorMessage, /endpoint.*Command Code/i);
});

test('revoking a connection during verification prevents an in-flight cookie write', async () => {
  const verifier = { resolve: null, pending: false };
  const { service, saved } = createHarness({ verifySession: () => {
    if (!verifier.pending) return Promise.resolve({ id: 'user-1', email: 'work@example.com' });
    return new Promise((resolve) => { verifier.resolve = resolve; });
  } });
  const pairing = service.createPairing(1, 'work@example.com');
  const binding = await service.exchangePairing(pairing.code, extensionOrigin, 'cookie');
  verifier.pending = true;
  const pending = service.syncCookie(binding.token, extensionOrigin, 'new-cookie');
  await new Promise(setImmediate);
  service.disconnect(1);
  verifier.resolve({ id: 'user-1', email: 'work@example.com' });
  await assert.rejects(pending);
  assert.equal(saved.length, 1);
});

test('pairing cancellation during provider verification cannot create a binding', async () => {
  const verifier = {};
  const { service, saved } = createHarness({ verifySession: () => new Promise((resolve) => { verifier.resolve = resolve; }) });
  const pairing = service.createPairing(1, 'work@example.com');
  const pending = service.exchangePairing(pairing.code, extensionOrigin, 'cookie');
  service.disconnect(1);
  verifier.resolve({ id: 'user-1', email: 'work@example.com' });
  await assert.rejects(pending);
  assert.equal(saved.length, 0);
});

test('saved browser credentials keep working after app restart', async () => {
  const disk = { bindings: [] };
  const first = createHarness({ saveBindings: (bindings) => { disk.bindings = structuredClone(bindings); } });
  const pairing = first.service.createPairing(1, 'work@example.com');
  const binding = await first.service.exchangePairing(pairing.code, extensionOrigin, 'first');
  const restarted = createHarness({ loadBindings: () => disk.bindings });
  await restarted.service.syncCookie(binding.token, extensionOrigin, 'second');
  assert.equal(restarted.saved[0].cookie, '__Secure-commandcode_prod_.session_token=second');
});

test('loopback bridge rejects websites, spoofed hosts, oversized bodies and token replays', async (context) => {
  const { startBrowserSessionBridge } = require('../.test-build/main/browser-session-bridge.js');
  const { service, saved } = createHarness();
  const bridge = await startBrowserSessionBridge(service, 0);
  context.after(() => bridge.close());
  const url = `http://127.0.0.1:${bridge.port}`;
  const pairing = service.createPairing(1, 'work@example.com');
  const headers = { Origin: extensionOrigin, Authorization: `Bearer ${pairing.code}`, 'Content-Type': 'application/json' };
  const website = await fetch(`${url}/pair`, { method: 'POST', headers: { ...headers, Origin: 'https://example.com' }, body: JSON.stringify({ cookie: 'cookie' }) });
  assert.equal(website.status, 403);
  const hostStatus = await new Promise((resolve, reject) => {
    const request = require('node:http').request(`${url}/pair`, { method: 'POST', headers: { ...headers, Host: 'evil.example' } }, (response) => { response.resume(); response.on('end', () => resolve(response.statusCode)); });
    request.on('error', reject);
    request.end(JSON.stringify({ cookie: 'cookie' }));
  });
  assert.equal(hostStatus, 403);
  const oversized = await fetch(`${url}/pair`, { method: 'POST', headers, body: JSON.stringify({ cookie: 'c'.repeat(17000) }) });
  assert.equal(oversized.status, 413);
  const paired = await fetch(`${url}/pair`, { method: 'POST', headers, body: JSON.stringify({ cookie: 'cookie' }) });
  assert.equal(paired.status, 200);
  const result = await paired.json();
  const replay = await fetch(`${url}/pair`, { method: 'POST', headers, body: JSON.stringify({ cookie: 'cookie' }) });
  assert.equal(replay.status, 409);
  const sync = await fetch(`${url}/sync`, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${result.token}` }, body: JSON.stringify({ cookie: 'rotated' }) });
  assert.equal(sync.status, 200);
  assert.equal(saved[1].cookie, '__Secure-commandcode_prod_.session_token=rotated');
});

test('provider failures return a service error without exposing internal diagnostics', async (context) => {
  const { startBrowserSessionBridge } = require('../.test-build/main/browser-session-bridge.js');
  const { service } = createHarness({ verifySession: async () => { throw new Error('private provider diagnostic'); } });
  const pairing = service.createPairing(1, 'work@example.com');
  const bridge = await startBrowserSessionBridge(service, 0);
  context.after(() => bridge.close());
  const response = await fetch(`http://127.0.0.1:${bridge.port}/pair`, {
    method: 'POST', headers: { Origin: extensionOrigin, Authorization: `Bearer ${pairing.code}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: 'cookie' }),
  });
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(await response.json()), /private provider diagnostic/);
});

test('OpenCode and Command Code keep separate bindings and reject cross-provider cookies', async () => {
  const accounts = [
    { id: 1, provider: 'commandcode', name: 'Command', createdAt: 0, updatedAt: 0 },
    { id: 2, provider: 'opencode', name: 'OpenCode', createdAt: 0, updatedAt: 0 },
  ];
  const writes = [];
  const checks = [];
  const { service } = createHarness({
    getAccount: (id) => accounts.find((account) => account.id === id) ?? null,
    saveCookie: (id, cookie, workspaceId) => { writes.push({ id, cookie, workspaceId }); Object.assign(accounts.find((account) => account.id === id), { cookie, workspaceId }); },
    verifySession: async (cookie, provider) => ({ id: `${provider}-user`, email: 'work@example.com', ...(provider === 'opencode' ? { workspaceId: 'wrk_test' } : {}) }),
    checkQuota: async (account) => { checks.push(account); return { checkedAt: Date.now(), status: 'OK' }; },
  });
  const command = service.createPairing(1, 'work@example.com');
  await service.exchangePairing(command.code, extensionOrigin, 'command-cookie');
  const opencode = service.createPairing(2, 'work@example.com');
  const binding = await service.exchangePairing(opencode.code, extensionOrigin, 'open-cookie', 'opencode', 'wrk_test');
  assert.equal(service.getStatus(1).connected, true);
  assert.equal(service.getStatus(2).connected, true);
  assert.equal(writes[1].cookie, '__Host-console_session=open-cookie');
  assert.equal(writes[1].workspaceId, 'wrk_test');
  assert.equal(checks[1].endpoint, 'https://opencode.ai/console/api/go/status');
  assert.equal(checks[1].workspaceId, 'wrk_test');
  assert.throws(() => service.syncCookie(binding.token, extensionOrigin, 'wrong-provider', 'commandcode'));
});

test('normalizeClaudeSessionKey extracts sessionKey from raw token, cookie header and DevTools rows', () => {
  const { normalizeClaudeSessionKey } = require('../.test-build/main/claude2api-client.js');
  const token = 'sk-ant-sid02-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-abcdef-123456AAA';
  assert.equal(normalizeClaudeSessionKey(token), token);
  assert.equal(normalizeClaudeSessionKey(`sessionKey=${token}; Path=/; HttpOnly`), token);
  assert.equal(normalizeClaudeSessionKey(`sessionKey\t${token}\t.claude.ai\t/\t2027-04-17T10:33:56.835Z\t120\t✓\t✓\tLax`), token);
  assert.equal(normalizeClaudeSessionKey('invalid-cookie-value'), null);
  assert.equal(normalizeClaudeSessionKey(''), null);
});

test('claude2api SSE import and quota check parse 5h and 7d usage windows and subscription plan', async (context) => {
  const http = require('node:http');
  const {
    importSessionKeyToClaude2Api,
    checkClaudeQuota,
  } = require('../.test-build/main/claude2api-client.js');

  const validSessionKey = 'sk-ant-sid02-TEST_CLAUDE2API_SESSION_KEY_1234567890_ABCDEF';
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk.toString(); });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
      if (req.method === 'POST' && req.url === '/api/accounts/import') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end([
          'event: progress',
          'data: {"completed":1,"email":"claude-pro@example.com","failed":0,"imported":1,"total":1}',
          '',
          'event: done',
          'data: {"done":true,"failed":0,"imported":1,"total":1}',
          '',
        ].join('\n'));
        return;
      }
      if (req.method === 'GET' && req.url === '/api/accounts') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          accounts: [{
            email: 'claude-pro@example.com',
            org_uuid: 'org-123',
            subscription_plan: 'claude_pro',
            status: 'active',
            has_session: true,
            usage: {
              windows: {
                '5h': { utilization: 0.35, resets_at: 1800000000, status: 'within_limit' },
                '7d': { utilization: 0.6, resets_at: 1800500000, status: 'within_limit' },
              },
            },
          }],
        }));
        return;
      }
      if (req.method === 'POST' && req.url === '/api/accounts/refresh') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          account: {
            email: 'claude-pro@example.com',
            org_uuid: 'org-123',
            subscription_plan: 'claude_pro',
            status: 'active',
            has_session: true,
            usage: {
              windows: {
                '5h': { utilization: 0.35, resets_at: 1800000000, status: 'within_limit' },
                '7d': { utilization: 0.6, resets_at: 1800500000, status: 'within_limit' },
              },
            },
          },
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => server.close());
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const imported = await importSessionKeyToClaude2Api(`sessionKey=${validSessionKey}`, {
    baseUrl,
    adminPassword: 'claude2api',
  });
  assert.equal(imported.email, 'claude-pro@example.com');
  assert.equal(imported.sessionKey, validSessionKey);
  assert.equal(imported.account.subscription_plan, 'claude_pro');
  assert.equal(requests[0].auth, 'Bearer claude2api');
  assert.deepEqual(JSON.parse(requests[0].body), { session_keys: validSessionKey });

  const snapshot = await checkClaudeQuota(
    {
      id: 99,
      provider: 'claude',
      name: 'claude-pro@example.com',
      cookie: `sessionKey=${validSessionKey}`,
      endpoint: `${baseUrl}/api/accounts`,
      createdAt: 0,
      updatedAt: 0,
    },
    { adminPassword: 'claude2api' },
  );
  assert.equal(snapshot.status, 'OK');
  assert.equal(snapshot.fiveHour.used, 35);
  assert.equal(snapshot.fiveHour.cap, 100);
  assert.equal(snapshot.fiveHour.unit, 'percent');
  assert.equal(snapshot.weekly.used, 60);
  assert.equal(snapshot.weekly.cap, 100);
  assert.equal(snapshot.weekly.unit, 'percent');
  assert.equal(JSON.parse(snapshot.rawResponse).subscription_plan, 'claude_pro');
});

test('claude2api rejects non-loopback endpoints and surfaces SSE failed:1 errors cleanly', async (context) => {
  const http = require('node:http');
  const {
    importSessionKeyToClaude2Api,
    checkClaudeQuota,
  } = require('../.test-build/main/claude2api-client.js');

  const validSessionKey = 'sk-ant-sid02-EXPIRED_CLAUDE_SESSION_KEY_1234567890_ABCDEF';

  // 1. Non-loopback endpoint must be rejected to prevent credential exfiltration
  const spoofed = await checkClaudeQuota({
    id: 100,
    provider: 'claude',
    name: 'claude@example.com',
    cookie: `sessionKey=${validSessionKey}`,
    endpoint: 'https://evil.example.com:8789',
    createdAt: 0,
    updatedAt: 0,
  });
  assert.equal(spoofed.status, 'ERROR');
  assert.match(spoofed.errorMessage, /loopback/i);

  // 2. SSE failed:1 surfaces the upstream error message and marks authRequired
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/accounts/import') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end([
        'event: progress',
        'data: {"completed":0,"failed":0,"imported":0,"total":1}',
        '',
        'event: progress',
        'data: {"completed":1,"email":"","error":"sessionKey 已失效或格式错误","failed":1,"imported":0,"total":1}',
        '',
        'event: done',
        'data: {"done":true,"failed":1,"imported":0,"total":1}',
        '',
      ].join('\n'));
      return;
    }
    if (req.method === 'GET' && req.url === '/api/accounts') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accounts: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => server.close());
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const failedImport = await importSessionKeyToClaude2Api(validSessionKey, { baseUrl });
  assert.equal(failedImport.success, false);
  assert.equal(failedImport.failed, 1);
  assert.match(failedImport.error, /sessionKey/);

  const quotaSnap = await checkClaudeQuota(
    {
      id: 101,
      provider: 'claude',
      name: 'claude@example.com',
      cookie: `sessionKey=${validSessionKey}`,
      endpoint: baseUrl,
      createdAt: 0,
      updatedAt: 0,
    },
  );
  assert.equal(quotaSnap.status, 'ERROR');
  assert.equal(quotaSnap.authRequired, true);
  assert.match(quotaSnap.errorMessage, /sessionKey/);
});

test('Claude browser session pairing pushes sessionKey through verifySession and stores sessionKey cookie', async () => {
  const { verifyBrowserSession } = require('../.test-build/main/commandcode-session.js');
  const http = require('node:http');
  const validSessionKey = 'sk-ant-sid01-PAIRING_CLAUDE_SESSION_KEY_9876543210_ZYXWVU';

  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/accounts/import') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('event: progress\ndata: {"completed":1,"email":"claude-user@example.com","failed":0,"imported":1,"total":1}\n\nevent: done\ndata: {"done":true,"failed":0,"imported":1,"total":1}\n\n');
      return;
    }
    if (req.method === 'GET' && req.url === '/api/accounts') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accounts: [{ email: 'claude-user@example.com', subscription_plan: 'claude_max', status: 'active' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/accounts/refresh') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ account: { email: 'claude-user@example.com', subscription_plan: 'claude_max', status: 'active' } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const prevUrl = process.env.CLAUDE2API_BASE_URL;
  process.env.CLAUDE2API_BASE_URL = `http://127.0.0.1:${port}`;
  try {
    const account = { id: 3, provider: 'claude', name: 'claude-user@example.com', createdAt: 0, updatedAt: 0 };
    const saved = [];
    const { service } = createHarness({
      getAccount: (id) => (id === 3 ? account : null),
      saveCookie: (id, cookie) => { saved.push({ id, cookie }); account.cookie = cookie; },
      verifySession: (cookie, provider, workspaceId) => verifyBrowserSession(cookie, provider, workspaceId),
    });
    const pairing = service.createPairing(3, 'claude-user@example.com');
    const result = await service.exchangePairing(pairing.code, extensionOrigin, validSessionKey, 'claude');
    assert.equal(result.email, 'claude-user@example.com');
    assert.equal(saved[0].cookie, `sessionKey=${validSessionKey}`);
  } finally {
    if (prevUrl === undefined) delete process.env.CLAUDE2API_BASE_URL;
    else process.env.CLAUDE2API_BASE_URL = prevUrl;
    server.close();
  }
});

test('upsertClaudeQuotaAccount normalizes legacy claude2api notes to Claude2API', () => {
  const { upsertClaudeQuotaAccount } = require('../.test-build/main/claude-login-window.js');
  const rows = [
    {
      id: 11,
      provider: 'claude',
      name: 'claude-legacy@example.com',
      cookie: 'sessionKey=sk-ant-sid01-OLD_SESSION_KEY_1234567890_ABCDEF',
      note: 'Gói: claude_pro (claude2api)',
      createdAt: 0,
      updatedAt: 0,
    },
  ];
  const updates = [];
  const fakeDb = {
    getQuotaAccounts: () => rows,
    getQuotaAccountById: (id) => rows.find((r) => r.id === id) || null,
    updateQuotaAccount: (id, input) => {
      updates.push({ id, input });
      Object.assign(rows[0], input);
      return true;
    },
    createQuotaAccount: () => 12,
    updateQuotaResult: () => {},
  };

  upsertClaudeQuotaAccount(fakeDb, {
    email: 'claude-legacy@example.com',
    sessionKey: 'sk-ant-sid01-NEW_SESSION_KEY_1234567890_ABCDEF',
    subscriptionPlan: 'claude_pro',
  });

  assert.equal(updates.length, 1);
  assert.equal(updates[0].input.note, 'Gói: claude_pro (Claude2API)');
});

