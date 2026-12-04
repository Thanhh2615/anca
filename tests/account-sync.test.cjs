const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppDatabase } = require('../.test-build/main/database.js');

async function createFixture(context, connections = [
  { id: 'omni-codex', provider: 'codex', email: 'same@example.com', test_status: null, provider_specific_data: null, display_name: null, name: null },
]) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-account-sync-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const omni = { getConnections: async () => connections, getUsage: async () => { throw new Error('No live quota requests in inventory sync'); } };
  const database = new AppDatabase(path.join(directory, 'test.sqlite'), omni, require('./credential-storage-fixture.cjs'));
  await database.init();
  return database;
}

test('a deleted duplicate cannot hide a live renamed account from either source', async context => {
  const database = await createFixture(context);
  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'old@example.com', password: 'keep-secret', trial_end_date: '' },
    { original_email: 'same@example.com', trial_end_date: '' },
  ]);
  database.deleteChatGPTAccount(ids[1]);
  database.changeChatGPTEmail({ accountId: ids[0], newEmail: 'same@example.com' });
  await database.syncFromOmniRoute();
  database.syncCockpitInventory([{ provider: 'codex', id: 'cockpit-live', email: 'same@example.com', plan: null }]);
  const accounts = database.getChatGPTAccounts();
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].source, 'OMNIROUTE_COCKPIT');
  assert.equal(accounts[0].password, 'keep-secret');
});

test('Cockpit subscription expiry updates the existing ChatGPT expiry column and new accounts', async context => {
  const database = await createFixture(context);
  database.createChatGPTAccountsBulk([{ original_email: 'same@example.com', trial_end_date: '2099-01-01', password: 'keep-secret', plan: 'TEAM' }]);
  const rows = [
    { provider: 'codex', id: 'existing', email: 'same@example.com', plan: 'plus', subscriptionEndDate: '2026-11-15' },
    { provider: 'codex', id: 'new', email: 'new@example.com', plan: null, subscriptionEndDate: '2026-12-20' },
  ];
  database.syncCockpitInventory(rows);
  database.syncCockpitInventory(rows);
  const accounts = database.getChatGPTAccounts();
  assert.equal(accounts.length, 2);
  const existing = accounts.find(account => account.current_email === 'same@example.com');
  assert.equal(existing.trial_end_date, '2026-11-15');
  assert.equal(existing.password, 'keep-secret');
  assert.equal(existing.plan, 'TEAM');
  assert.equal(existing.check_status, 'UNKNOWN');
  assert.equal(accounts.find(account => account.current_email === 'new@example.com').trial_end_date, '2026-12-20');
});

test('Cockpit inventory merges by provider/email without replacing credentials, plan, dates or health', async context => {
  const database = await createFixture(context);
  database.createChatGPTAccountsBulk([{ original_email: 'same@example.com', password: 'private-password', trial_end_date: '2099-01-01', plan: 'TEAM', notes: 'Keep me' }]);
  const omniResult = await database.syncFromOmniRoute();
  assert.equal(omniResult.success, true, omniResult.error);
  assert.equal(omniResult.codexCount, 1);
  assert.equal(database.getChatGPTAccounts()[0].source, 'OMNIROUTE');
  const result = database.syncCockpitInventory([
    { provider: 'codex', id: 'cockpit-a', email: 'SAME@example.com', plan: 'plus' },
    { provider: 'codex', id: 'cockpit-b', email: 'same@example.com', plan: 'pro' },
    { provider: 'antigravity', id: 'agy-a', email: 'same@example.com', plan: null },
  ]);
  assert.equal(result.codexInserted, 0);
  assert.equal(result.antigravityInserted, 1);
  const accounts = database.getChatGPTAccounts();
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].source, 'OMNIROUTE_COCKPIT');
  assert.equal(accounts[0].password, 'private-password');
  assert.equal(accounts[0].plan, 'TEAM');
  assert.equal(accounts[0].notes, 'Keep me');
  assert.equal(accounts[0].trial_end_date, '2099-01-01');
  assert.equal(accounts[0].check_status, 'UNKNOWN');
  assert.equal(database.getAntigravityAccounts()[0].verification_status, 'UNVERIFIED');
  assert.equal(database.getAntigravityAccounts()[0].check_status, 'UNKNOWN');
  await database.syncFromOmniRoute();
  assert.equal(database.getChatGPTAccounts()[0].source, 'OMNIROUTE_COCKPIT');
  assert.equal(database.syncCockpitInventory([]).codexInserted, 0);
  assert.equal(database.getChatGPTAccounts().length, 1);
});

