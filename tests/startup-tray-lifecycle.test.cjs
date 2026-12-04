const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('isTrustedRendererUrl accepts Windows file URLs regardless of drive-letter casing', () => {
  const sourcePath = require.resolve('../.test-build/main/trusted-renderer.js');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const loaded = { exports: {} };
  const lowercaseDir = 'd:\\workspace\\anca\\.test-build\\main';
  const previousDevUrl = process.env.VITE_DEV_SERVER_URL;
  delete process.env.VITE_DEV_SERVER_URL;
  try {
    vm.runInNewContext(source, {
      module: loaded,
      exports: loaded.exports,
      require,
      __dirname: lowercaseDir,
      __filename: path.join(lowercaseDir, 'trusted-renderer.js'),
      process: { ...process, platform: 'win32', env: { ...process.env } },
      URL,
    });
    assert.equal(
      loaded.exports.isTrustedRendererUrl('file:///D:/workspace/anca/dist/index.html?view=tray-menu'),
      true,
    );
    assert.equal(
      loaded.exports.isTrustedRendererUrl('file:///D:/workspace/anca/other.html'),
      false,
    );
  } finally {
    if (previousDevUrl !== undefined) process.env.VITE_DEV_SERVER_URL = previousDevUrl;
  }
});

test('startup-launcher strips ELECTRON_RUN_AS_NODE before spawning electron', () => {
  const launcherPath = path.resolve(__dirname, '../scripts/startup-launcher.cjs');
  const source = fs.readFileSync(launcherPath, 'utf8');
  let spawnedEnv = null;
  const fakeProcess = {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    platform: 'win32',
    exit: () => {},
  };
  const fakeChildProcess = {
    spawnSync: () => ({ status: 0 }),
    spawn: (_cmd, _args, opts) => {
      spawnedEnv = opts?.env ?? fakeProcess.env;
      return { unref() {} };
    },
  };
  const fakeFs = {
    existsSync: () => true,
    readdirSync: () => [],
    statSync: () => ({ mtimeMs: 1 }),
  };
  const electronPath = require.resolve('electron');
  const mod = { exports: {} };
  vm.runInNewContext(source, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(launcherPath),
    __filename: launcherPath,
    process: fakeProcess,
    require: (id) => {
      if (id === 'node:child_process' || id === 'child_process') return fakeChildProcess;
      if (id === 'node:fs' || id === 'fs') return fakeFs;
      if (id === 'electron') return electronPath;
      return require(id);
    },
  });
  assert.equal(spawnedEnv.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(fakeProcess.env.ELECTRON_RUN_AS_NODE, undefined);
});

