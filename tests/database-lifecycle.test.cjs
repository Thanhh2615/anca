const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function createDatabase(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-lifecycle-test-'));
  const filePath = path.join(directory, 'account.sqlite');
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(filePath, undefined, credentialStorage);
  await database.init();
  return database;
}

test('bulk Antigravity creation reports only distinct accounts inserted in the batch', async (context) => {
  const database = await createDatabase(context);
  const duplicate = { google_email: 'duplicate@example.com', verification_status: 'VERIFIED', quota_plan: 'FREE' };

  const result = database.createAntigravityAccountsBulk([duplicate, duplicate]);

  assert.deepEqual(result, { count: 1, ids: [1] });
  assert.equal(database.getAntigravityAccounts().length, 1);
});

test('confirming an already linked card does not increment its usage again', async (context) => {
  const database = await createDatabase(context);
  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'chat@example.com', trial_end_date: '2099-01-01' },
  ]);
  const cardId = database.createCard({ alias: 'Primary', bin_6: '411111', card_last4: '1234' });
  const input = { accountId: ids[0], cardId };

  assert.equal(database.confirmLinkCard(input), true);
  assert.equal(database.confirmLinkCard(input), true);

  assert.equal(database.getCards()[0].usage_count, 1);
  assert.equal(database.getCards()[0].active_linked_accounts_count, 1);
});

test('card confirmation rejects deleted accounts and inactive cards without changing usage', async (context) => {
  const database = await createDatabase(context);
  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'deleted@example.com', trial_end_date: '2099-01-01' },
    { original_email: 'active@example.com', trial_end_date: '2099-01-01' },
  ]);
  const blockedCardId = database.createCard({ alias: 'Blocked', bin_6: '411111', card_last4: '4321' });
  const activeCardId = database.createCard({ alias: 'Active', bin_6: '555555', card_last4: '1234' });
  database.updateCard(blockedCardId, { status: 'BLOCKED' });
  database.deleteChatGPTAccount(ids[0]);

  assert.equal(database.confirmLinkCard({ accountId: ids[0], cardId: activeCardId }), false);
  assert.equal(database.confirmLinkCard({ accountId: ids[1], cardId: blockedCardId }), false);
  assert.deepEqual(database.getCards().map((card) => card.usage_count).sort(), [0, 0]);
});

test('card recommendation uses strict link-count then usage-count priority and skips expired cards', async (context) => {
  const database = await createDatabase(context);
  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'linked@example.com', trial_end_date: '2099-01-01' },
  ]);
  const leastUsed = database.createCard({ alias: 'Least used', bin_6: '411111', card_last4: '1111' });
  const fewerLinks = database.createCard({ alias: 'Fewer links', bin_6: '555555', card_last4: '2222' });
  const expiredCard = database.createCard({ alias: 'Expired', bin_6: '378282', card_last4: '0005', expiry_month_year: '01/20' });
  database.db.run('UPDATE chatgpt_accounts SET linked_card_id = ? WHERE id = ?', [fewerLinks, ids[0]]);
  database.db.run('UPDATE bank_cards SET usage_count = 1000 WHERE id = ?', [leastUsed]);

  assert.equal(database.recommendCard().card.alias, 'Least used');
  assert.equal(database.confirmLinkCard({ accountId: ids[0], cardId: expiredCard }), false);
});

test('archived and deleted accounts are excluded from dashboard and expiry summaries', async (context) => {
  const database = await createDatabase(context);
  const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'archived@example.com', trial_end_date: soon },
    { original_email: 'deleted@example.com', trial_end_date: soon },
  ]);
  const antigravityId = database.createAntigravityAccount({
    google_email: 'archived-agi@example.com',
    trial_end_date: soon,
  });
  database.archiveChatGPTAccount(ids[0]);
  database.deleteChatGPTAccount(ids[1]);
  database.archiveAntigravityAccount(antigravityId);

  const summary = database.getDashboardSummary();

  assert.equal(summary.chatgptTotal, 0);
  assert.equal(summary.chatgptActive, 0);
  assert.equal(summary.antigravityTotal, 0);
  assert.deepEqual(database.getExpiringTrialAccounts(), []);
});