test('Cockpit expiry preserves missing or conflicting dates and accepts workspace consensus regardless of order', async context => {
  const database = await createFixture(context);
  database.createChatGPTAccountsBulk([{ original_email: 'same@example.com', trial_end_date: '2099-01-01' }]);
  const first = { provider: 'codex', id: 'workspace-a', email: 'same@example.com', plan: null, subscriptionEndDate: '2026-11-15' };
  const second = { ...first, id: 'workspace-b', subscriptionEndDate: '2026-12-15' };
  for (const rows of [[first, second], [second, first], [first, { ...second, subscriptionEndDate: null }]]) {
    database.syncCockpitInventory(rows);
    assert.equal(database.getChatGPTAccounts()[0].trial_end_date, '2099-01-01');
  }
  database.syncCockpitInventory([first, { ...second, subscriptionEndDate: first.subscriptionEndDate }]);
  assert.equal(database.getChatGPTAccounts()[0].trial_end_date, '2026-11-15');
  database.syncCockpitInventory([{ ...first, subscriptionEndDate: null }]);
  assert.equal(database.getChatGPTAccounts()[0].trial_end_date, '2026-11-15');
  database.syncCockpitInventory([{ ...first, provider: 'antigravity', email: 'agy@example.com' }]);
  assert.ok(!database.getAntigravityAccounts()[0].trial_end_date);
});

test('Cockpit sync is idempotent and does not restore deleted or archived accounts', async context => {
  const database = await createFixture(context);
  const rows = [
    { provider: 'codex', id: 'deleted', email: 'deleted@example.com', plan: 'plus' },
    { provider: 'antigravity', id: 'archived', email: 'archived@example.com', plan: null },
    { provider: 'codex', id: 'new', email: 'new@example.com', plan: 'plus' },
  ];
  database.syncCockpitInventory(rows);
  const deleted = database.getChatGPTAccounts().find(account => account.current_email === 'deleted@example.com');
  database.deleteChatGPTAccount(deleted.id);
  database.archiveAntigravityAccount(database.getAntigravityAccounts()[0].id);
  const result = database.syncCockpitInventory(rows);
  assert.equal(result.codexInserted, 0);
  assert.equal(result.antigravityInserted, 0);
  assert.equal(database.getChatGPTAccounts().length, 1);
  assert.equal(database.getChatGPTAccounts()[0].plan, null);
  assert.equal(database.getAntigravityAccounts({ archived: false }).length, 0);
});

test('Cockpit expiry matches the current email after Anca changes the login email', async context => {
  const database = await createFixture(context);
  const { ids } = database.createChatGPTAccountsBulk([{ original_email: 'old@example.com', trial_end_date: '2099-01-01' }]);
  database.changeChatGPTEmail({ accountId: ids[0], newEmail: 'new@example.com' });
  database.syncCockpitInventory([{ provider: 'codex', id: 'old', email: 'old@example.com', plan: null, subscriptionEndDate: '2026-11-15' }]);
  assert.equal(database.getChatGPTAccounts()[0].trial_end_date, '2099-01-01');
  database.syncCockpitInventory([{ provider: 'codex', id: 'new', email: 'new@example.com', plan: null, subscriptionEndDate: '2026-12-15' }]);
  assert.equal(database.getChatGPTAccounts()[0].trial_end_date, '2026-12-15');
});

