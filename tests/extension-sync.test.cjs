const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function createExtensionHarness() {
  const { createBrowserSyncService } = await import(pathToFileURL(path.join(__dirname, '../extension/session-sync.js')));
  const saved = { pairing: { token: 'a'.repeat(64), storeId: '0', email: 'work@example.com' } };
  const scenario = { needsLogin: true, identity: null, networkFailure: false };
  const opened = [];
  const writes = [];
  const browser = {
    storage: { local: { get: async () => ({ ...saved }), set: async (value) => Object.assign(saved, value) } },
    cookies: { get: async () => ({ value: 'browser-cookie', storeId: '0' }) },
    tabs: { query: async () => [], create: async (options) => { opened.push(options); } },
    action: { setBadgeText: async () => {} },
  };
  const request = async (url, options) => {
    if (scenario.networkFailure) throw new TypeError('Failed to fetch');
    if (url.includes('/auth/get-session')) return { ok: true, status: 200, json: async () => scenario.identity };
    writes.push({ url, cookie: JSON.parse(options.body).cookie });
    return { ok: true, json: async () => ({ needsLogin: scenario.needsLogin, email: 'work@example.com' }) };
  };
  return { service: createBrowserSyncService(browser, request), scenario, opened, writes, saved };
}

test('expired session opens one login tab across repeated background wakes and rotates without manual paste', async () => {
  const { service, scenario, opened, writes } = await createExtensionHarness();
  await service.sync();
  await service.sync();
  assert.equal(opened.length, 1);
  assert.equal(writes[0].cookie, null);
  scenario.identity = { user: { id: 'user-1' } };
  scenario.needsLogin = false;
  await service.sync();
  assert.equal(writes[2].cookie, 'browser-cookie');
  scenario.identity = null;
  scenario.needsLogin = true;
  await service.sync();
  assert.equal(opened.length, 2);
});

test('app/network outage preserves pairing and does not open login tabs', async () => {
  const { service, scenario, opened, saved } = await createExtensionHarness();
  scenario.networkFailure = true;
  const result = await service.sync();
  assert.equal(result.error, true);
  assert.equal(opened.length, 0);
  assert.equal(saved.pairing.token, 'a'.repeat(64));
});

test('concurrent cookie events share one sync operation', async () => {
  const { service, writes } = await createExtensionHarness();
  await Promise.all([service.sync(), service.sync(), service.sync()]);
  assert.equal(writes.length, 1);
});

test('OpenCode pairing keeps existing Command Code credentials and sends workspace with its own cookie', async () => {
  const { createBrowserSyncService } = await import(pathToFileURL(path.join(__dirname, '../extension/session-sync.js')));
  const saved = { pairing: { token: 'command-token', email: 'command@example.com' } };
  const calls = [];
  const browser = {
    storage: { local: { get: async () => ({ ...saved }), set: async (value) => Object.assign(saved, value) } },
    cookies: { get: async ({ name }) => { assert.equal(name, '__Host-console_session'); return { value: 'open-cookie', storeId: '0' }; } },
    action: { setBadgeText: async () => {} },
  };
  const request = async (url, options) => {
    if (url.endsWith('/auth/session')) return { ok: true, status: 200, json: async () => ({ user: { id: 'open-user' } }) };
    if (url.endsWith('/api/orgs')) return { ok: true, status: 200, json: async () => [{ id: 'wrk_test', name: 'Personal' }] };
    calls.push({ url, payload: JSON.parse(options.body) });
    return { ok: true, json: async () => url.endsWith('/pair') ? { token: 'open-token', email: 'open@example.com' } : { needsLogin: false, email: 'open@example.com' } };
  };
  const service = createBrowserSyncService(browser, request, Date.now, 'opencode');
  assert.deepEqual(await service.listWorkspaces(), [{ id: 'wrk_test', name: 'Personal' }]);
  await service.pair('a'.repeat(64), 'wrk_test');
  assert.equal(saved.pairing.token, 'command-token');
  assert.equal(saved.pairing_opencode.token, 'open-token');
  assert.equal(calls[0].payload.provider, 'opencode');
  assert.equal(calls[0].payload.workspaceId, 'wrk_test');
  assert.equal(calls[0].payload.cookie, 'open-cookie');
});