test('backup round-trip preserves archived flags, ChatGPT settings and quota accounts', async (context) => {
  const source = await createDatabase(context);
  const { ids } = source.createChatGPTAccountsBulk([
    { original_email: 'archived@example.com', trial_end_date: '2099-01-01' },
    { original_email: 'deleted@example.com', trial_end_date: '2099-01-01' },
  ]);
  source.updateChatGPTAccount(ids[0], { no_phone_update: 1 });
  source.archiveChatGPTAccount(ids[0]);
  source.deleteChatGPTAccount(ids[1]);
  const quotaId = source.createQuotaAccount({
    provider: 'opencode',
    name: 'Work account',
    cookie: 'session-cookie',
    workspaceId: 'workspace-123',
  });
  source.updateQuotaResult(quotaId, 'OK', '{"remaining":42}');

  const backup = source.exportAllData();
  const destination = await createDatabase(context);
  const result = destination.importAllData(backup);

  assert.equal(backup.version, 2);
  assert.ok(result.count >= 2);
  assert.equal(destination.getChatGPTAccounts({ archived: true })[0].no_phone_update, 1);
  assert.equal(destination.getChatGPTAccounts({ archived: true })[0].is_archived, 1);
  const restoredDeletedAccount = destination.exportAllData().chatgpt_accounts.find((account) => account.id === ids[1]);
  assert.ok(restoredDeletedAccount.deleted_at);
  assert.deepEqual(destination.getQuotaAccountById(quotaId), source.getQuotaAccountById(quotaId));
});

test('incomplete backups are rejected before existing records can be deleted', async (context) => {
  const database = await createDatabase(context);
  database.createAntigravityAccount({ google_email: 'preserve@example.com' });

  assert.throws(() => database.importAllData({ bank_cards: [], chatgpt_accounts: [] }), /backup/i);
  assert.equal(database.getAntigravityAccounts()[0].google_email, 'preserve@example.com');
});

test('version 1 backups preserve quota accounts that the old format could not export', async (context) => {
  const source = await createDatabase(context);
  const legacyBackup = { ...source.exportAllData(), version: 1 };
  delete legacyBackup.quota_accounts;
  const destination = await createDatabase(context);
  const quotaId = destination.createQuotaAccount({ provider: 'opencode', name: 'Keep quota account', cookie: 'keep-cookie' });

  destination.importAllData(legacyBackup);

  assert.equal(destination.getQuotaAccountById(quotaId).cookie, 'keep-cookie');
});

test('restoring a legacy plaintext backup encrypts credentials before persisting them', async (context) => {
  const source = await createDatabase(context);
  source.createChatGPTAccountsBulk([
    { original_email: 'legacy-backup@example.com', trial_end_date: '2099-01-01' },
  ]);
  source.createAntigravityAccount({ google_email: 'legacy-backup-agi@example.com' });
  const quotaId = source.createQuotaAccount({ provider: 'opencode', name: 'Legacy backup quota' });
  const backup = source.exportAllData();
  backup.version = 1;
  backup.chatgpt_accounts[0].password = 'legacy-backup-password';
  backup.chatgpt_accounts[0].two_factor_secret = 'legacy-backup-seed';
  backup.antigravity_accounts[0].password = 'legacy-antigravity-password';
  backup.quota_accounts[0].api_key = 'legacy-backup-api-key';
  backup.quota_accounts[0].cookie = 'legacy-backup-cookie';
  const destination = await createDatabase(context);

  destination.importAllData(backup);

  assert.equal(destination.getChatGPTAccounts()[0].password, 'legacy-backup-password');
  assert.equal(destination.getChatGPTAccounts()[0].two_factor_secret, 'legacy-backup-seed');
  assert.equal(destination.getAntigravityAccounts()[0].password, 'legacy-antigravity-password');
  assert.equal(destination.getQuotaAccountById(quotaId).apiKey, 'legacy-backup-api-key');
  assert.equal(destination.getQuotaAccountById(quotaId).cookie, 'legacy-backup-cookie');
  const persistedBytes = fs.readFileSync(destination.dbPath);
  for (const secret of [
    'legacy-backup-password', 'legacy-backup-seed', 'legacy-antigravity-password',
    'legacy-backup-api-key', 'legacy-backup-cookie',
  ]) {
    assert.equal(persistedBytes.includes(Buffer.from(secret)), false);
  }
});