test('a failed source does not prevent importing the other and overlapping requests coalesce', async () => {
  const { createAccountSyncService } = require('../.test-build/main/account-sync.js');
  const calls = { omni: 0, cockpit: 0, imports: 0 };
  const result = { success: true, antigravityCount: 0, codexCount: 1, totalAntigravityFound: 0, totalCodexFound: 1 };
  const service = createAccountSyncService({
    syncFromOmniRoute: async () => { calls.omni += 1; return { ...result, success: false, error: 'unavailable' }; },
    syncCockpitInventory: accounts => { calls.imports += 1; assert.equal(accounts.length, 1); return result; },
    syncCodexQuotaAccounts: async () => ({ success: true, count: 0 }),
  }, async () => { calls.cockpit += 1; return { accounts: [{ provider: 'codex', id: 'a', email: 'a@example.com', plan: null }], warnings: ['workspace ambiguity'] }; });
  const first = service();
  const second = service();
  assert.equal(first, second);
  const report = await first;
  assert.equal(report.success, false);
  assert.equal(report.cockpit.success, true);
  assert.equal(report.omniRoute.success, false);
  assert.deepEqual(calls, { omni: 1, cockpit: 1, imports: 1 });
  assert.ok(report.warnings.includes('workspace ambiguity'));
});

test('manual sync identifies missing accounts in both directions without creating or modifying external sessions', async context => {
  const { createAccountSyncService } = require('../.test-build/main/account-sync.js');
  const rows = [{ id: 'existing', provider: 'codex', email: 'existing@example.com', active: false,
    authType: 'oauth', refreshToken: 'private-existing' },
    { id: 'only-omni', provider: 'antigravity', email: 'omni-only@example.com', active: true, authType: 'oauth' }];
  const database = await createFixture(context, rows);
  const cockpitAccounts = [
      { provider: 'codex', id: 'cockpit-new', email: 'new@example.com', plan: 'PLUS', tokens: { refreshToken: 'private-cockpit' } },
      { provider: 'codex', id: 'cockpit-existing', email: 'EXISTING@example.com', plan: null },
  ];
  const service = createAccountSyncService(database, async () => ({
    accounts: cockpitAccounts, warnings: [], codexReadable: true,
  }), undefined, async () => rows);
  const pending = service();
  assert.equal(service(), pending);
  const report = await pending;
  assert.equal(report.omniRouteLogin.available, true);
  assert.equal(report.omniRouteLogin.existing, 1);
  assert.deepEqual(report.omniRouteLogin.missing.map(account => account.email), ['new@example.com']);
  assert.equal(report.cockpitLogin.available, true);
  assert.deepEqual(report.cockpitLogin.missing.map(account => account.email), ['omni-only@example.com']);
  assert.equal(report.success, false, 'a missing native login is pending, not a successful external import');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].refreshToken, 'private-existing');
  assert.equal(rows[0].active, false);
  assert.equal(JSON.stringify(report).includes('private-'), false);
  assert.equal(database.getChatGPTAccounts().find(account => account.current_email === 'new@example.com').source, 'COCKPIT');
  rows.push({ id: 'native-new-session', provider: 'codex', email: 'new@example.com', active: true,
    authType: 'oauth', refreshToken: 'independent-native-token' });
  cockpitAccounts.push({ id: 'independent-cockpit-session', provider: 'antigravity', email: 'omni-only@example.com', plan: null });
  const completed = await service();
  assert.equal(completed.omniRouteLogin.missing.length, 0);
  assert.equal(completed.success, true);
  assert.equal(database.getChatGPTAccounts().find(account => account.current_email === 'new@example.com').source, 'OMNIROUTE_COCKPIT');
  assert.equal(rows[2].refreshToken, 'independent-native-token');
  assert.equal(completed.cockpitLogin.missing.length, 0);
  assert.equal(database.getAntigravityAccounts()[0].source, 'OMNIROUTE_COCKPIT');
});

