const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function createDatabase(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-quota-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(path.join(directory, 'account.sqlite'), undefined, credentialStorage);
  await database.init();
  return database;
}

test('quota store preserves count, filter, paging and credential mapping', async (context) => {
  const { createQuotaStore } = require('../.test-build/main/database/quota-store.js');
  assert.equal(typeof createQuotaStore, 'function');

  const database = await createDatabase(context);
  assert.equal(database.getQuotaAccountCount(), 0);
  assert.deepEqual(database.getQuotaAccounts(), []);
  assert.equal(database.getQuotaAccountById(999), null);

  const codexA = database.createQuotaAccount({
    provider: 'codex',
    name: '  Alpha@Example.com ',
    apiKey: ' api-key ',
    cookie: ' cookie ',
    endpoint: ' https://example.test ',
    note: ' note ',
    workspaceId: ' workspace ',
  });
  const codexB = database.createQuotaAccount({ provider: 'codex', name: 'beta@example.com' });
  const opencode = database.createQuotaAccount({ provider: 'opencode', name: 'opencode@example.com' });

  assert.equal(database.getQuotaAccountCount(), 3);
  assert.deepEqual(database.getQuotaAccounts().map((item) => item.id), [opencode, codexB, codexA]);
  assert.deepEqual(database.getQuotaAccounts('codex').map((item) => item.id), [codexB, codexA]);
  assert.deepEqual(database.getQuotaAccounts('codex', { limit: 1, offset: 1 }).map((item) => item.id), [codexA]);
  assert.deepEqual(
    database.getQuotaAccounts('codex', { limit: 50, recentEmails: [' BETA@example.com ', 'beta@example.com', 'alpha@example.com'] }).map((item) => item.name),
    ['beta@example.com', 'Alpha@Example.com']
  );

  const stored = database.getQuotaAccountById(codexA);
  assert.equal(stored.name, 'Alpha@Example.com');
  assert.equal(stored.apiKey, 'api-key');
  assert.equal(stored.cookie, 'cookie');
  assert.equal(stored.endpoint, 'https://example.test');
  assert.equal(stored.workspaceId, 'workspace');
  assert.equal(stored.note, 'note');
  assert.equal(typeof stored.createdAt, 'number');

  assert.equal(database.deleteQuotaAccount(codexB), true);
  assert.equal(database.getQuotaAccountCount(), 2);
  assert.equal(database.deleteQuotaAccount(999), true);
});

test('quota store preserves update resets, result listener and persistence', async (context) => {
  const { createQuotaStore } = require('../.test-build/main/database/quota-store.js');
  assert.equal(typeof createQuotaStore, 'function');

  const database = await createDatabase(context);
  const id = database.createQuotaAccount({
    provider: 'codex',
    name: 'quota@example.com',
    apiKey: 'old-key',
    endpoint: 'https://old.test',
  });
  const other = database.createQuotaAccount({ provider: 'codex', name: 'other@example.com' });

  assert.equal(database.updateQuotaAccount(id, {
    name: '  Updated@Example.com ',
    apiKey: ' new-key ',
    cookie: ' new-cookie ',
    endpoint: ' https://new.test ',
    workspaceId: ' new-workspace ',
    note: ' new-note ',
  }), true);
  let updated = database.getQuotaAccountById(id);
  assert.equal(updated.name, 'Updated@Example.com');
  assert.equal(updated.apiKey, 'new-key');
  assert.equal(updated.cookie, 'new-cookie');
  assert.equal(updated.endpoint, 'https://new.test');
  assert.equal(updated.workspaceId, 'new-workspace');
  assert.equal(updated.note, 'new-note');

  assert.equal(database.updateQuotaResult(id, 'OK', '{"remaining":10}'), true);
  updated = database.getQuotaAccountById(id);
  assert.equal(updated.lastStatus, 'OK');
  assert.equal(updated.quotaData, '{"remaining":10}');

  assert.equal(database.updateQuotaAccount(id, { endpoint: 'https://changed.test' }), true);
  updated = database.getQuotaAccountById(id);
  assert.equal(updated.lastStatus, 'UNKNOWN');
  assert.equal(updated.quotaData, null);

  assert.equal(database.updateQuotaAccount(id, { provider: 'opencode' }), true);
  updated = database.getQuotaAccountById(id);
  assert.equal(updated.provider, 'opencode');
  assert.equal(updated.omniConnectionId, null);
  assert.equal(database.updateQuotaAccount(999, { name: 'missing' }), false);
  assert.equal(database.updateQuotaAccount(id, { unknown: 'ignored' }), true);

  const notifications = [];
  database.setQuotaResultListener((accountId, snapshot, notify) => notifications.push({ accountId, snapshot, notify }));
  assert.equal(database.updateQuotaResult(id, 'EXHAUSTED', '{"remaining":0}', true), true);
  assert.deepEqual(notifications, [{ accountId: id, snapshot: '{"remaining":0}', notify: true }]);
  assert.equal(database.updateQuotaResult(999, 'ERROR', '{}', true), false);

  database.setQuotaResultListener(() => { throw new Error('listener failure'); });
  assert.equal(database.updateQuotaResult(other, 'ERROR', '{}'), true);
  database.setQuotaResultListener(null);
  assert.equal(database.getQuotaAccountById(other).lastStatus, 'ERROR');
});