test('TrayManager recreates destroyed mainWindow on tray click, reloads crashed mainWindow, and rejects disposed TrayPanel', async (context) => {
  const electronPath = require.resolve('electron');
  const previousElectron = require.cache[electronPath];
  const previousDevUrl = process.env.VITE_DEV_SERVER_URL;
  process.env.VITE_DEV_SERVER_URL = 'http://localhost:51888';
  const trays = [];
  const ipcHandlers = new Map();
  class MockMenuWindow extends EventEmitter {
    constructor() {
      super();
      this.visible = false;
      this.destroyed = false;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: 'http://localhost:51888/?view=tray-menu' },
        isDestroyed: () => false,
        isCrashed: () => false,
        isLoadingMainFrame: () => false,
        send() {},
        setWindowOpenHandler() {},
      });
    }
    loadURL() { return Promise.resolve(); }
    loadFile() { return Promise.resolve(); }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    setBounds() {}
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() {}
    destroy() { this.destroyed = true; }
  }
  MockMenuWindow.prototype.loadURL = function () { return Promise.resolve(); };
  require.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: {
      app: {
        isPackaged: false,
        getLoginItemSettings: () => ({ openAtLogin: false }),
        setLoginItemSettings() {},
        getAppPath: () => path.resolve(__dirname, '..'),
        quit() {},
      },
      BrowserWindow: MockMenuWindow,
      Menu: { buildFromTemplate: (template) => ({ template }) },
      Tray: class extends EventEmitter {
        constructor() { super(); trays.push(this); }
        setToolTip() {}
        setContextMenu() {}
        getBounds() { return { x: 0, y: 0, width: 16, height: 16 }; }
      },
      nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
      ipcMain: Object.assign(new EventEmitter(), {
        handle: (ch, fn) => ipcHandlers.set(ch, fn),
        removeHandler: (ch) => ipcHandlers.delete(ch),
      }),
      screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1032 } }) },
    },
  };
  const trayModulePath = require.resolve('../.test-build/main/tray.js');
  const { TRAY_MENU_CHANNELS } = require('../.test-build/shared/tray-panel.js');
  delete require.cache[trayModulePath];
  const { TrayManager } = require(trayModulePath);
  context.after(() => {
    delete require.cache[trayModulePath];
    if (previousElectron) require.cache[electronPath] = previousElectron;
    else delete require.cache[electronPath];
    if (previousDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL;
    else process.env.VITE_DEV_SERVER_URL = previousDevUrl;
  });

  const actions = [];
  const destroyedWindow = Object.assign(new EventEmitter(), {
    isDestroyed: () => true,
    isMinimized: () => false,
    show: () => actions.push('show-destroyed'),
    focus: () => actions.push('focus-destroyed'),
    webContents: { isCrashed: () => false, reload: () => actions.push('reload-destroyed') },
  });
  const recreatedWindow = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isMinimized: () => false,
    crashed: true,
    show: () => actions.push('show-recreated'),
    focus: () => actions.push('focus-recreated'),
    webContents: {
      isCrashed: () => recreatedWindow.crashed,
      reload: () => { recreatedWindow.crashed = false; actions.push('reload-recreated'); },
      isLoadingMainFrame: () => false,
      send() {},
    },
  });

  let panelOpenCalls = 0;
  const manager = new TrayManager(
    destroyedWindow,
    { checkExpiringTrials: () => ({ total: 0, notified: 0, supported: true }) },
    { open: () => { panelOpenCalls += 1; }, dispose: () => {}, isDisposed: () => true },
    { ensureMainWindow: async () => recreatedWindow },
  );
  manager.init();

  trays.at(-1).emit('click');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(actions, ['reload-recreated', 'show-recreated', 'focus-recreated']);

  trays.at(-1).emit('right-click', {}, { x: 100, y: 700, width: 16, height: 16 });
  const actionHandler = ipcHandlers.get(TRAY_MENU_CHANNELS.ACTION);
  const menuWin = manager.menuWindow;
  const menuResult = await actionHandler(
    { sender: menuWin.webContents, senderFrame: menuWin.webContents.mainFrame },
    'open-panel',
  );
  assert.equal(menuResult.success, false, 'disposed panel must not be reopened as a zombie');
  assert.equal(panelOpenCalls, 0);

  menuWin.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  assert.equal(menuWin.isDestroyed(), true, 'crashed tray menu window must be destroyed');
  trays.at(-1).emit('right-click', {}, { x: 100, y: 700, width: 16, height: 16 });
  assert.notEqual(manager.menuWindow, menuWin, 'right-click after crash must recreate menuWindow');

  manager.setQuitting(true);
});

