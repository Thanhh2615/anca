const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function createDatabase(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-antigravity-test-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(path.join(directory, 'account.sqlite'), undefined, credentialStorage);
  await database.init();
  return database;
}

test('Antigravity repository preserves create, bulk, filter and update behavior', async (context) => {
  const { createAntigravityRepository } = require('../.test-build/main/database/antigravity-repository.js');
  assert.equal(typeof createAntigravityRepository, 'function');

  const database = await createDatabase(context);
  assert.deepEqual(database.createAntigravityAccountsBulk([]), { count: 0, ids: [] });
  assert.equal(database.createAntigravityAccount({
    google_email: ' main@example.com ',
    phone_masked: ' 0901234567 ',
    password: ' antigravity-pass ',
    two_factor_secret: ' JBSWY3DPEHPK3PXP ',
    trial_end_date: '2099-01-01',
    notes: 'Main account',
  }), 1);

  const main = database.getAntigravityAccountById(1);
  assert.equal(main.google_email, 'main@example.com');
  assert.equal(main.phone_masked, '0901234567');
  assert.equal(main.password, 'antigravity-pass');
  assert.equal(main.two_factor_secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(main.verification_status, 'VERIFIED');
  assert.equal(main.quota_plan, 'FREE');
  assert.equal(main.check_status, 'UNKNOWN');
  assert.equal(main.last_checked_at, null);

  const bulk = database.createAntigravityAccountsBulk([
    { google_email: 'bulk@example.com', verification_status: 'PENDING', quota_plan: 'PRO', phone_masked: ' 0909 ', two_factor_secret: 'BULK2FASECRET' },
    { google_email: 'bulk@example.com', verification_status: 'VERIFIED' },
  ]);
  assert.equal(bulk.count, 1);
  assert.deepEqual(bulk.ids, [2]);
  assert.equal(database.getAntigravityAccountById(2).two_factor_secret, 'BULK2FASECRET');
  assert.equal(database.getAntigravityAccounts({ verificationStatus: 'PENDING' }).length, 1);
  assert.equal(database.getAntigravityAccounts({ verificationStatus: 'ALL' }).length, 2);
  assert.equal(database.getAntigravityAccounts({ search: '0909' }).length, 1);
  assert.equal(database.getAntigravityAccounts({ search: 'main account' }).length, 1);
  assert.deepEqual(database.getAntigravityAccounts().map((account) => account.id), [2, 1]);

  assert.equal(database.updateAntigravityAccount(1, {
    verification_status: 'FAILED',
    quota_plan: 'TEAM',
    trial_end_date: '',
    phone_masked: '  ',
    password: '',
    two_factor_secret: '',
    notes: '',
    check_status: 'DIE',
    last_checked_at: '2026-01-01T00:00:00.000Z',
    is_used_for_chatgpt: true,
    ignored: 'value',
  }), true);
  const updated = database.getAntigravityAccountById(1);
  assert.equal(updated.verification_status, 'FAILED');
  assert.equal(updated.quota_plan, 'TEAM');
  assert.equal(updated.trial_end_date, null);
  assert.equal(updated.phone_masked, null);
  assert.equal(updated.password, '');
  assert.equal(updated.two_factor_secret, '');
  assert.equal(updated.notes, '');
  assert.equal(updated.check_status, 'DIE');
  assert.equal(updated.is_used_for_chatgpt, 1);
  assert.equal(database.updateAntigravityAccount(1, { ignored: 'value' }), true);
  assert.equal(database.getAntigravityAccountById(999), null);
});

test('Antigravity repository preserves check result and archive lifecycle', async (context) => {
  const { createAntigravityRepository } = require('../.test-build/main/database/antigravity-repository.js');
  assert.equal(typeof createAntigravityRepository, 'function');

  const database = await createDatabase(context);
  const id = database.createAntigravityAccount({ google_email: 'lifecycle@example.com', password: 'before' });

  const checked = database.saveAntigravityCheckResult(id, {
    checkStatus: 'ALIVE',
    verificationStatus: '',
    quotaPlan: '',
    notes: '',
    source: 'OMNIROUTE',
    syncedAt: null,
  });
  assert.equal(checked.check_status, 'ALIVE');
  assert.equal(checked.verification_status, 'VERIFIED');
  assert.equal(checked.quota_plan, 'FREE');
  assert.equal(checked.source, 'OMNIROUTE');
  assert.equal(checked.synced_at, null);
  assert.equal(checked.notes, '');
  assert.match(checked.last_checked_at, /^\d{4}-\d{2}-\d{2}T/);

  assert.equal(database.saveAntigravityCheckResult(999, { checkStatus: 'DIE' }), null);

  assert.equal(database.archiveAntigravityAccount(id), true);
  assert.equal(database.getAntigravityAccounts({ archived: false }).length, 0);
  assert.equal(database.getAntigravityAccounts({ archived: true }).length, 1);

  assert.equal(database.restoreAntigravityAccount(id), true);
  assert.equal(database.getAntigravityAccounts({ archived: false }).length, 1);

  assert.equal(database.deleteAntigravityAccount(id), true);
  assert.equal(database.getAntigravityAccounts({ archived: true }).length, 0);
  assert.equal(database.exportAllData().antigravity_accounts[0].deleted_at !== null, true);
});

test('Manual Antigravity account verified via OAuth preserves ALIVE status when Cockpit poll does not find the account in Cockpit', async (context) => {
  const fsPromises = require('node:fs/promises');
  const database = await createDatabase(context);
  const cockpitRoot = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-manual-oauth-'));
  context.after(() => fsPromises.rm(cockpitRoot, { recursive: true, force: true }));
  await fsPromises.writeFile(path.join(cockpitRoot, 'accounts.json'), '{"accounts":[]}');
  await fsPromises.writeFile(path.join(cockpitRoot, 'codex_accounts.json'), '{"accounts":[]}');

  const id = database.createAntigravityAccount({ google_email: 'manual-oauth@example.com' });
  database.saveAntigravityCheckResult(id, {
    checkStatus: 'ALIVE',
    checkHealth: 'VERIFIED',
    checkReason: 'Đã xác minh qua Google OAuth.',
    quotaPlan: 'FREE',
  });

  const beforePoll = database.getAntigravityAccountById(id);
  assert.equal(beforePoll.check_status, 'ALIVE');
  assert.equal(beforePoll.check_health, 'VERIFIED');

  await database.checkAllViaOmni('all', undefined, false, cockpitRoot);

  const afterPoll = database.getAntigravityAccountById(id);
  assert.equal(afterPoll.check_status, 'ALIVE');
  assert.equal(afterPoll.check_health, 'VERIFIED');
});