test('incomplete Cockpit indexes never turn unreadable or skipped records into missing logins', async context => {
  const { createAccountSyncService } = require('../.test-build/main/account-sync.js');
  const { readCockpitAccounts } = require('../.test-build/main/cockpit-client.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-incomplete-inventory-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const rows = [{ id: 'omni-only', provider: 'codex', email: 'present@example.com' }];
  const database = await createFixture(context, rows);
  for (const [filename, contents] of [
    ['accounts.json', '{broken'], ['codex_accounts.json', '{broken'],
    ['codex_accounts.json', JSON.stringify({ accounts: [{ id: 'invalid', email: 'not-an-email' }] })],
    ['codex_accounts.json', JSON.stringify({ accounts: [{ id: 'same', email: 'one@example.com' }, { id: 'same', email: 'two@example.com' }] })],
  ]) {
    for (const file of ['accounts.json', 'codex_accounts.json']) fs.writeFileSync(path.join(directory, file), '{"accounts":[]}');
    fs.writeFileSync(path.join(directory, filename), contents);
    const report = await createAccountSyncService(database, () => readCockpitAccounts(directory), undefined, async () => rows)();
    assert.equal(report.cockpitLogin.available, false, filename + ': comparison requires a complete inventory');
    assert.equal(report.omniRouteLogin.available, false);
    assert.deepEqual(report.cockpitLogin.missing, []);
    assert.equal(report.success, false);
    assert.equal(report.omniRoute.success, true, 'readable inventory is still imported into Anca');
  }
});

test('bidirectional comparison normalizes aliases and email case without merging different providers or workspaces', async context => {
  const { createAccountSyncService } = require('../.test-build/main/account-sync.js');
  const rows = [
    { id: 'agy-1', provider: 'agy', email: ' SAME@example.com ' },
    { id: 'agy-2', provider: 'antigravity', email: 'same@example.com' },
    { id: 'codex-1', provider: 'codex', email: 'same@example.com' },
    { id: 'ignored', provider: 'unrelated', email: 'other@example.com' },
  ];
  const database = await createFixture(context, rows);
  const report = await createAccountSyncService(database, async () => ({ accounts: [
    { id: 'workspace-1', provider: 'codex', email: 'SAME@example.com', plan: 'PLUS' },
    { id: 'workspace-2', provider: 'codex', email: 'same@example.com', plan: 'TEAM' },
  ], warnings: [] }), undefined, async () => rows)();
  assert.equal(report.omniRouteLogin.existing, 1, 'same-email workspaces are not separate login instructions');
  assert.deepEqual(report.omniRouteLogin.missing, []);
  assert.deepEqual(report.cockpitLogin.missing.map(account => [account.provider, account.email]), [['antigravity', 'same@example.com']]);
  assert.equal(report.cockpitLogin.existing, 1);
  assert.equal(report.success, false);
});

test('a failed OmniRoute comparison read preserves Anca imports without inventing missing logins', async context => {
  const { createAccountSyncService } = require('../.test-build/main/account-sync.js');
  const database = await createFixture(context);
  const report = await createAccountSyncService(database, async () => ({ accounts: [
    { id: 'cockpit', provider: 'codex', email: 'cockpit@example.com', plan: null },
  ], warnings: [] }), undefined, async () => { throw new Error('unavailable'); })();
  assert.equal(report.omniRoute.success, true);
  assert.equal(report.cockpit.success, true);
  assert.equal(report.omniRouteLogin.available, false);
  assert.equal(report.cockpitLogin.available, false);
  assert.deepEqual(report.cockpitLogin.missing, []);
  assert.equal(report.success, false);
  assert.equal(database.getChatGPTAccounts().length, 2);
});

test('API-key connections cannot hide OAuth login instructions or count as an existing native account', async context => {
  const { createAccountSyncService } = require('../.test-build/main/account-sync.js');
  const rows = [
    { id: 'valid', provider: 'codex', email: 'omni@example.com', authType: 'oauth' },
    { id: 'key-no-email', provider: 'codex', email: null, name: 'API key', authType: 'apikey' },
    { id: 'key-with-email', provider: 'codex', email: 'cockpit@example.com', authType: 'apikey' },
  ];
  const database = await createFixture(context, rows);
  const report = await createAccountSyncService(database, async () => ({ accounts: [
    { id: 'cockpit', provider: 'codex', email: 'cockpit@example.com', plan: null },
  ], warnings: [] }), undefined, async () => rows)();
  assert.equal(report.omniRouteLogin.available, true);
  assert.equal(report.cockpitLogin.available, true);
  assert.deepEqual(report.omniRouteLogin.missing.map(account => account.email), ['cockpit@example.com']);
  assert.deepEqual(report.cockpitLogin.missing.map(account => account.email), ['omni@example.com']);
});

test('Cockpit manual and watcher sync discard an older in-flight snapshot after a newer request', async context => {
  const { createCockpitInventorySyncService, createAccountSyncService } = require('../.test-build/main/account-sync.js');
  const database = await createFixture(context, []);
  const deferred = Promise.withResolvers();
  const started = Promise.withResolvers();
  const state = { reads: 0 };
  const reader = async () => {
    state.reads += 1;
    if (state.reads === 1) { started.resolve(); return deferred.promise; }
    return { accounts: [{ provider: 'codex', id: 'a', email: 'same@example.com', plan: null, subscriptionEndDate: '2026-12-15' }], warnings: [] };
  };
  const synchronizeCockpit = createCockpitInventorySyncService(database, reader);
  const synchronizeAll = createAccountSyncService(database, reader, synchronizeCockpit);
  const manual = synchronizeAll();
  await started.promise;
  const watcher = synchronizeCockpit();
  deferred.resolve({ accounts: [{ provider: 'codex', id: 'a', email: 'same@example.com', plan: null, subscriptionEndDate: '2026-11-15' }], warnings: [] });
  await Promise.all([manual, watcher]);
  assert.equal(state.reads, 2);
  assert.equal(database.getChatGPTAccounts()[0].trial_end_date, '2026-12-15');
});

test('Cockpit retries an invalidated failed read and a later call recovers from a standalone failure', async context => {
  const { createCockpitInventorySyncService } = require('../.test-build/main/account-sync.js');
  const database = await createFixture(context, []);
  const deferred = Promise.withResolvers();
  const started = Promise.withResolvers();
  const state = { reads: 0 };
  const synchronize = createCockpitInventorySyncService(database, async () => {
    state.reads += 1;
    if (state.reads === 1) { started.resolve(); return deferred.promise; }
    if (state.reads === 3) throw new Error('offline');
    return { accounts: [{ provider: 'codex', id: 'a', email: 'same@example.com', plan: null, subscriptionEndDate: '2026-12-15' }], warnings: [] };
  });
  const first = synchronize();
  await started.promise;
  const newer = synchronize();
  deferred.reject(new Error('index temporarily unavailable during rewrite'));
  await Promise.all([first, newer]);
  assert.equal(state.reads, 2);
  assert.equal(database.getChatGPTAccounts()[0].trial_end_date, '2026-12-15');
  await assert.rejects(synchronize(), /offline/);
  await synchronize();
  assert.equal(state.reads, 4);
});

test('same email in multiple OmniRoute workspaces cannot auto-bind Cockpit quota', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-workspace-sync-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const database = new AppDatabase(path.join(directory, 'test.sqlite'), {
    getConnections: async () => ['workspace-a', 'workspace-b'].map(id => ({ id, provider: 'codex', email: 'shared@example.com' })),
    getUsage: async () => { throw new Error('Must not choose an arbitrary workspace'); },
  }, require('./credential-storage-fixture.cjs'));
  await database.init();
  database.syncCockpitInventory([{ provider: 'codex', id: 'cockpit-a', email: 'shared@example.com', plan: null }]);
  await database.syncCodexQuotaAccounts();
  assert.equal(database.getQuotaAccounts('codex').length, 0);
  database.createQuotaAccount({ provider: 'codex', name: 'shared@example.com' });
  const account = database.getQuotaAccounts('codex')[0];
  assert.equal(account.omniConnectionId, null);
  const quota = await database.checkCodexQuotaAccount(account);
  assert.equal(quota.status, 'UNKNOWN');
  assert.match(quota.errorMessage, /nhiều|workspace/);
});

