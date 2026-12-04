const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

async function createOmniFixture(context, testStatus = 'error', api) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-omni-test-'));
  const accountFile = path.join(directory, 'accounts.sqlite');
  const omniFile = path.join(directory, 'omni.sqlite');
  context.after(() => { for (const file of [accountFile, omniFile]) if (fs.existsSync(file)) fs.unlinkSync(file); fs.rmdirSync(directory); });
  const SQL = await require('sql.js')();
  const omni = new SQL.Database();
  omni.run('CREATE TABLE provider_connections (id TEXT, provider TEXT, email TEXT, name TEXT, display_name TEXT, test_status TEXT, provider_specific_data TEXT)');
  omni.run('INSERT INTO provider_connections VALUES (?, ?, ?, ?, ?, ?, ?)', ['connection-1', 'codex', 'test@example.com', 'test@example.com', 'Test', testStatus, '{}']);
  omni.run('INSERT INTO provider_connections VALUES (?, ?, ?, ?, ?, ?, ?)', ['connection-2', 'antigravity', 'test@example.com', 'test@example.com', 'Test', testStatus, '{}']);
  fs.writeFileSync(omniFile, omni.export());
  omni.close();
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(accountFile, undefined, credentialStorage);
  await database.init();
  database.createQuotaAccount({ provider: 'opencode', name: 'unrelated' });
  const local = new SQL.Database(fs.readFileSync(accountFile));
  local.run("INSERT INTO chatgpt_accounts (id, original_email, current_email, password, trial_end_date, status, check_status, source, created_at, updated_at) VALUES (10,'test@example.com','test@example.com','','2099-01-01','ACTIVE','ALIVE','OMNIROUTE','2020-01-01','2020-01-01')");
  local.run("INSERT INTO antigravity_accounts (id,google_email,verification_status,quota_plan,check_status,source,created_at,updated_at) VALUES(10,'test@example.com','VERIFIED','PRO','ALIVE','OMNIROUTE','2020-01-01','2020-01-01')");
  fs.writeFileSync(accountFile, local.export());
  local.close();
  const restarted = new AppDatabase(accountFile, api, credentialStorage);
  await restarted.init();
  return { database: restarted, omniFile };
}

test('an inconclusive OmniRoute snapshot must not report an old ALIVE value as a fresh check', async (context) => {
  const { database, omniFile } = await createOmniFixture(context);
  const chat = await database.checkChatGPTViaOmni(10, undefined, omniFile);
  const antigravity = await database.checkAntigravityViaOmni(10, undefined, omniFile);
  assert.equal(chat.status, 'UNKNOWN');
  assert.equal(antigravity.status, 'UNKNOWN');
});

const connections = () => ['codex', 'antigravity'].map((provider, index) => ({ id: `connection-${index + 1}`, provider, email: 'test@example.com', name: null, display_name: null, test_status: 'active', provider_specific_data: null, active: true }));
const verified = () => ({ httpStatus: 200, fetchedAt: new Date().toISOString(), body: { plan: 'pro', quotas: { session: { used: 5, total: 100, windowSeconds: 18000 }, weekly: { used: 25, total: 100, windowSeconds: 604800 } } } });

test('confirmed DEAD emits account alerts for Codex and Antigravity while auth expiry does not', async context => {
  const scenario = { blocked: false };
  const api = {
    getConnections: async () => connections(),
    getUsage: async () => ({ httpStatus: scenario.blocked ? 403 : 401, fetchedAt: new Date().toISOString(), body: { error: { code: scenario.blocked ? 'account_deactivated' : 'invalid_grant', message: scenario.blocked ? 'Account deactivated' : 'Token expired' } } }),
  };
  const { database } = await createOmniFixture(context, 'active', api);
  const alerts = [];
  database.setDeadAccountListener((account, notify) => alerts.push({ ...account, notify }));
  await database.checkChatGPTViaOmni(10);
  await database.checkAntigravityViaOmni(10);
  assert.equal(alerts.length, 0);
  scenario.blocked = true;
  await database.checkChatGPTViaOmni(10);
  await database.checkAntigravityViaOmni(10);
  assert.deepEqual(alerts.map(account => account.provider), ['ChatGPT', 'Antigravity']);
  assert.ok(alerts.every(account => account.email === 'test@example.com'));
  assert.ok(alerts.every(account => account.notify === false), 'manual checks must not send Windows alerts');
  await database.checkAllViaOmni('all', undefined, true);
  assert.deepEqual(alerts.slice(2).map(account => account.notify), [true, true]);
});

test('single and bulk checks use live OmniRoute evidence and replace inconclusive old status', async (context) => {
  const scenario = { expired: false };
  const api = { getConnections: async () => connections(), getUsage: async () => scenario.expired ? { ...verified(), body: { message: 'Token expired. Please re-authenticate.' } } : verified() };
  const { database } = await createOmniFixture(context, 'active', api);
  const alive = await database.checkChatGPTViaOmni(10);
  assert.equal(alive.status, 'ALIVE');
  scenario.expired = true;
  const bulk = await database.checkAllViaOmni();
  assert.equal(bulk.unknownCount, 2);
  assert.equal(database.getChatGPTAccounts()[0].check_status, 'UNKNOWN');
  assert.equal(database.getChatGPTAccounts()[0].check_health, 'AUTH_REQUIRED');
  assert.equal(database.getAntigravityAccountById(10).check_status, 'UNKNOWN');
  assert.equal(database.getAntigravityAccountById(10).quota_plan, 'PRO');
});