function loadMainIndexInVm({ failDbInit = false } = {}) {
  const indexPath = require.resolve('../.test-build/main/index.js');
  const source = fs.readFileSync(indexPath, 'utf8');
  const appEmitter = new EventEmitter();
  const windows = [];
  const ipcHandlers = new Map();
  let trayInits = 0;
  let traySetMainCalls = 0;
  let quitCalls = 0;
  let resolveDb = null;
  let rejectDb = null;
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-index-lifecycle-'));

  const fakeApp = Object.assign(appEmitter, {
    isPackaged: false,
    setName() {},
    setAppUserModelId() {},
    getPath: () => tmpDir,
    getAppPath: () => path.resolve(__dirname, '..'),
    requestSingleInstanceLock: () => true,
    quit: () => { quitCalls += 1; },
    whenReady: () => Promise.resolve(),
  });
  class FakeBrowserWindow extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
      this.visible = false;
      this.minimized = false;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        crashed: false,
        destroyed: false,
        isDestroyed: () => this.webContents.destroyed,
        isCrashed: () => this.webContents.crashed,
        reload: () => { this.webContents.crashed = false; },
        setZoomFactor() { if (this.destroyed) throw new Error('Object has been destroyed'); },
        setWindowOpenHandler() {},
        send() {},
        navigationHistory: { clear() {} },
      });
      this.contentView = { addChildView() {}, removeChildView() {} };
      windows.push(this);
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { if (this.destroyed) throw new TypeError('Object has been destroyed'); return this.minimized; }
    isVisible() { return this.visible; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() {}
    restore() { this.minimized = false; }
    setAppDetails() {}
    getContentBounds() { return { x: 0, y: 0, width: 1280, height: 820 }; }
    destroy() {
      this.destroyed = true;
      this.webContents.destroyed = true;
      this.emit('closed');
    }
    close() {
      this.destroyed = true;
      this.webContents.destroyed = true;
      this.emit('closed');
    }
    loadFile() { return Promise.resolve(); }
  }
  const fakeIpcMain = Object.assign(new EventEmitter(), {
    handle: (ch, fn) => {
      if (ipcHandlers.has(ch)) throw new Error(`Attempted to register a second handler for '${ch}'`);
      ipcHandlers.set(ch, fn);
    },
    removeHandler: (ch) => ipcHandlers.delete(ch),
  });
  const stubs = {
    electron: { app: fakeApp, ipcMain: fakeIpcMain, BrowserWindow: FakeBrowserWindow, nativeTheme: {}, powerMonitor: undefined },
    './database': {
      AppDatabase: class {
        init() {
          if (failDbInit) return new Promise((_, rej) => { rejectDb = rej; });
          return new Promise((res) => { resolveDb = res; });
        }
        syncCodexQuotaAccounts() { return Promise.resolve(); }
        runQuotaSweep(fn) {
          ipcHandlers.set('__test:runQuotaSweepCalled', (ipcHandlers.get('__test:runQuotaSweepCalled') || 0) + 1);
          return fn();
        }
        getQuotaAccounts() { return [{ id: 1, provider: 'codex', name: 'codex@example.com' }]; }
        getDashboardSummary() { return {}; }
      },
    },
    './notification': { NotificationService: class { start() {} stop() {} }, registerWindowsNotificationIdentity() {} },
    './tray': {
      TrayManager: class {
        init() { trayInits += 1; }
        setMainWindow() { traySetMainCalls += 1; }
        setQuitting() {}
      },
    },
    './tray-panel': { TrayPanelService: class { dispose() {} setMainWindow() {} } },
    './ipc': {
      registerIpcHandlers: () => {
        fakeIpcMain.handle('window:close', () => {});
      },
    },
    './omniroute-service': { startOmniRouteOnAppLaunch() {} },
    './omniroute-monitor': { startOmniRouteCallMonitor() {}, stopOmniRouteCallMonitor() {}, getCachedRecentCalls: () => [] },
    './omniroute-server-logs': { startOmniRouteServerLogMonitor() {}, stopOmniRouteServerLogMonitor() {} },
    './startup-splash': { showStartupSplash: async () => {} },
    './mouse-navigation': { registerMouseNavigation() {} },
    './commandcode-session': { CommandCodeSessionService: class {}, verifyBrowserSession: async () => ({}) },
    './browser-session-storage': { loadBrowserBindings: async () => ({}), saveBrowserBindings: async () => {} },
    './browser-session-bridge': { startBrowserSessionBridge: async () => ({ close() {} }) },
    './quota-checker': { checkAccountQuota: async () => ({}) },
    './cockpit-control': { readCockpitControlSnapshot: async () => null, requestCockpitRefresh: async () => ({ success: false }) },
    './cockpit-client': { openCockpitTools: async () => ({ success: false }) },
    './quota-polling': { QuotaPollingService: class { dispose() {} } },
    './card-vault': { CardVaultService: class { handleSecurityLifecycleEvent() {} completePhoneSetup() {} } },
    './card-vault-phone': { createPhonePairingCoordinator: () => ({}) },
    './phone-approval': { createPhoneApprovalService: () => ({ setPairingCompletionHandler() {}, dispose() {} }) },
    './card-vault-phone-network': { resolvePhoneNetwork: async () => ({ state: 'HTTPS_NOT_READY', origin: null }) },
    './card-vault-phone-http': { loadDistPhoneAssets: () => ({}), startPhoneBridge: async () => ({ port: 51890, close: async () => {} }) },
    './quota-account-check': { checkAllStoredQuotaAccounts: async () => [], checkStoredQuotaAccount: async () => ({}) },
    './account-lookup': { lookupSavedChatGPTAccount: async () => null },
    './tray-panel-snapshot': { createTrayPanelSnapshot: () => ({}) },
    './cockpit-display': { startCockpitDisplayPublisher: () => ({ dispose: async () => {} }) },
    './omniroute-auto-heal': { createOmniRouteAutoHealer: () => ({ runNow: async () => {}, notifyActivity() {}, stop() {} }) },
  };
  const fakeProcess = Object.assign(new EventEmitter(), {
    env: {},
    platform: 'win32',
    execPath: 'electron.exe',
    stdout: Object.assign(new EventEmitter(), { writable: true }),
    stderr: new EventEmitter(),
  });
  const virtualDirname = path.resolve(__dirname, '../.test-build/main');
  const mod = { exports: {} };
  vm.runInNewContext(source, {
    module: mod,
    exports: mod.exports,
    __dirname: virtualDirname,
    __filename: path.join(virtualDirname, 'index.js'),
    console,
    performance,
    URL,
    setTimeout, clearTimeout, setInterval, clearInterval,
    process: fakeProcess,
    require: (id) => {
      if (stubs[id]) return stubs[id];
      if (id.startsWith('.')) return require(path.resolve(path.dirname(indexPath), id));
      return require(id);
    },
  });

  return {
    appEmitter,
    windows,
    getTrayInits: () => trayInits,
    getTraySetMainCalls: () => traySetMainCalls,
    getQuitCalls: () => quitCalls,
    getSweepCalls: () => ipcHandlers.get('__test:runQuotaSweepCalled') || 0,
    resolveDb: () => resolveDb?.(),
    rejectDb: (err) => rejectDb?.(err),
    cleanup: () => {
      appEmitter.emit('before-quit');
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('main index handles early window close during async startup and recreates window on second-instance without duplicate tray', async (context) => {
  const vmApp = loadMainIndexInVm();
  context.after(vmApp.cleanup);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(vmApp.windows.length, 1);

  // Close initial window before db.init() resolves
  vmApp.windows[0].close();
  vmApp.resolveDb();
  await new Promise((r) => setTimeout(r, 30));

  // Second instance arrives while mainWindow === null -> must recreate cleanly
  vmApp.appEmitter.emit('second-instance');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(vmApp.windows.length, 2, 'second-instance must recreate mainWindow when previous window closed');
  assert.equal(vmApp.windows[1].isVisible(), true);
  assert.equal(vmApp.getTrayInits(), 1, 'tray icon must be created once');

  // Simulate another close + second-instance after trayManager initialized
  vmApp.windows[1].close();
  vmApp.appEmitter.emit('second-instance');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(vmApp.windows.length, 3);
  assert.equal(vmApp.getTraySetMainCalls(), 1, 'existing TrayManager must rebind to recreated window');
});

test('main index catches startup db failure without unhandledRejection and quits cleanly', async (context) => {
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  const vmApp = loadMainIndexInVm({ failDbInit: true });
  context.after(() => {
    process.off('unhandledRejection', onUnhandled);
    vmApp.cleanup();
  });

  await new Promise((r) => setTimeout(r, 20));
  vmApp.rejectDb(new Error('DB_CORRUPT'));
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(unhandled.length, 0, 'startup failures must be caught cleanly');
  assert.equal(vmApp.getQuitCalls(), 1, 'failed initial boot must quit instead of holding single-instance lock');
});

test('main index uses runQuotaSweep for startup Codex check and quits on window-all-closed without trayManager', async (context) => {
  const vmApp = loadMainIndexInVm();
  context.after(vmApp.cleanup);
  await new Promise((r) => setTimeout(r, 20));
  vmApp.resolveDb();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(vmApp.getSweepCalls(), 1, 'startup Codex sweep must run inside db.runQuotaSweep');

  const earlyCloseApp = loadMainIndexInVm();
  context.after(earlyCloseApp.cleanup);
  await new Promise((r) => setTimeout(r, 20));
  earlyCloseApp.windows[0].close();
  earlyCloseApp.appEmitter.emit('window-all-closed');
  assert.equal(earlyCloseApp.getQuitCalls(), 1, 'window-all-closed before trayManager initialization must quit Electron');
});
