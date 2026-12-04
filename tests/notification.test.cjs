const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const shown = [];
const shortcutState = {};
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: {
  app: { getPath: () => shortcutState.directory, getAppPath: () => path.resolve(__dirname, '..'), isPackaged: false },
  shell: { writeShortcutLink: (_path, _operation, options) => { shortcutState.options = options; return true; } },
  Notification: class {
    static isSupported() { return true; }
    constructor(options) { this.options = options; }
    show() { shown.push(this.options); }
  },
} };

test('Windows Anca shortcut supplies its own multi-size icon instead of inheriting the Electron executable icon', context => {
  const { registerWindowsNotificationIdentity } = require('../.test-build/main/notification.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-shortcut-icon-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  shortcutState.directory = directory;
  registerWindowsNotificationIdentity();
  assert.match(shortcutState.options.icon ?? '', /anca\.ico$/);
  assert.equal(shortcutState.options.iconIndex, 0);
  assert.equal(shortcutState.options.appUserModelId, 'Anca');
  const icon = fs.readFileSync(shortcutState.options.icon);
  assert.equal(icon.readUInt16LE(2), 1, 'the asset must be a Windows icon');
  assert.ok(icon.readUInt16LE(4) > 1, 'small and large taskbar sizes must be included');
});

test('manual expiry scans report stored matches even when daily notification deduplication suppresses alerts', context => {
  const previousCount = shown.length;
  context.after(() => shown.splice(previousCount));
  const { NotificationService } = require('../.test-build/main/notification.js');
  const items = [
    { id: 10, type: 'chatgpt', email: 'fixture@example.com', daysLeft: 1, trial_end_date: '2099-01-01' },
    { id: 11, type: 'antigravity', email: 'fixture2@example.com', daysLeft: 2, trial_end_date: '2099-01-02' },
  ];
  const service = new NotificationService({ getExpiringTrialAccounts: () => items });
  assert.deepEqual(service.checkExpiringTrials(), { total: 2, notified: 1, supported: true });
  assert.deepEqual(service.checkExpiringTrials(), { total: 2, notified: 0, supported: true });
});

test('hourly quota milestones notify once per cycle, survive restart and ignore weekly or invalid quota', context => {
  const { NotificationService } = require('../.test-build/main/notification.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-notifications-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const account = { id: 1, name: 'quota@example.com', provider: 'codex' };
  const statePath = path.join(directory, 'alerts.json');
  const db = { getExpiringTrialAccounts: () => [], getQuotaAccountById: () => account, setQuotaResultListener: listener => { db.listener = listener; }, setDeadAccountListener: () => {} };
  const service = new NotificationService(db, statePath);
  service.start();
  context.after(() => service.stop());
  const resetAt = Date.now() + 18000000;
  const publish = (remaining, extra = {}) => db.listener(1, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 100 - remaining, cap: 100, resetAt }, ...extra }), true);
  publish(100);
  publish(90);
  publish(89);
  publish(70);
  publish(50);
  publish(30);
  publish(20);
  publish(10);
  assert.deepEqual(shown.map(item => item.title.match(/(\d+)%/)[1]), ['90', '70', '50', '30', '20', '10']);
  publish(5, { status: 'ERROR' });
  db.listener(1, JSON.stringify({ checkedAt: Date.now(), status: 'OK', weekly: { used: 95, cap: 100 } }), true);
  publish(5, { fiveHour: { used: 'invalid', cap: 100 } });
  assert.equal(shown.length, 6);
  service.stop();
  const restarted = new NotificationService(db, statePath);
  restarted.start();
  context.after(() => restarted.stop());
  publish(9);
  assert.equal(shown.length, 6, 'restarting cannot repeat the same milestone');
  publish(65, { fiveHour: { used: 35, cap: 100, resetAt: resetAt + 18000000 } });
  assert.equal(shown.length, 7, 'a new hourly cycle rearms milestones');
  assert.match(shown.at(-1).title, /70%/);
  assert.match(shown.at(-1).body, /quota@example.com/);
});

test('DEAD alerts cover both Codex and Antigravity with concise plain text', context => {
  const { NotificationService } = require('../.test-build/main/notification.js');
  shown.length = 0;
  const db = { setQuotaResultListener: () => {}, setDeadAccountListener: listener => { db.deadListener = listener; } };
  const service = new NotificationService(db);
  service.start();
  context.after(() => service.stop());
  db.deadListener({ email: 'codex@example.com', provider: 'ChatGPT', plan: 'Plus' }, true);
  db.deadListener({ email: 'anti@example.com', provider: 'Antigravity' }, true);
  db.deadListener({ email: 'manual@example.com', provider: 'ChatGPT' }, false);
  db.deadListener({ email: 'manual@example.com', provider: 'ChatGPT' }, true);
  assert.equal(shown.length, 2);
  assert.match(shown[0].title, /ChatGPT Codex/);
  assert.match(shown[1].title, /Antigravity/);
  assert.ok(shown.every(item => !/🔴|⚠|🚨/.test(item.title)));
  assert.ok(shown.every(item => item.body.split('\n').length <= 3));
});