test('Codex quota sync is idempotent, binds connection ID and never copies OAuth credentials', async (context) => {
  const api = { getConnections: async () => connections(), getUsage: async () => verified() };
  const { database } = await createOmniFixture(context, 'active', api);
  assert.equal((await database.syncCodexQuotaAccounts()).count, 1);
  await database.syncCodexQuotaAccounts();
  const records = database.getQuotaAccounts('codex');
  assert.equal(records.length, 1);
  assert.equal(records[0].omniConnectionId, 'connection-1');
  assert.equal(records[0].cookie, null);
  assert.equal(records[0].apiKey, null);
  const quota = await database.checkCodexQuotaAccount(records[0]);
  assert.equal(quota.fiveHour.used, 5);
  assert.equal(quota.weekly.used, 25);
});

test('disabled or duplicate connections are inconclusive and never trigger upstream calls', async (context) => {
  const scenario = { rows: connections().map((connection) => ({ ...connection, active: false })) };
  const api = { getConnections: async () => scenario.rows, getUsage: async () => { throw new Error('Must not probe'); } };
  const { database } = await createOmniFixture(context, 'active', api);
  assert.equal((await database.checkChatGPTViaOmni(10)).health, 'DISABLED');
  scenario.rows = [...connections(), { ...connections()[0], id: 'other-workspace' }];
  assert.equal((await database.checkChatGPTViaOmni(10)).health, 'AMBIGUOUS');
});

test('single and bulk checks prioritize Cockpit data when cockpitRoot is provided', async (context) => {
  const cockpitRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-check-'));
  context.after(() => fs.rmSync(cockpitRoot, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cockpitRoot, 'codex_accounts'));
  fs.mkdirSync(path.join(cockpitRoot, 'accounts'));
  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts.json'), JSON.stringify({ accounts: [
    { id: 'c1', email: 'test@example.com', plan_type: 'plus' },
  ] }));
  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts', 'c1.json'), JSON.stringify({
    id: 'c1', email: 'test@example.com', plan_type: 'plus', usage_updated_at: 1793763500,
    quota: { hourly_percentage: 85, weekly_percentage: 70 },
  }));
  fs.writeFileSync(path.join(cockpitRoot, 'accounts.json'), JSON.stringify({ accounts: [
    { id: 'a1', email: 'test@example.com' },
  ] }));
  fs.writeFileSync(path.join(cockpitRoot, 'accounts', 'a1.json'), JSON.stringify({
    id: 'a1', email: 'test@example.com', usage_updated_at: 1793763600,
    quota: { subscription_tier: 'enterprise-tier', is_forbidden: false, models: [{ name: 'gemini-3.8-flash', percentage: 95 }] },
  }));

  const api = { getConnections: async () => { throw new Error('Must not call OmniRoute when Cockpit matches'); }, getUsage: async () => { throw new Error('Must not call OmniRoute'); } };
  const { database } = await createOmniFixture(context, 'active', api);
  const chatResult = await database.checkChatGPTViaOmni(10, undefined, undefined, cockpitRoot);
  assert.equal(chatResult.status, 'ALIVE');
  assert.equal(chatResult.plan, 'Plus');
  assert.equal(database.getChatGPTAccounts()[0].plan, 'Plus');
  assert.equal(database.getChatGPTAccounts()[0].last_checked_at, new Date(1793763500 * 1000).toISOString());

  const agyResult = await database.checkAntigravityViaOmni(10, undefined, undefined, cockpitRoot);
  assert.equal(agyResult.status, 'ALIVE');
  assert.equal(agyResult.quota_plan, 'ENTERPRISE');
  assert.equal(database.getAntigravityAccountById(10).quota_plan, 'ENTERPRISE');
  assert.equal(database.getAntigravityAccountById(10).last_checked_at, new Date(1793763600 * 1000).toISOString());

  const bulk = await database.checkAllViaOmni('all', undefined, false, cockpitRoot);
  assert.equal(bulk.success, true);
  assert.equal(bulk.chatgptChecked, 1);
  assert.equal(bulk.antigravityChecked, 1);
  assert.equal(bulk.unknownCount, 0);
});

