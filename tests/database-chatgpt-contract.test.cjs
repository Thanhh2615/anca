const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function createDatabase(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-chatgpt-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(path.join(directory, 'account.sqlite'), undefined, credentialStorage);
  await database.init();
  return database;
}

test('ChatGPT repository preserves create, filter, credential and update behavior', async (context) => {
  const { createChatGPTRepository } = require('../.test-build/main/database/chatgpt-repository.js');
  assert.equal(typeof createChatGPTRepository, 'function');

  const database = await createDatabase(context);
  const { count, ids } = database.createChatGPTAccountsBulk([
    {
      original_email: ' Alpha@Example.com ',
      password: 'secret-password',
      two_factor_secret: 'TOTP-SECRET',
      trial_end_date: '2099-01-01',
      plan: 'Plus',
      notes: 'Alpha note',
    },
    { original_email: 'beta@example.com', trial_end_date: '2099-02-02' },
    { original_email: 'noexpiry@example.com' },
  ]);

  assert.equal(count, 3);
  assert.deepEqual(ids, [1, 2, 3]);
  const accounts = database.getChatGPTAccounts();
  assert.deepEqual(accounts.map((account) => account.id), [3, 2, 1]);
  assert.equal(accounts[0].original_email, 'noexpiry@example.com');
  assert.equal(accounts[0].trial_end_date, '');
  assert.equal(accounts[2].original_email, 'Alpha@Example.com');
  assert.equal(accounts[2].current_email, 'Alpha@Example.com');
  assert.equal(accounts[2].password, 'secret-password');
  assert.equal(accounts[2].two_factor_secret, 'TOTP-SECRET');
  assert.equal(accounts[2].status, 'ACTIVE');
  assert.equal(accounts[2].is_email_changed, 0);
  assert.equal(accounts[2].is_archived, 0);

  assert.equal(database.getChatGPTAccounts({ search: ' beta ' }).length, 1);
  assert.equal(database.getChatGPTAccounts({ search: 'alpha note' }).length, 1);
  assert.equal(database.getChatGPTAccounts({ status: 'HOLD' }).length, 0);
  assert.equal(database.getChatGPTAccounts({ isEmailChanged: false }).length, 3);

  assert.equal(database.updateChatGPTAccount(ids[0], {
    status: 'HOLD',
    no_phone_update: true,
    plan: 'Team',
    trial_end_date: '',
    notes: 'Updated',
    linked_card_id: null,
    unknown_field: 'ignored',
  }), true);
  const updated = database.getChatGPTAccounts({ status: 'HOLD' })[0];
  assert.equal(updated.id, ids[0]);
  assert.equal(updated.no_phone_update, 1);
  assert.equal(updated.plan, 'Team');
  assert.equal(updated.trial_end_date, '');
  assert.equal(updated.notes, 'Updated');
  assert.equal(database.updateChatGPTAccount(ids[0], { unknown_field: 'ignored' }), true);
});

test('ChatGPT repository preserves login lookup, email change and archive lifecycle', async (context) => {
  const database = await createDatabase(context);
  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'old@example.com', password: 'login-pass', two_factor_secret: 'login-totp', trial_end_date: '2099-01-01' },
  ]);
  const accountId = ids[0];

  const login = database.getChatGPTLoginByEmail('  OLD@example.com ');
  assert.deepEqual(login, {
    account: {
      email: 'old@example.com',
      originalEmail: 'old@example.com',
      password: 'login-pass',
      secret: 'login-totp',
    },
  });
  assert.deepEqual(database.getChatGPTLoginByEmail('missing@example.com'), {
    account: null,
    error: 'Không tìm thấy Gmail này trong tài khoản ChatGPT Codex đã lưu.',
  });

  database.createChatGPTAccountsBulk([{ original_email: 'old@example.com', trial_end_date: '2099-01-01' }]);
  assert.deepEqual(database.getChatGPTLoginByEmail('old@example.com'), {
    account: null,
    error: 'Email trùng nhiều tài khoản. Hãy kiểm tra lại trong Anca.',
  });

  const quotaId = database.createQuotaAccount({ provider: 'codex', name: 'old@example.com' });
  database.createAntigravityAccount({ google_email: 'new@example.com' });
  assert.equal(database.changeChatGPTEmail({ accountId, newEmail: ' new@example.com ', notes: 'changed' }), true);

  const changed = database.getChatGPTAccounts({ search: 'new@example.com' })[0];
  assert.equal(changed.current_email, 'new@example.com');
  assert.equal(changed.is_email_changed, 1);
  assert.match(changed.notes, /\[Đổi email: new@example\.com\] changed/);
  assert.equal(database.getQuotaAccountById(quotaId).name, 'new@example.com');
  assert.equal(database.getAntigravityAccounts()[0].is_used_for_chatgpt, 1);

  const extraQuotaId = database.createQuotaAccount({ provider: 'codex', name: 'new@example.com' });
  assert.equal(database.archiveChatGPTAccount(accountId), true);
  assert.equal(database.getChatGPTAccounts({ archived: false }).length, 1);
  assert.equal(database.getChatGPTAccounts({ archived: true }).length, 1);
  assert.equal(database.getQuotaAccountById(extraQuotaId), null);

  database.syncCodexQuotaAccounts = async () => ({ success: true, count: 0 });
  assert.equal(database.restoreChatGPTAccount(accountId), true);
  assert.equal(database.getChatGPTAccounts({ archived: false }).length, 2);

  assert.equal(database.deleteChatGPTAccount(accountId), true);
  assert.equal(database.getChatGPTAccounts({ archived: true }).length, 0);
  assert.equal(database.exportAllData().chatgpt_accounts[0].deleted_at !== null, true);
});