test('a backup encrypted for another user is rejected before replacing local data', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-foreign-backup-test-'));
  const filePath = path.join(directory, 'account.sqlite');
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const prefix = 'foreign-user:v1:';
  const localPrefix = 'local-user:v1:';
  const credentialStorage = {
    isEncrypted: (value) => value.startsWith(prefix) || value.startsWith(localPrefix),
    encrypt: (value) => value === null || value === '' || value.startsWith(prefix) || value.startsWith(localPrefix)
      ? value
      : `${localPrefix}${Buffer.from(value, 'utf8').toString('base64')}`,
    decrypt: (value) => {
      if (value === null || value === '' || value.startsWith(prefix)) {
        if (value?.startsWith(prefix)) throw new Error('Credential belongs to another operating-system user.');
        return value;
      }
      return Buffer.from(value.slice(localPrefix.length), 'base64').toString('utf8');
    },
  };
  const { AppDatabase } = require('../.test-build/main/database.js');
  const database = new AppDatabase(filePath, undefined, credentialStorage);
  await database.init();
  database.createChatGPTAccountsBulk([
    { original_email: 'keep-local@example.com', password: 'local-secret', trial_end_date: '2099-01-01' },
  ]);
  const backup = database.exportAllData();
  backup.chatgpt_accounts[0].password = `${prefix}encrypted-payload`;

  assert.throws(() => database.importAllData(backup), /cannot be decrypted/i);
  assert.equal(database.getChatGPTAccounts()[0].password, 'local-secret');
  assert.equal(fs.existsSync(`${filePath}.bak`), false);
});

test('credentials stay encrypted in SQLite and backup files while account APIs return usable values', async (context) => {
  const database = await createDatabase(context);
  const { ids } = database.createChatGPTAccountsBulk([
    {
      original_email: 'private@example.com',
      password: 'chat-password-unique',
      two_factor_secret: 'CHATSEEDSECRET',
      trial_end_date: '2099-01-01',
    },
  ]);
  const quotaId = database.createQuotaAccount({
    provider: 'opencode',
    name: 'Private quota',
    cookie: 'browser-cookie-unique',
    apiKey: 'quota-api-key-unique',
  });

  assert.equal(database.getChatGPTAccounts()[0].password, 'chat-password-unique');
  assert.equal(database.getChatGPTAccounts()[0].two_factor_secret, 'CHATSEEDSECRET');
  assert.equal(database.getQuotaAccountById(quotaId).cookie, 'browser-cookie-unique');
  const diskBytes = fs.readFileSync(database.dbPath ?? '');
  const exported = JSON.stringify(database.exportAllData());
  for (const secret of ['chat-password-unique', 'CHATSEEDSECRET', 'browser-cookie-unique', 'quota-api-key-unique']) {
    assert.equal(diskBytes.includes(Buffer.from(secret)), false);
    assert.equal(exported.includes(secret), false);
  }
});

test('editing credential fields can clear them and preserves intentional password whitespace', async (context) => {
  const database = await createDatabase(context);
  const { ids: chatgptIds } = database.createChatGPTAccountsBulk([
    {
      original_email: 'editable@example.com',
      password: 'old-password',
      two_factor_secret: 'old-seed',
      trial_end_date: '2099-01-01',
    },
  ]);
  const antigravityId = database.createAntigravityAccount({
    google_email: 'editable-agi@example.com',
    password: 'old-antigravity-password',
  });
  const cardId = database.createCard({
    alias: 'Editable card',
    bin_6: '411111',
    card_last4: '4321',
    expiry_month_year: '11/29',
    notes: 'old note',
  });

  database.updateChatGPTAccount(chatgptIds[0], { password: null, two_factor_secret: null, notes: null });
  database.updateAntigravityAccount(antigravityId, { password: '  keep spaces  ' });
  database.updateCard(cardId, { expiry_month_year: null, notes: null });

  assert.equal(database.getChatGPTAccounts()[0].password, null);
  assert.equal(database.getChatGPTAccounts()[0].two_factor_secret, null);
  assert.equal(database.getAntigravityAccountById(antigravityId).password, '  keep spaces  ');
  assert.equal(database.getCards().find((card) => card.id === cardId).expiry_month_year, null);
  assert.equal(database.getCards().find((card) => card.id === cardId).notes, null);
  database.updateAntigravityAccount(antigravityId, { password: null });
  assert.equal(database.getAntigravityAccountById(antigravityId).password, null);
});