test('saving real quota results triggers notifications after persistence and skips missing accounts', async context => {
  shown.length = 0;
  const { AppDatabase } = require('../.test-build/main/database.js');
  const { NotificationService } = require('../.test-build/main/notification.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-quota-alert-save-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const database = new AppDatabase(path.join(directory, 'test.sqlite'), undefined, require('./credential-storage-fixture.cjs'));
  await database.init();
  const id = database.createQuotaAccount({ name: 'saved@example.com', provider: 'codex' });
  const service = new NotificationService(database);
  service.start();
  context.after(() => service.stop());
  const snapshot = JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: '55', cap: '100', resetAt: Date.now() + 18000000 } });
  assert.equal(database.updateQuotaResult(id, 'OK', snapshot), true);
  assert.equal(shown.length, 0, 'manual checks must leave Windows notifications silent');
  assert.equal(database.getQuotaAccountById(id).quotaData, snapshot);
  database.updateQuotaResult(id, 'OK', snapshot, true);
  assert.equal(shown.length, 0, 'the next automatic check cannot echo a milestone already seen manually');
  database.updateQuotaResult(id, 'OK', JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 75, cap: 100, resetAt: JSON.parse(snapshot).fiveHour.resetAt } }), true);
  assert.equal(shown.length, 1);
  assert.match(shown[0].title, /30%/);
  assert.equal(database.updateQuotaResult(id + 100, 'OK', snapshot, true), false);
  assert.equal(shown.length, 1);
});

test('idle accounts sitting at 0% or 90% do not trigger spam notifications on first check or rollover', context => {
  shown.length = 0;
  const { NotificationService } = require('../.test-build/main/notification.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-idle-notifications-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, 'alerts.json');
  const accountZero = { id: 10, name: 'zero@example.com', provider: 'codex' };
  const accountNinety = { id: 20, name: 'ninety@example.com', provider: 'codex' };
  const accounts = { 10: accountZero, 20: accountNinety };
  const db = {
    getExpiringTrialAccounts: () => [],
    getQuotaAccountById: (id) => accounts[id],
    setQuotaResultListener: listener => { db.listener = listener; },
    setDeadAccountListener: () => {}
  };
  const service = new NotificationService(db, statePath);
  service.start();
  context.after(() => service.stop());
  const resetAt = Date.now() + 18000000;

  // First check on 0% account (e.g. at startup or first poll)
  db.listener(10, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 100, cap: 100, resetAt } }), true);
  // First check on 90% account
  db.listener(20, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 10, cap: 100, resetAt } }), true);

  assert.equal(shown.length, 0, 'idle accounts on initial check must not notify');

  // Repeated checks with unchanged values
  db.listener(10, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 100, cap: 100, resetAt } }), true);
  db.listener(20, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 10, cap: 100, resetAt } }), true);
  assert.equal(shown.length, 0, 'repeated checks on unchanged accounts must remain silent');

  // Next cycle begins but 0% account is still at 0% (didn't reset or dead)
  db.listener(10, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 100, cap: 100, resetAt: resetAt + 18000000 } }), true);
  assert.equal(shown.length, 0, 'cycle rollover on unchanged 0% account must not notify');
});

test('hourly reset back to 100% notifies once and subsequent 100% checks do not spam', context => {
  shown.length = 0;
  const { NotificationService } = require('../.test-build/main/notification.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-reset-notifications-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, 'alerts.json');
  const account = { id: 30, name: 'active@example.com', provider: 'codex' };
  const db = {
    getExpiringTrialAccounts: () => [],
    getQuotaAccountById: () => account,
    setQuotaResultListener: listener => { db.listener = listener; },
    setDeadAccountListener: () => {}
  };
  const service = new NotificationService(db, statePath);
  service.start();
  context.after(() => service.stop());
  const resetAt = Date.now() + 18000000;

  // Account was at 100%, drops to 90% (triggers 90% milestone)
  db.listener(30, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 0, cap: 100, resetAt } }), true);
  assert.equal(shown.length, 0, 'baseline 100% does not notify');
  db.listener(30, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 10, cap: 100, resetAt } }), true);
  assert.equal(shown.length, 1, 'dropping to 90% triggers milestone');
  assert.match(shown[0].title, /mốc 90%/);

  // Hourly reset happens! Account resets to 100%
  const nextResetAt = resetAt + 18000000;
  db.listener(30, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 0, cap: 100, resetAt: nextResetAt } }), true);
  assert.equal(shown.length, 2, 'resetting to 100% must trigger reset notification');
  assert.match(shown[1].title, /Đã reset 100%/);
  assert.match(shown[1].body, /active@example.com/);
  assert.match(shown[1].body, /Đã reset về 100%/);

  // Subsequent check still at 100%
  db.listener(30, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 0, cap: 100, resetAt: nextResetAt } }), true);
  assert.equal(shown.length, 2, 'subsequent check at 100% must not repeat reset notification');

  // Account runs again in new cycle and drops to 70%
  db.listener(30, JSON.stringify({ checkedAt: Date.now(), status: 'OK', fiveHour: { used: 30, cap: 100, resetAt: nextResetAt } }), true);
  assert.equal(shown.length, 3, 'dropping in new cycle triggers milestone notification');
  assert.match(shown[2].title, /mốc 70%/);
});