test('OpenCode uses its refresh endpoint on 401 before asking for Google login', async () => {
  const { createBrowserSyncService } = await import(pathToFileURL(path.join(__dirname, '../extension/session-sync.js')));
  const saved = { pairing_opencode: { token: 'open-token', storeId: '0', workspaceId: 'wrk_test' } };
  const events = [];
  const browser = {
    storage: { local: { get: async () => ({ ...saved }), set: async (value) => Object.assign(saved, value) } },
    cookies: { get: async () => ({ value: 'new-open-cookie', storeId: '0' }) },
    tabs: { query: async () => { throw new Error('Should not open login'); } },
    action: { setBadgeText: async () => {} },
  };
  const request = async (url, options) => {
    events.push({ url, options });
    if (url.endsWith('/auth/session') && events.length === 1) return { ok: false, status: 401 };
    if (url.endsWith('/auth/refresh')) { assert.equal(options.method, 'POST'); return { ok: true, status: 200 }; }
    if (url.endsWith('/auth/session')) return { ok: true, status: 200, json: async () => ({ user: { id: 'open-user' } }) };
    assert.equal(JSON.parse(options.body).cookie, 'new-open-cookie');
    return { ok: true, json: async () => ({ needsLogin: false, email: 'open@example.com' }) };
  };
  const result = await createBrowserSyncService(browser, request, Date.now, 'opencode').sync();
  assert.equal(result.error, undefined);
  assert.equal(events.filter((event) => event.url.endsWith('/auth/refresh')).length, 1);
});

test('a successful provider cannot clear another provider login warning', async () => {
  const { createBrowserSyncService } = await import(pathToFileURL(path.join(__dirname, '../extension/session-sync.js')));
  const saved = { pairing: { token: 'command-token' }, attention_opencode: true };
  const badge = [];
  const browser = {
    storage: { local: { get: async () => ({ ...saved }), set: async (value) => Object.assign(saved, value) } },
    cookies: { get: async () => ({ value: 'command-cookie', storeId: '0' }) },
    action: { setBadgeText: async ({ text }) => badge.push(text) },
  };
  const request = async (url) => ({ ok: true, status: 200, json: async () => url.endsWith('/get-session') ? { user: { id: 'command-user' } } : { needsLogin: false, email: 'command@example.com' } });
  await createBrowserSyncService(browser, request).sync();
  assert.equal(badge.at(-1), '!');
  assert.equal(saved.attention_opencode, true);
});

test('Claude provider reads sessionKey cookie directly and syncs to Anca bridge', async () => {
  const { createBrowserSyncService } = await import(pathToFileURL(path.join(__dirname, '../extension/session-sync.js')));
  const saved = {};
  const calls = [];
  const sessionKey = 'sk-ant-sid02-CLAUDE_EXTENSION_TEST_COOKIE_1234567890';
  const browser = {
    storage: { local: { get: async () => ({ ...saved }), set: async (value) => Object.assign(saved, value) } },
    cookies: {
      get: async ({ name, url }) => {
        assert.equal(name, 'sessionKey');
        assert.match(url, /claude\.ai/);
        return { value: sessionKey, storeId: '0' };
      },
    },
    action: { setBadgeText: async () => {} },
  };
  const request = async (url, options) => {
    calls.push({ url, payload: JSON.parse(options.body) });
    return {
      ok: true,
      json: async () =>
        url.endsWith('/pair')
          ? { token: 'claude-token', email: 'claude@example.com' }
          : { needsLogin: false, email: 'claude@example.com' },
    };
  };
  const service = createBrowserSyncService(browser, request, Date.now, 'claude');
  await service.pair('b'.repeat(64));
  assert.equal(saved.pairing_claude.token, 'claude-token');
  assert.equal(calls[0].payload.provider, 'claude');
  assert.equal(calls[0].payload.cookie, sessionKey);
});