test('startup encrypts legacy plaintext credentials without changing their values', async (context) => {
  const source = await createDatabase(context);
  const { ids } = source.createChatGPTAccountsBulk([
    { original_email: 'legacy@example.com', password: 'legacy-password', two_factor_secret: 'legacy-seed', trial_end_date: '2099-01-01' },
  ]);
  const quotaId = source.createQuotaAccount({ provider: 'opencode', name: 'Legacy quota', cookie: 'legacy-cookie' });
  source.db.run('UPDATE chatgpt_accounts SET password = ?, two_factor_secret = ? WHERE id = ?', ['legacy-password', 'legacy-seed', ids[0]]);
  source.db.run('UPDATE quota_accounts SET cookie = ? WHERE id = ?', ['legacy-cookie', quotaId]);
  source.db.run(
    `INSERT INTO activity_logs (action_type, entity_type, description, details_json, created_at)
     VALUES ('LEGACY_SECRET', 'SYSTEM', 'Legacy event', ?, ?)`,
    ['{"password":"legacy-log-password","cookie":"legacy-log-cookie"}', new Date().toISOString()]
  );
  fs.writeFileSync(source.dbPath, Buffer.from(source.db.export()));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const restarted = new AppDatabase(source.dbPath, undefined, require('./credential-storage-fixture.cjs'));
  await restarted.init();

  assert.equal(restarted.getChatGPTAccounts()[0].password, 'legacy-password');
  assert.equal(restarted.getChatGPTAccounts()[0].two_factor_secret, 'legacy-seed');
  assert.equal(restarted.getQuotaAccountById(quotaId).cookie, 'legacy-cookie');
  assert.equal(fs.readFileSync(source.dbPath).includes(Buffer.from('legacy-password')), false);
  assert.equal(fs.readFileSync(source.dbPath).includes(Buffer.from('legacy-cookie')), false);
  const legacyLog = restarted.getActivityLogs().find((log) => log.action_type === 'LEGACY_SECRET');
  assert.equal(legacyLog.details_json.includes('legacy-log-password'), false);
  assert.equal(legacyLog.details_json.includes('legacy-log-cookie'), false);
});

test('startup refuses a corrupt database without replacing the original file', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-corrupt-db-test-'));
  const filePath = path.join(directory, 'account.sqlite');
  const originalBytes = Buffer.from('not a sqlite database');
  fs.writeFileSync(filePath, originalBytes);
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const database = new AppDatabase(filePath, undefined, require('./credential-storage-fixture.cjs'));

  await assert.rejects(database.init(), /could not be opened/i);
  assert.deepEqual(fs.readFileSync(filePath), originalBytes);
});

test('database write failures propagate instead of reporting a successful update', async (context) => {
  const database = await createDatabase(context);
  const id = database.createQuotaAccount({ provider: 'codex', name: 'Persist check' });
  database.persistDatabase = () => { throw new Error('simulated disk failure'); };

  assert.throws(() => database.updateQuotaAccount(id, { name: 'Unsaved change' }), /disk failure/);
  assert.equal(database.getQuotaAccountById(id).name, 'Persist check');
});

test('clearActivityLogs empties all activity log records', async (context) => {
  const database = await createDatabase(context);
  database.addLog('TEST_ACTION_1', 'SYSTEM', null, 'First log message');
  database.addLog('TEST_ACTION_2', 'SYSTEM', null, 'Second log message');
  assert.equal(database.getActivityLogs().length >= 2, true);

  database.clearActivityLogs();
  assert.equal(database.getActivityLogs().length, 0);
});

test('syncCockpitInventory logs only on new additions or explicit forceLog', async (context) => {
  const database = await createDatabase(context);
  database.clearActivityLogs();

  const account = { provider: 'codex', id: 'acc-1', email: 'pilot@example.com', plan: 'plus' };

  // First sync inserts the account -> should log
  database.syncCockpitInventory([account]);
  const logsAfterFirst = database.getActivityLogs().filter(l => l.action_type === 'SYNC_COCKPIT');
  assert.equal(logsAfterFirst.length, 1);

  // Second sync with identical inventory and no forceLog -> no new inserted accounts -> should NOT log
  database.syncCockpitInventory([account]);
  const logsAfterSecond = database.getActivityLogs().filter(l => l.action_type === 'SYNC_COCKPIT');
  assert.equal(logsAfterSecond.length, 1);

  // Manual sync with forceLog -> should log even if nothing was inserted
  database.syncCockpitInventory([account], { forceLog: true });
  const logsAfterManual = database.getActivityLogs().filter(l => l.action_type === 'SYNC_COCKPIT');
  assert.equal(logsAfterManual.length, 2);
});
