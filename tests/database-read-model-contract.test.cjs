const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EMPTY_SUMMARY = {
  chatgptTotal: 0,
  chatgptActive: 0,
  chatgptExpiringSoon: 0,
  chatgptExpired: 0,
  chatgptEmailChanged: 0,
  antigravityTotal: 0,
  cardsTotal: 0,
  cardsActive: 0,
};

async function createDatabase(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-read-model-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(path.join(directory, 'account.sqlite'), undefined, credentialStorage);
  await database.init();
  return database;
}

function contextFor(database) {
  return {
    getDb: () => database.db,
    getCards: (filter) => database.getCards(filter),
    getChatGPTAccounts: (filter) => database.getChatGPTAccounts(filter),
    getAntigravityAccounts: (filter) => database.getAntigravityAccounts(filter),
  };
}

test('read models preserve dashboard, expiry and activity log behavior', async (context) => {
  const readModels = require('../.test-build/main/database/read-models.js');
  const database = await createDatabase(context);
  const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'active@example.com', trial_end_date: soon },
    { original_email: 'archived@example.com', trial_end_date: soon },
  ]);
  database.archiveChatGPTAccount(ids[1]);
  database.createAntigravityAccount({ google_email: 'agi@example.com', trial_end_date: soon });
  database.createCard({ alias: 'Active', bin_6: '411111', card_last4: '1111', expiry_month_year: '12/99' });
  database.createCard({ alias: 'Expired', bin_6: '555555', card_last4: '2222', expiry_month_year: '01/20' });
  database.clearActivityLogs();
  database.addLog('READ_MODEL_TEST', 'SYSTEM', null, 'read model fixture', { password: 'secret' });

  const modelContext = contextFor(database);

  assert.deepEqual(readModels.readDashboardSummary(modelContext), database.getDashboardSummary());
  assert.deepEqual(readModels.readExpiringTrialAccounts(modelContext), database.getExpiringTrialAccounts());
  assert.deepEqual(readModels.readActivityLogs(database.db, 10), database.getActivityLogs(10));

  const summary = database.getDashboardSummary();
  assert.equal(summary.chatgptTotal, 1);
  assert.equal(summary.chatgptActive, 1);
  assert.equal(summary.chatgptExpiringSoon, 1);
  assert.equal(summary.antigravityTotal, 1);
  assert.equal(summary.cardsTotal, 2);
  assert.equal(summary.cardsActive, 1);
  assert.deepEqual(summary.chatgptPlans, {
    FREE: 1,
    PLUS: 0,
    TEAM: 0,
    PRO: 0,
    ENTERPRISE: 0,
    OTHER: 0,
  });

  const expiring = database.getExpiringTrialAccounts();
  assert.deepEqual(expiring.map(({ email, type }) => ({ email, type })), [
    { email: 'active@example.com', type: 'chatgpt' },
    { email: 'agi@example.com', type: 'antigravity' },
  ]);

  const logs = database.getActivityLogs();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action_type, 'READ_MODEL_TEST');
  assert.equal(logs[0].details_json.includes('secret'), false);
});

test('read models preserve empty-database results without touching readers', () => {
  const readModels = require('../.test-build/main/database/read-models.js');
  const readers = {
    getDb: () => null,
    getCards: () => assert.fail('cards must not be read without a database'),
    getChatGPTAccounts: () => assert.fail('chatGPT accounts must not be read without a database'),
    getAntigravityAccounts: () => assert.fail('antigravity accounts must not be read without a database'),
  };

  assert.deepEqual(readModels.readDashboardSummary(readers), EMPTY_SUMMARY);
  assert.deepEqual(readModels.readExpiringTrialAccounts(readers), []);
  assert.deepEqual(readModels.readActivityLogs(null), []);
});
