const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function deferredGate(order, name) {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return {
    start: () => { order.push(`${name}:start`); return promise.then(() => { order.push(`${name}:done`); }); },
    release,
  };
}

async function startApplication(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-startup-order-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const order = [];
  const state = {};
  const phoneNetwork = deferredGate(order, 'phone-network');
  const phoneBridge = deferredGate(order, 'phone-bridge');
  const database = {
    init: async () => { order.push('db:init'); },
    syncCodexQuotaAccounts: async () => {},
    getQuotaAccounts: () => [],
    getDashboardSummary: () => ({}),
  };
  const app = new EventEmitter();
  Object.assign(app, {
    setName: () => {}, setAppUserModelId: () => {}, getPath: () => directory, getAppPath: () => directory,
    requestSingleInstanceLock: () => true,
    whenReady: () => ({ then: callback => { state.ready = callback(); } }),
  });
  class Window extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        setZoomFactor: () => {}, setWindowOpenHandler: () => {},
        send: () => {}, navigationHistory: { clear: () => {} },
      });
    }
    isDestroyed() { return false; }
    setAppDetails() {}
    isVisible() { return false; }
    show() { order.push('window:show'); }
    async loadFile() { order.push('renderer:load'); }
  }
  const noop = () => {};
  const imports = {
    electron: { app, BrowserWindow: Window, nativeTheme: {}, powerMonitor: undefined },
    './database': { AppDatabase: function () { return database; } },
    './notification': { NotificationService: class { start() {} stop() {} }, registerWindowsNotificationIdentity: noop },
    './tray': { TrayManager: class { init() { order.push('tray:init'); } setQuitting() {} } },
    './tray-panel': { TrayPanelService: class { dispose() {} } },
    './ipc': { registerIpcHandlers: () => { order.push('ipc:registered'); } },
    './omniroute-service': { ensureOmniRouteServer: async () => ({ success: true }), startOmniRouteOnAppLaunch: noop },
    './omniroute-monitor': { startOmniRouteCallMonitor: noop, stopOmniRouteCallMonitor: noop },
    './omniroute-server-logs': { startOmniRouteServerLogMonitor: noop, stopOmniRouteServerLogMonitor: noop },
    './startup-splash': { showStartupSplash: async () => { order.push('splash:shown'); } },
    './mouse-navigation': { registerMouseNavigation: noop },
    './commandcode-session': { CommandCodeSessionService: class {}, verifyBrowserSession: async () => ({}) },
    './browser-session-storage': { loadBrowserBindings: async () => ({}), saveBrowserBindings: async () => {} },
    './browser-session-bridge': { startBrowserSessionBridge: async () => ({ close() {} }) },
    './quota-checker': { checkAccountQuota: async () => ({ status: 'OK' }) },
    './cockpit-control': { requestCockpitRefresh: async () => ({ success: true }), readCockpitControlSnapshot: async () => ({}) },
    './cockpit-client': { openCockpitTools: async () => ({ success: true }) },
    './quota-polling': { QuotaPollingService: class { dispose() {} } },
    './card-vault': { CardVaultService: class { handleSecurityLifecycleEvent() {} completePhoneSetup() {} } },
    './card-vault-phone': { createPhonePairingCoordinator: () => ({}) },
    './phone-approval': { createPhoneApprovalService: () => ({ setPairingCompletionHandler() {}, dispose() {} }) },
    './card-vault-phone-network': { resolvePhoneNetwork: async () => { await phoneNetwork.start(); return { state: 'READY', origin: 'https://anca-test.ts.net' }; } },
    './card-vault-phone-http': {
      loadDistPhoneAssets: () => { order.push('phone-assets:read'); return {}; },
      startPhoneBridge: async () => { await phoneBridge.start(); return { port: 51890, close: async () => {} }; },
    },
    './quota-account-check': { checkAllStoredQuotaAccounts: async () => [], checkStoredQuotaAccount: async () => ({}) },
    './account-lookup': { lookupSavedChatGPTAccount: async () => null },
  };
  const compiled = new Map();
  const load = filename => {
    if (compiled.has(filename)) return compiled.get(filename).exports;
    const module = { exports: {} };
    compiled.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(source, {
      module, exports: module.exports, __dirname: path.dirname(filename), console,
      performance: { now: () => Date.now() }, URL,
      setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
      process: { env: {}, platform: 'win32', stdout: { on() {}, writable: true }, stderr: { on() {} }, on() {} },
      require: name => {
        if (['node:http', 'http', 'node:https', 'https', 'node:net'].includes(name)) throw new Error('Startup fixtures must not open real sockets');
        return imports[name] ?? (name.startsWith('.') ? load(path.resolve(path.dirname(filename), name + '.ts')) : require(name));
      },
    }, { filename });
    return module.exports;
  };
  load(path.resolve(__dirname, '../src/main/index.ts'));
  return { order, state, phoneNetwork, phoneBridge };
}

const waitForOrder = async (order, entry, timeoutMs = 500) => {
  const deadline = Date.now() + timeoutMs;
  while (!order.includes(entry)) {
    if (Date.now() > deadline) return false;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return true;
};

test('the renderer content loads before the optional phone bridge finishes starting', async context => {
  const application = await startApplication(context);
  try {
    application.phoneNetwork.release();
    const loaded = await waitForOrder(application.order, 'renderer:load');
    assert.ok(loaded, `renderer must not wait for the phone bridge (order: ${application.order.join(' > ')})`);
    assert.ok(application.order.includes('phone-bridge:start'), 'the phone bridge still starts in the background');
    assert.equal(application.order.includes('phone-bridge:done'), false, 'the bridge gate is still closed');

    const index = entry => application.order.indexOf(entry);
    assert.ok(index('renderer:load') < index('phone-assets:read'), 'phone asset reads must not delay navigation');
    assert.ok(index('renderer:load') < index('tray:init'), 'the tray must not delay the renderer content');
    assert.ok(index('splash:shown') < index('db:init'), 'the splash must appear before database work');
    assert.ok(index('db:init') < index('ipc:registered'), 'the database must be initialized before IPC registration');
    assert.ok(index('ipc:registered') < index('renderer:load'), 'IPC must be ready before the renderer requests data');
  } finally {
    application.phoneNetwork.release();
    application.phoneBridge.release();
  }
});

test('the splash is dismissed before the slow optional services complete', async context => {
  const application = await startApplication(context);
  try {
    application.phoneNetwork.release();
    assert.ok(await waitForOrder(application.order, 'renderer:load'), `renderer must load first (order: ${application.order.join(' > ')})`);
    application.phoneBridge.release();
    assert.ok(await waitForOrder(application.order, 'tray:init'), 'the tray still initializes after the content load');
    assert.ok(application.order.indexOf('renderer:load') < application.order.indexOf('tray:init'));
    assert.ok(application.order.indexOf('renderer:load') < application.order.indexOf('phone-bridge:done'));
  } finally {
    application.phoneNetwork.release();
    application.phoneBridge.release();
  }
});