test('combined inventory cannot recreate removed accounts or downgrade an unknown Antigravity plan', async context => {
  const database = await createFixture(context, [
    { id: 'agy', provider: 'antigravity', email: 'pro@example.com', provider_specific_data: null },
    { id: 'gone', provider: 'codex', email: 'removed@example.com', provider_specific_data: null },
  ]);
  database.createAntigravityAccount({ google_email: 'pro@example.com', quota_plan: 'PRO', verification_status: 'UNVERIFIED' });
  const { ids } = database.createChatGPTAccountsBulk([{ original_email: 'removed@example.com', trial_end_date: '' }]);
  database.deleteChatGPTAccount(ids[0]);
  const result = await database.syncFromOmniRoute();
  assert.equal(result.success, true, result.error);
  assert.equal(database.getChatGPTAccounts().length, 0);
  assert.equal(database.getAntigravityAccounts()[0].quota_plan, 'PRO');
});

test('a failed OmniRoute quota inventory preserves previously confirmed connection links', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-link-sync-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const state = { unavailable: false };
  const database = new AppDatabase(path.join(directory, 'test.sqlite'), {
    getConnections: async () => {
      if (state.unavailable) throw new Error('offline');
      return [{ id: 'confirmed', provider: 'codex', email: 'linked@example.com', provider_specific_data: null }];
    }, getUsage: async () => { throw new Error('No quota requests'); },
  }, require('./credential-storage-fixture.cjs'));
  await database.init();
  await database.syncFromOmniRoute();
  await database.syncCodexQuotaAccounts();
  assert.equal(database.getQuotaAccounts('codex')[0].omniConnectionId, 'confirmed');
  state.unavailable = true;
  const result = await database.syncCodexQuotaAccounts();
  assert.equal(result.success, false);
  assert.equal(database.getQuotaAccounts('codex')[0].omniConnectionId, 'confirmed');
});

