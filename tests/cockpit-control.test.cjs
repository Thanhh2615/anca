const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { readCockpitControlSnapshot, requestCockpitRefresh } = require(path.resolve(__dirname, process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build', 'main/cockpit-control.js'));

async function fixture(t, details) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-control-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'codex_accounts'));
  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({ accounts: details.map(({ id, email }) => ({ id, email })) }));
  for (const detail of details) await fs.writeFile(path.join(root, 'codex_accounts', `${detail.id}.json`), JSON.stringify(detail));
  return root;
}

test('Cockpit cached detail maps real remaining quota, resets and expired subscription without leaking credentials', async t => {
  const root = await fixture(t, [{ id: 'one', email: 'person@example.com', plan_type: 'plus', account_id: 'workspace-1', organization_id: 'org-1',
    subscription_active_until: '2020-01-01T00:00:00Z', subscription_query_last_success_at: 1800000000,
    usage_updated_at: Math.floor(Date.now() / 1000), tokens: { access_token: 'private-token' },
    quota: { hourly_percentage: 35, hourly_reset_time: 1800000000, hourly_window_minutes: 300,
      weekly_percentage: 0, weekly_window_present: false, raw_data: { secret: 'private-token' } },
  }]);
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Read snapshot must not trigger report/provider refresh'); });
  const result = await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root);
  assert.equal(result.accounts[0].primary.remainingPercent, 35);
  assert.equal(result.accounts[0].primary.resetAt, 1800000000000);
  assert.equal(result.accounts[0].secondary, null);
  assert.equal(result.accounts[0].subscriptionEndsAt, Date.parse('2020-01-01T00:00:00Z'));
  assert.equal(result.accounts[0].subscriptionCheckedAt, 1800000000000);
  assert.equal(result.accounts[0].stale, false);
  assert.equal(JSON.stringify(result).includes('private-token'), false);
});

test('Cockpit decrypts the official AES-GCM envelope read-only and rejects identity mismatch', async t => {
  const root = await fixture(t, [{ id: 'one', email: 'person@example.com' }, { id: 'two', email: 'other@example.com' }]);
  const key = crypto.randomBytes(32);
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify({ id: 'one', email: 'person@example.com', quota: { hourly_percentage: 67 } })), cipher.final(), cipher.getAuthTag()]);
  const envelope = JSON.stringify({ version: 1, kind: 'codex', algorithm: 'AES-256-GCM', key_id: 'local-secure-account-storage-v1', nonce: nonce.toString('base64'), ciphertext: encrypted.toString('base64') });
  await fs.writeFile(path.join(root, 'secure-account-storage.key'), key.toString('base64'));
  await fs.writeFile(path.join(root, 'codex_accounts/one.json'), envelope);
  await fs.writeFile(path.join(root, 'codex_accounts/two.json'), envelope);
  const result = await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root);
  assert.equal(result.accounts.find(row => row.id === 'one').primary.remainingPercent, 67);
  assert.equal(result.accounts.find(row => row.id === 'two').detailAvailable, false);
  assert.equal(await fs.readFile(path.join(root, 'codex_accounts/one.json'), 'utf8'), envelope);
});

test('Cockpit reads native aggregate quota with a full-pool key and reports membership without exposing secrets', async t => {
  const root = await fixture(t, [{ id: 'one', email: 'person@example.com' }]);
  await fs.writeFile(path.join(root, 'codex_local_access.json'), JSON.stringify({ enabled: true, port: 8787, apiKey: 'legacy-secret', accountIds: ['one'], pausedAccountIds: ['one'], boundOauthAccountId: 'one', apiKeys: [
    { id: 'limited', key: 'limited-secret', enabled: true, inheritAccountPool: false, accountIds: ['one'] },
    { id: 'full', key: 'full-secret', enabled: true, inheritAccountPool: true },
  ] }));
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'http://127.0.0.1:8787/v1/cockpit/quota');
    assert.equal(options.headers.Authorization, 'Bearer full-secret');
    assert.equal(options.redirect, 'error');
    return Response.json({ version: 1, scope: 'api_key_account_pool', accountCount: 2, includedAccountCount: 2, availableAccountCount: 1, abnormalAccountCount: 1, missingAccountCount: 0, cooldownAccountCount: 0, fiveHourRemainingPercent: 145, fiveHourCapacityPercent: 200, stale: true });
  });
  const result = await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root);
  assert.equal(result.pool.connection, 'ONLINE');
  assert.equal(result.pool.quota.fiveHourRemainingPercent, 145);
  assert.equal(result.accounts[0].inPool, true);
  assert.equal(result.accounts[0].paused, true);
  assert.equal(result.accounts[0].isOAuthRepresentative, true);
  assert.equal(result.capabilities.editPool, false);
  assert.equal(result.capabilities.bindOAuth, false);
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('Cockpit refresh only calls the official configured report endpoint explicitly', async t => {
  const root = await fixture(t, []);
  await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({ report_enabled: true, report_port: 8788, report_token: 'private&token' }));
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { calls.push(String(url)); assert.equal(options.redirect, 'error'); return new Response('private response'); });
  const snapshot = await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root);
  assert.equal(snapshot.capabilities.requestRefresh, true);
  assert.equal(calls.length, 0);
  const result = await requestCockpitRefresh(root);
  assert.equal(result.success, true);
  assert.equal(calls[0], 'http://127.0.0.1:8788/report?token=private%26token&format=yaml');
  assert.equal(JSON.stringify(result).includes('private'), false);
});

