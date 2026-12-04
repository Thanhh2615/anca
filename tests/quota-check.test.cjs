const { test } = require('node:test');
const assert = require('node:assert/strict');

test('an old quota request cannot invalidate a freshly synchronized cookie', async () => {
  const { checkStoredQuotaAccount } = require('../.test-build/main/quota-account-check.js');
  const original = { id: 1, provider: 'commandcode', name: 'Work', cookie: 'old', createdAt: 0, updatedAt: 0 };
  const current = { ...original };
  const writes = [];
  const auth = [];
  const provider = {};
  const pending = checkStoredQuotaAccount(original, {
    getQuotaAccountById: () => current,
    updateQuotaResult: (...args) => { writes.push(args); return true; },
  }, (id) => auth.push(id), () => new Promise((resolve) => { provider.resolve = resolve; }));
  current.cookie = 'fresh';
  provider.resolve({ checkedAt: 1, status: 'ERROR', authRequired: true });
  const result = await pending;
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(auth.length, 0);
  assert.equal(writes.length, 0);
});

test('automatic and manual checks of the same account share one provider request and one write', async () => {
  const { checkStoredQuotaAccount } = require('../.test-build/main/quota-account-check.js');
  const account = { id: 2, provider: 'opencode', name: 'Test', cookie: 'session', createdAt: 0, updatedAt: 0 };
  const writes = [];
  const repository = { getQuotaAccountById: () => account, updateQuotaResult: (...args) => writes.push(args) };
  const pending = {};
  let calls = 0;
  const request = () => { calls++; return new Promise(resolve => { pending.resolve = resolve; }); };
  const automatic = checkStoredQuotaAccount(account, repository, () => {}, request, true);
  const manual = checkStoredQuotaAccount({ ...account }, repository, () => {}, request);
  assert.equal(calls, 1, 'overlapping checks must not issue duplicate upstream requests');
  pending.resolve({ checkedAt: 1, status: 'OK' });
  assert.deepEqual(await automatic, await manual);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][3], false, 'a manual check joining an automatic request suppresses the Windows alert');
  await checkStoredQuotaAccount(account, repository, () => {}, async () => ({ checkedAt: 2, status: 'OK' }), true);
  assert.equal(writes.length, 2, 'the next scheduled check must still run');
  assert.equal(writes[1][3], true, 'automatic checks can send Windows alerts');
});

test('failed checks release the shared request so a later check can retry', async () => {
  const { checkStoredQuotaAccount } = require('../.test-build/main/quota-account-check.js');
  const account = { id: 3, provider: 'opencode', name: 'Retry', createdAt: 0, updatedAt: 0 };
  const repository = { getQuotaAccountById: () => account, updateQuotaResult: () => true };
  await assert.rejects(checkStoredQuotaAccount(account, repository, () => {}, async () => { throw new Error('Offline'); }), /Offline/);
  const result = await checkStoredQuotaAccount(account, repository, () => {}, async () => ({ checkedAt: 1, status: 'OK' }));
  assert.equal(result.status, 'OK');
});
