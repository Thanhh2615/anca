const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('account lookup returns the saved password and current 2FA code for the exact email without revealing the secret', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-tray-totp-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const { lookupSavedChatGPTAccount } = require('../.test-build/main/account-lookup.js');
  const database = new AppDatabase(path.join(directory, 'test.sqlite'), undefined, require('./credential-storage-fixture.cjs'));
  await database.init();
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const { ids } = database.createChatGPTAccountsBulk([
    { original_email: 'quick@example.com', password: ' saved password ', trial_end_date: '2099-01-01', two_factor_secret: secret },
    { original_email: 'otherquick@example.com', trial_end_date: '2099-01-01', two_factor_secret: 'JBSWY3DPEHPK3PXP' },
    { original_email: 'empty@example.com', password: 'password-only', trial_end_date: '2099-01-01' },
  ]);
  const resolve = email => database.getChatGPTLoginByEmail(email);
  const result = lookupSavedChatGPTAccount('  QUICK@example.com  ', resolve, 59000);
  assert.deepEqual(result, { success: true, email: 'quick@example.com', matchedEmails: ['quick@example.com'], password: ' saved password ', totp: { token: '287082', expiresAt: 60000 } });
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
  assert.equal(lookupSavedChatGPTAccount('example.com', resolve, 59000).success, false);
  assert.equal(lookupSavedChatGPTAccount('missing@example.com', resolve, 59000).success, false);
  const passwordOnly = lookupSavedChatGPTAccount('empty@example.com', resolve, 59000);
  assert.equal(passwordOnly.success, true);
  assert.equal(passwordOnly.password, 'password-only');
  assert.equal(passwordOnly.totp, null);
  assert.match(passwordOnly.totpError, /2FA/);
  database.deleteChatGPTAccount(ids[0]);
  assert.equal(lookupSavedChatGPTAccount('quick@example.com', resolve, 59000).success, false);
});

test('searching a changed email also promotes quota still stored under its original email', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-tray-alias-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const { lookupSavedChatGPTAccount } = require('../.test-build/main/account-lookup.js');
  const database = new AppDatabase(path.join(directory, 'test.sqlite'), undefined, require('./credential-storage-fixture.cjs'));
  await database.init();
  const { ids } = database.createChatGPTAccountsBulk([{ original_email: 'original@example.com', password: 'alias-password', trial_end_date: '2099-01-01' }]);
  database.changeChatGPTEmail({ accountId: ids[0], newEmail: 'changed@example.com' });
  const quotaId = database.createQuotaAccount({ provider: 'codex', name: 'original@example.com' });
  Array.from({ length: 7 }, (_, index) => database.createQuotaAccount({ provider: 'codex', name: `newer${index}@example.com` }));
  const result = lookupSavedChatGPTAccount('changed@example.com', email => database.getChatGPTLoginByEmail(email));
  assert.equal(result.success, true);
  const accounts = database.getQuotaAccounts(undefined, { limit: 6, recentEmails: result.matchedEmails });
  assert.equal(accounts[0].id, quotaId);
});

test('tray quota order prioritizes recent exact Codex email matches before applying the six-account limit', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-tray-order-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const database = new AppDatabase(path.join(directory, 'test.sqlite'), undefined, require('./credential-storage-fixture.cjs'));
  await database.init();
  const ids = Array.from({ length: 8 }, (_, index) => database.createQuotaAccount({ provider: 'codex', name: `account${index}@example.com` }));
  const otherProvider = database.createQuotaAccount({ provider: 'opencode', name: 'account0@example.com' });
  const recent = database.getQuotaAccounts(undefined, { limit: 6, recentEmails: [' ACCOUNT1@example.com ', 'account0@example.com'] });
  assert.deepEqual(recent.slice(0, 2).map(account => account.id), [ids[1], ids[0]]);
  assert.equal(recent.length, 6);
  assert.equal(recent[2].id, otherProvider, 'other providers cannot be promoted by a Codex lookup');
  assert.deepEqual(database.getQuotaAccounts(undefined, { limit: 2 }).map(account => account.id), [otherProvider, ids[7]], 'background quota paging keeps its stable ID order');
});