test('syncCodexQuotaAccounts and checkCodexQuotaAccount read quota, resetAt and plan from Cockpit without calling OmniRoute', async (context) => {
  const { createCipheriv, randomBytes } = require('node:crypto');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-codex-cockpit-quota-'));
  const cockpitRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-codex-cockpit-root-'));
  context.after(() => {
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(cockpitRoot, { recursive: true, force: true });
  });

  const aesKey = randomBytes(32);
  fs.mkdirSync(path.join(cockpitRoot, 'codex_accounts'));
  fs.writeFileSync(path.join(cockpitRoot, 'secure-account-storage.key'), aesKey.toString('base64'), 'utf8');
  fs.writeFileSync(path.join(cockpitRoot, 'accounts.json'), JSON.stringify({ accounts: [] }));
  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts.json'), JSON.stringify({
    accounts: [
      { id: 'c1', email: 'c1@example.com', plan_type: 'plus' },
      { id: 'c2', email: 'c2@example.com', plan_type: 'pro' },
      { id: 'c3', email: 'c3@example.com', plan_type: 'plus' },
    ],
  }));

  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts', 'c1.json'), JSON.stringify({
    id: 'c1',
    email: 'c1@example.com',
    plan_type: 'plus',
    usage_updated_at: 1794976500,
    quota: {
      hourly_percentage: 63,
      hourly_reset_time: 1794983247,
      weekly_percentage: 79,
      weekly_reset_time: 1795505340000,
    },
  }));

  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', aesKey, nonce);
  const plaintext = Buffer.from(JSON.stringify({
    id: 'c2',
    email: 'c2@example.com',
    plan_type: 'pro',
    usage_updated_at: 1794976600,
    quota: {
      hourly_percentage: 0,
      hourly_reset_time: '2026-11-20T00:00:00Z',
      weekly_percentage: 50,
      weekly_reset_time: 1795505340,
    },
  }), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts', 'c2.json'), JSON.stringify({
    version: 1,
    kind: 'codex',
    algorithm: 'AES-256-GCM',
    nonce: nonce.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  }));

  fs.writeFileSync(path.join(cockpitRoot, 'codex_accounts', 'c3.json'), JSON.stringify({
    id: 'c3',
    email: 'c3@example.com',
    plan_type: 'plus',
    usage_updated_at: 1794976600,
    quota: { hourly_percentage: 90, weekly_percentage: 90 },
  }));

  const omniApi = {
    getConnections: async () => { throw new Error('Must not call OmniRoute getConnections when Cockpit is readable'); },
    getUsage: async () => { throw new Error('Must not call OmniRoute getUsage when Cockpit is readable'); },
  };
  const { AppDatabase } = require('../.test-build/main/database.js');
  const database = new AppDatabase(
    path.join(directory, 'accounts.sqlite'),
    omniApi,
    require('./credential-storage-fixture.cjs'),
  );
  await database.init();

  database.syncCockpitInventory([
    { provider: 'codex', id: 'c1', email: 'c1@example.com', plan: 'plus' },
    { provider: 'codex', id: 'c3', email: 'c3@example.com', plan: 'plus' },
  ]);
  const archivedTarget = database.getChatGPTAccounts().find(acc => acc.current_email === 'c3@example.com');
  database.archiveChatGPTAccount(archivedTarget.id);

  const syncResult = await database.syncCodexQuotaAccounts(cockpitRoot);
  assert.equal(syncResult.success, true, syncResult.error);
  assert.equal(syncResult.count, 2);

  const codexRows = database.getQuotaAccounts('codex');
  assert.equal(codexRows.length, 2, 'must include c1 (COCKPIT) and c2 (Cockpit index) while excluding archived c3');

  const c1Row = codexRows.find(row => row.name === 'c1@example.com');
  assert.ok(c1Row);
  assert.equal(c1Row.omniConnectionId, null);
  assert.equal(c1Row.lastStatus, 'OK');
  assert.match(c1Row.note ?? '', /Plus · Cockpit/);
  const c1Data = JSON.parse(c1Row.quotaData);
  assert.equal(c1Data.fiveHour.used, 37);
  assert.equal(c1Data.fiveHour.cap, 100);
  assert.equal(c1Data.fiveHour.unit, 'percent');
  assert.equal(c1Data.fiveHour.resetAt, 1794983247000);
  assert.equal(c1Data.weekly.used, 21);
  assert.equal(c1Data.weekly.resetAt, 1795505340000);

  const c2Row = codexRows.find(row => row.name === 'c2@example.com');
  assert.ok(c2Row);
  assert.equal(c2Row.lastStatus, 'EXHAUSTED');
  assert.match(c2Row.note ?? '', /Pro · Cockpit/);
  const c2Data = JSON.parse(c2Row.quotaData);
  assert.equal(c2Data.fiveHour.used, 100);
  assert.equal(c2Data.fiveHour.exceeded, true);
  assert.equal(c2Data.fiveHour.resetAt, Date.parse('2026-11-20T00:00:00Z'));
  assert.equal(c2Data.weekly.used, 50);
  assert.equal(c2Data.weekly.resetAt, 1795505340000);

  const checkedC1 = await database.checkCodexQuotaAccount(c1Row, cockpitRoot);
  assert.equal(checkedC1.status, 'OK');
  assert.equal(checkedC1.fiveHour.used, 37);
  assert.equal(checkedC1.fiveHour.resetAt, 1794983247000);
  assert.equal(checkedC1.weekly.used, 21);

  const checkedC2 = await database.checkCodexQuotaAccount(c2Row, cockpitRoot);
  assert.equal(checkedC2.status, 'EXHAUSTED');
  assert.equal(checkedC2.fiveHour.used, 100);
  assert.equal(checkedC2.fiveHour.exceeded, true);
});