test('inventory metadata fills missing plans and never replaces a saved manual plan', async context => {
  const database = await createFixture(context, [
    { id: 'codex-plan', provider: 'codex', email: 'manual@example.com', provider_specific_data: JSON.stringify({ plan: 'plus' }) },
    { id: 'agy-plan', provider: 'antigravity', email: 'agy-manual@example.com', provider_specific_data: JSON.stringify({ plan: 'pro' }) },
  ]);
  database.createChatGPTAccountsBulk([{ original_email: 'manual@example.com', trial_end_date: '', plan: 'TEAM' }]);
  database.createAntigravityAccount({ google_email: 'agy-manual@example.com', quota_plan: 'ENTERPRISE', verification_status: 'UNVERIFIED' });
  await database.syncFromOmniRoute();
  assert.equal(database.getChatGPTAccounts()[0].plan, 'TEAM');
  assert.equal(database.getAntigravityAccounts()[0].quota_plan, 'ENTERPRISE');
});

test('repeating an unknown Antigravity inventory keeps UNKNOWN without violating non-null storage', async context => {
  const database = await createFixture(context, [{ id: 'unknown-agy', provider: 'antigravity', email: 'unknown@example.com', provider_specific_data: null }]);
  assert.equal((await database.syncFromOmniRoute()).success, true);
  const repeated = await database.syncFromOmniRoute();
  assert.equal(repeated.success, true, repeated.error);
  assert.equal(database.getAntigravityAccounts().length, 1);
  assert.equal(database.getAntigravityAccounts()[0].quota_plan, 'UNKNOWN');
});

