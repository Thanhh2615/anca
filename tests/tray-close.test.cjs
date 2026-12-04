const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const electronPath = require.resolve('electron');
const trays = [];
let lastMenuTemplate = null;
let lastLoginSettings = { openAtLogin: false };
let appQuitCalled = 0;
const electron = {
  app: {
    isPackaged: false,
    getLoginItemSettings: () => lastLoginSettings,
    setLoginItemSettings: (opts) => { lastLoginSettings = opts; },
    getAppPath: () => path.resolve(__dirname, '..'),
    quit: () => { appQuitCalled++; },
  },
  BrowserWindow: class {},
  Menu: {
    buildFromTemplate: (template) => {
      lastMenuTemplate = template;
      return { template };
    },
  },
  Tray: class extends EventEmitter {
    constructor() { super(); trays.push(this); }
    setToolTip() {}
    setContextMenu(menu) { this.menu = menu; }
    getBounds() { return { x: 100, y: 700, width: 16, height: 16 }; }
  },
  nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
};
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: electron };
const { TrayManager } = require('../.test-build/main/tray.js');

test('closing the dev window (NODE_ENV=development) is allowed to exit Electron instead of hiding it', () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  try {
    const events = new EventEmitter();
    let hidden = 0;
    const window = Object.assign(events, {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      show: () => {},
      focus: () => {},
      hide: () => { hidden += 1; },
    });
    const manager = new TrayManager(window, { checkExpiringTrials: () => {} });
    manager.init();
    let prevented = false;
    events.emit('close', { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false);
    assert.equal(hidden, 0);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('closing the unpackaged local window when NODE_ENV is not development hides it to tray', () => {
  const previousNodeEnv = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const events = new EventEmitter();
    let hidden = 0;
    const window = Object.assign(events, {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      show: () => {},
      focus: () => {},
      hide: () => { hidden += 1; },
    });
    const manager = new TrayManager(window, { checkExpiringTrials: () => {} });
    manager.init();
    let prevented = false;
    events.emit('close', { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(hidden, 1);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('single-clicking the Anca tray icon opens the main window instead of the panel', () => {
  const actions = [];
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    show: () => actions.push('show-main'),
    focus: () => actions.push('focus-main'),
    restore: () => actions.push('restore-main'),
  });
  const panel = { open: bounds => actions.push(bounds), dispose: () => {} };
  new TrayManager(window, { checkExpiringTrials: () => {} }, panel).init();
  trays.at(-1).emit('click');
  assert.deepEqual(actions, ['show-main', 'focus-main']);
});

test('context menu contains Mo cua so and all existing options function correctly', () => {
  const actions = [];
  const trialChecks = [];
  appQuitCalled = 0;
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    show: () => actions.push('show-main'),
    focus: () => actions.push('focus-main'),
    restore: () => actions.push('restore-main'),
  });
  const panel = { open: bounds => actions.push({ type: 'panel-open', bounds }), dispose: () => {} };
  const notificationService = { checkExpiringTrials: () => trialChecks.push('checked') };
  const manager = new TrayManager(window, notificationService, panel);
  manager.init();

  assert.ok(lastMenuTemplate, 'Context menu template should be built');

  const openAppItem = lastMenuTemplate.find(item => item.label === 'Mở ứng dụng');
  assert.ok(openAppItem, 'Context menu should have Mo ung dung');
  openAppItem.click();
  assert.ok(actions.includes('show-main'));

  const openWindowItem = lastMenuTemplate.find(item => item.label === 'Mở cửa sổ');
  assert.ok(openWindowItem, 'Context menu should have Mo cua so');
  openWindowItem.click();
  assert.deepEqual(actions.filter(a => a.type === 'panel-open'), [
    { type: 'panel-open', bounds: { x: 100, y: 700, width: 16, height: 16 } },
  ]);

  const checkTrialItem = lastMenuTemplate.find(item => item.label === 'Quét hạn dùng thử ngay');
  assert.ok(checkTrialItem, 'Context menu should have Quet han dung thu ngay');
  checkTrialItem.click();
  assert.deepEqual(trialChecks, ['checked']);

  const autostartItem = lastMenuTemplate.find(item => item.label === 'Khởi động cùng Windows');
  assert.ok(autostartItem, 'Context menu should have Khoi dong cung Windows');
  autostartItem.click({ checked: true });
  assert.equal(lastLoginSettings.openAtLogin, true);

  const quitItem = lastMenuTemplate.find(item => item.label === 'Thoát hoàn toàn');
  assert.ok(quitItem, 'Context menu should have Thoat hoan toan');
  quitItem.click();
  assert.equal(appQuitCalled, 1);
});