test('overlapping automatic and manual Cockpit refreshes share one request', async t => {
  const root = await fixture(t, []);
  await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({ report_enabled: true, report_port: 8788, report_token: 'fixture' }));
  const gate = Promise.withResolvers();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async () => { calls.push('refresh'); await gate.promise; return new Response('ok'); });
  const first = requestCockpitRefresh(root);
  const second = requestCockpitRefresh(root);
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(calls.length, 1);
  await requestCockpitRefresh(root);
  assert.equal(calls.length, 2, 'later refreshes still run');
});

test('Cockpit pagination keeps same-email workspaces distinct and never invents missing windows', async t => {
  const root = await fixture(t, [
    { id: 'workspace-b', email: 'same@example.com', account_id: 'b', quota: { hourly_percentage: 101, weekly_percentage: -1 } },
    { id: 'workspace-a', email: 'same@example.com', account_id: 'a', usage_updated_at: Math.floor(Date.now() / 1000) + 60 },
  ]);
  const first = await readCockpitControlSnapshot({ offset: 0, limit: 1, search: 'same@' }, root);
  const second = await readCockpitControlSnapshot({ offset: 1, limit: 1, search: 'same@' }, root);
  assert.equal(first.total, 2);
  assert.equal(first.accounts[0].id, 'workspace-a');
  assert.equal(first.accounts[0].stale, true);
  assert.equal(second.accounts[0].id, 'workspace-b');
  assert.equal(second.accounts[0].primary, null);
  assert.equal(second.accounts[0].secondary, null);
  assert.equal(second.accounts[0].subscriptionEndsAt, null);
  assert.equal(second.capabilities.requestRefresh, false);
});

test('Cockpit does not use limited keys as a full pool or contact disabled services', async t => {
  const root = await fixture(t, [{ id: 'one', email: 'person@example.com' }]);
  const pool = { enabled: true, port: 8787, apiKey: 'legacy-secret', accountIds: ['one'], apiKeys: [
    { key: 'limited-secret', inheritAccountPool: false, accountIds: ['one'] },
  ] };
  await fs.writeFile(path.join(root, 'codex_local_access.json'), JSON.stringify(pool));
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Must not contact service'); });
  const limited = await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root);
  assert.equal(limited.pool.connection, 'UNAVAILABLE');
  assert.equal(limited.pool.quota, null);
  await fs.writeFile(path.join(root, 'codex_local_access.json'), JSON.stringify({ ...pool, enabled: false }));
  assert.equal((await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root)).pool.connection, 'DISABLED');
  assert.equal((await requestCockpitRefresh(root)).success, false);
});

test('Cockpit bounds file inputs and sanitizes failed service responses', async t => {
  const root = await fixture(t, [{ id: 'one', email: 'person@example.com' }]);
  await fs.writeFile(path.join(root, 'codex_accounts/one.json'), ' '.repeat(2 * 1024 * 1024 + 1));
  await fs.writeFile(path.join(root, 'codex_local_access.json'), JSON.stringify({ enabled: true, port: 8787, apiKey: 'private-token', accountIds: ['one'] }));
  t.mock.method(globalThis, 'fetch', async () => new Response('private-token', { status: 401 }));
  const result = await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root);
  assert.equal(result.accounts[0].detailAvailable, false);
  assert.equal(result.accounts[0].primary, null);
  assert.equal(result.pool.connection, 'UNAVAILABLE');
  assert.equal(JSON.stringify(result).includes('private-token'), false);
  await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({ report_enabled: true, report_port: 8788, report_token: 'private-token' }));
  assert.equal((await requestCockpitRefresh(root)).success, false);
});