test('Cockpit health and plan enrichment updates check_status, check_reason, last_checked_at and plan for Codex and Antigravity', async context => {
  const cockpitRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-db-sync-'));
  context.after(() => fs.rmSync(cockpitRoot, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cockpitRoot, 'codex_accounts'));
  fs.mkdirSync(path.join(cockpitRoot, 'accounts'));

  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts.json'), JSON.stringify({ accounts: [
    { id: 'codex-1', email: 'codex1@example.com', plan_type: 'plus', subscription_active_until: '2026-11-22T00:00:00Z' },
    { id: 'codex-dead', email: 'codexdead@example.com', plan_type: 'team' },
  ] }));
  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts', 'codex-1.json'), JSON.stringify({
    id: 'codex-1', email: 'codex1@example.com', plan_type: 'plus', usage_updated_at: 1793763361,
    quota: { hourly_percentage: 100, weekly_percentage: 69 },
  }));
  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts', 'codex-dead.json'), JSON.stringify({
    id: 'codex-dead', email: 'codexdead@example.com', plan_type: 'team', usage_updated_at: 1793763400,
    quota_error: { code: 'account_deactivated', message: 'Account deactivated' },
  }));

  fs.writeFileSync(path.join(cockpitRoot, 'accounts.json'), JSON.stringify({ accounts: [
    { id: 'agy-1', email: 'agy1@example.com' },
  ] }));
  fs.writeFileSync(path.join(cockpitRoot, 'accounts', 'agy-1.json'), JSON.stringify({
    id: 'agy-1', email: 'agy1@example.com', usage_updated_at: 1793763182,
    quota: { subscription_tier: 'g1-pro-tier', is_forbidden: false, models: [{ name: 'gemini-3.8-flash', percentage: 99 }] },
  }));

  const database = await createFixture(context, []);
  const { readCockpitAccounts } = require('../.test-build/main/cockpit-client.js');
  const { createCockpitInventorySyncService } = require('../.test-build/main/account-sync.js');
  const syncCockpit = createCockpitInventorySyncService(database, () => readCockpitAccounts(cockpitRoot), cockpitRoot);
  await syncCockpit();

  const chatgptAccounts = database.getChatGPTAccounts();
  const codexAlive = chatgptAccounts.find(a => a.current_email === 'codex1@example.com');
  assert.equal(codexAlive.check_status, 'ALIVE');
  assert.equal(codexAlive.check_health, 'VERIFIED');
  assert.equal(codexAlive.plan, 'Plus');
  assert.equal(codexAlive.last_checked_at, new Date(1793763361 * 1000).toISOString());
  assert.match(codexAlive.check_reason, /Cockpit/);

  const codexDead = chatgptAccounts.find(a => a.current_email === 'codexdead@example.com');
  assert.equal(codexDead.check_status, 'DIE');
  assert.equal(codexDead.check_health, 'BLOCKED');
  assert.equal(codexDead.plan, 'Team');
  assert.match(codexDead.check_reason, /Cockpit/);

  const agyAccounts = database.getAntigravityAccounts();
  assert.equal(agyAccounts.length, 1);
  assert.equal(agyAccounts[0].check_status, 'ALIVE');
  assert.equal(agyAccounts[0].check_health, 'VERIFIED');
  assert.equal(agyAccounts[0].quota_plan, 'PRO');
  assert.equal(agyAccounts[0].last_checked_at, new Date(1793763182 * 1000).toISOString());
  assert.match(agyAccounts[0].check_reason, /Cockpit/);
});
