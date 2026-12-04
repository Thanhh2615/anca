const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('workspace migration preserves old accounts and persists OpenCode workspace after restart', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-opencode-test-'));
  const file = path.join(directory, 'test.sqlite');
  context.after(() => { fs.rmSync(directory, { recursive: true, force: true }); });
  const SQL = await require('sql.js')();
  const old = new SQL.Database();
  old.run(`CREATE TABLE quota_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT, name TEXT, api_key TEXT, cookie TEXT, endpoint TEXT, note TEXT, last_checked_at INTEGER, last_status TEXT, quota_data TEXT, created_at INTEGER, updated_at INTEGER);
    INSERT INTO quota_accounts (id, provider, name, cookie, created_at, updated_at) VALUES (1, 'commandcode', 'Existing', 'existing-cookie', 0, 0);`);
  fs.writeFileSync(file, old.export());
  old.close();
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(file, undefined, credentialStorage);
  await database.init();
  assert.equal(database.getQuotaAccountById(1).cookie, 'existing-cookie');
  const id = database.createQuotaAccount({ provider: 'opencode', name: 'Open', workspaceId: 'wrk_test' });
  assert.equal(database.getQuotaAccountById(id).workspaceId, 'wrk_test');
  database.updateQuotaAccount(id, { workspaceId: 'org_test', cookie: '__Host-console_session=open' });
  const restarted = new AppDatabase(file, undefined, credentialStorage);
  await restarted.init();
  assert.equal(restarted.getQuotaAccounts('opencode')[0].workspaceId, 'org_test');
  assert.equal(restarted.getQuotaAccountById(1).cookie, 'existing-cookie');
});

test('updateQuotaAccount clears fields with null and resets stale quota cache on credential changes', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-quota-update-test-'));
  const file = path.join(directory, 'test.sqlite');
  context.after(() => { fs.rmSync(directory, { recursive: true, force: true }); });
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(file, undefined, credentialStorage);
  await database.init();

  const id = database.createQuotaAccount({
    provider: 'codex',
    name: 'Test Codex',
    apiKey: 'sk-initial',
    cookie: 'ck-initial',
    endpoint: 'https://initial.example.com',
    note: 'initial-note',
  });

  database.updateQuotaResult(id, 'EXHAUSTED', JSON.stringify({ status: 'EXHAUSTED' }));
  let acc = database.getQuotaAccountById(id);
  assert.equal(acc.lastStatus, 'EXHAUSTED');
  assert.ok(acc.quotaData);

  // Updating only name does not reset quota status
  database.updateQuotaAccount(id, { name: 'Renamed Account', note: 'new-note' });
  acc = database.getQuotaAccountById(id);
  assert.equal(acc.name, 'Renamed Account');
  assert.equal(acc.note, 'new-note');
  assert.equal(acc.lastStatus, 'EXHAUSTED');

  // Updating credentials resets status and clears apiKey when set to null
  database.updateQuotaAccount(id, { apiKey: null, cookie: 'ck-updated' });
  acc = database.getQuotaAccountById(id);
  assert.equal(acc.apiKey, null);
  assert.equal(acc.cookie, 'ck-updated');
  assert.equal(acc.lastStatus, 'UNKNOWN');
  assert.equal(acc.quotaData, null);

  // Clearing cookie with null
  database.updateQuotaAccount(id, { cookie: null });
  acc = database.getQuotaAccountById(id);
  assert.equal(acc.cookie, null);

  database.updateQuotaResult(id, 'OK', '{"remaining":10}');
  database.updateQuotaAccount(id, { workspaceId: 'org-new' });
  acc = database.getQuotaAccountById(id);
  assert.equal(acc.lastStatus, 'UNKNOWN');
  assert.equal(acc.quotaData, null);
});
