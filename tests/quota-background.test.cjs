const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

async function startBackgroundApplication(context, savedInterval = 300) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-quota-background-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  if (savedInterval !== null) fs.writeFileSync(path.join(directory, 'quota-polling.json'), JSON.stringify({ intervalSeconds: savedInterval }));
  const timers = new Map();
  const state = { now: 0, nextId: 0, controller: null, notifyFlags: [], cockpitChecks: 0, omniRouteLaunches: 0 };
  const writes = [];
  const events = [];
  const accounts = ['commandcode', 'opencode', 'codex'].map((provider, index) => ({
    id: index + 1, provider, name: provider, createdAt: 0, updatedAt: 0,
  }));
  const requestQuota = async () => {
    if (state.requestGate) await state.requestGate();
    return { checkedAt: state.now, status: 'OK' };
  };
  const database = {
    init: async () => {}, syncCodexQuotaAccounts: async () => {},
    getQuotaAccounts: (provider, pagination) => accounts.filter(account => !provider || account.provider === provider)
      .slice(pagination?.offset ?? 0, (pagination?.offset ?? 0) + (pagination?.limit ?? 50)),
    getQuotaAccountById: id => accounts.find(account => account.id === id),
    updateQuotaResult: (id, _status, _snapshot, notify) => { writes.push(id); state.notifyFlags.push(notify); return true; },
    checkCodexQuotaAccount: requestQuota,
  };
  const app = new EventEmitter();
  Object.assign(app, {
    setName: () => {}, setAppUserModelId: () => {}, getPath: () => directory, getAppPath: () => directory, requestSingleInstanceLock: () => true,
    whenReady: () => ({ then: callback => { state.ready = callback(); } }),
  });
  class Window extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        setZoomFactor: () => {}, setWindowOpenHandler: () => {},
        send: channel => events.push(channel), navigationHistory: { clear: () => {} },
      });
    }
    isDestroyed() { return false; }
    setAppDetails() {}
    isVisible() { return false; }
    show() {}
    async loadFile() {}
  }
  const noop = () => {};
  const imports = {
    electron: { app, BrowserWindow: Window, nativeTheme: {} },
    './database': { AppDatabase: function () { return database; } },
    './notification': { NotificationService: class { start() {} stop() {} }, registerWindowsNotificationIdentity: noop },
    './tray': { TrayManager: class { init() {} setQuitting() {} } },
    './tray-panel': { TrayPanelService: class { dispose() {} } },
    './ipc': { registerIpcHandlers: (...args) => { state.controller = args[6]; } },
    './omniroute-service': {
      ensureOmniRouteServer: async () => ({ success: true }),
      startOmniRouteOnAppLaunch: () => { state.omniRouteLaunches += 1; },
    },
    './omniroute-monitor': { startOmniRouteCallMonitor: noop, stopOmniRouteCallMonitor: noop },
    './omniroute-server-logs': { startOmniRouteServerLogMonitor: noop, stopOmniRouteServerLogMonitor: noop },
    './startup-splash': { showStartupSplash: async () => {} },
    './mouse-navigation': { registerMouseNavigation: noop },
    './commandcode-session': { CommandCodeSessionService: class {} },
    './browser-session-storage': {},
    './browser-session-bridge': { startBrowserSessionBridge: async () => ({ close() {} }) },
    './quota-checker': { checkAccountQuota: requestQuota },
    './cockpit-control': { requestCockpitRefresh: async () => {
      state.cockpitChecks++;
      if (state.cockpitGate) await state.cockpitGate();
      return { success: !state.cockpitFailure, message: 'Fixture refresh result' };
    } },
    './card-vault': { CardVaultService: class { handleSecurityLifecycleEvent() {} } },
    './card-vault-phone': { createPhonePairingCoordinator: () => ({ dispose() {} }) },
    './phone-approval': { createPhoneApprovalService: () => ({ setPairingCompletionHandler() {}, dispose() {} }) },
    './card-vault-phone-network': { resolvePhoneNetwork: async () => ({ state: 'NETWORK_SETUP_REQUIRED', origin: null }) },
    './card-vault-phone-http': { loadDistPhoneAssets: () => ({}), startPhoneBridge: async () => { throw new Error('Quota fixtures must not start the phone bridge'); } },
  };
  const compiled = new Map();
  const clock = {
    setInterval: (callback, delay) => { const id = ++state.nextId; timers.set(id, { callback, delay, next: state.now + delay }); return id; },
    clearInterval: id => timers.delete(id), setTimeout: noop, clearTimeout: noop,
  };
  const load = filename => {
    if (compiled.has(filename)) return compiled.get(filename).exports;
    const module = { exports: {} };
    compiled.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(source, {
      ...clock, module, exports: module.exports, __dirname: path.dirname(filename), console, performance, URL,
      process: { env: {}, platform: 'win32', stdout: { on() {} }, stderr: { on() {} }, on() {} },
      require: name => {
        if (['node:http', 'http', 'node:https', 'https'].includes(name)) throw new Error('Quota fixtures must not open real network servers');
        return imports[name] ?? (name.startsWith('.') ? load(path.resolve(path.dirname(filename), name + '.ts')) : require(name));
      },
    }, { filename });
    return module.exports;
  };
  load(path.resolve(__dirname, '../src/main/index.ts'));
  await state.ready;
  await new Promise(resolve => setImmediate(resolve));
  writes.length = 0;
  state.notifyFlags.length = 0;
  const advance = async milliseconds => {
    const target = state.now + milliseconds;
    while (true) {
      const next = [...timers.values()].filter(timer => timer.next <= target).sort((left, right) => left.next - right.next)[0];
      if (!next) break;
      state.now = next.next;
      next.next += next.delay;
      next.callback();
      await new Promise(resolve => setImmediate(resolve));
    }
    state.now = target;
  };
  return { advance, writes, state, app, events, directory };
}

test('the saved five-minute quota schedule checks every provider while the renderer is hidden', async context => {
  const application = await startBackgroundApplication(context);
  assert.equal(application.state.omniRouteLaunches, 1, 'app startup must warm OmniRoute without waiting for the tab');
  await application.advance(299999);
  assert.deepEqual(application.writes, []);
  await application.advance(1);
  assert.deepEqual(application.writes, [1, 2, 3], 'Command Code, OpenCode and Codex must all refresh after five minutes without renderer timers');
  assert.deepEqual(application.state.notifyFlags, [true, true, true], 'only the background schedule opts into Windows notifications');
  assert.ok(application.events.includes('quota:browser-updated'), 'completed checks publish fresh results to the renderer');
  assert.equal(application.state.cockpitChecks, 1, 'Cockpit quota must use the same background schedule');
  assert.ok(application.events.includes('cockpit:changed'));
});

test('changing the background interval cannot overlap a pending batch and later ticks still run', async context => {
  const application = await startBackgroundApplication(context);
  const gate = {};
  application.state.requestGate = () => new Promise(resolve => { gate.resolve = resolve; });
  await application.advance(300000);
  application.state.controller.setInterval(30);
  await application.advance(90000);
  assert.deepEqual(application.writes, [], 'another batch cannot overtake the pending first account');
  application.state.requestGate = null;
  gate.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(application.writes, [1, 2, 3]);
  await application.advance(30000);
  assert.deepEqual(application.writes, [1, 2, 3, 1, 2, 3]);
});

test('turning automatic checks off persists the setting and app exit clears the timer', async context => {
  const application = await startBackgroundApplication(context);
  application.state.controller.setInterval(0);
  await application.advance(900000);
  assert.deepEqual(application.writes, []);
  assert.equal(application.state.cockpitChecks, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(application.directory, 'quota-polling.json'))).intervalSeconds, 0);
  application.state.controller.setInterval(30);
  application.app.emit('before-quit');
  await application.advance(30000);
  assert.deepEqual(application.writes, []);
});

test('a pending Cockpit check cannot overlap and does not block Anca results', async context => {
  const application = await startBackgroundApplication(context, 30);
  const gate = Promise.withResolvers();
  application.state.cockpitGate = () => gate.promise;
  await application.advance(90000);
  assert.equal(application.state.cockpitChecks, 1);
  assert.deepEqual(application.writes, [1, 2, 3]);
  assert.ok(application.events.includes('quota:browser-updated'));
  application.state.cockpitGate = null;
  gate.resolve();
  await new Promise(resolve => setImmediate(resolve));
  await application.advance(30000);
  assert.equal(application.state.cockpitChecks, 2);
});

test('reloading the renderer cannot postpone a saved schedule or overwrite it with an old preference', async context => {
  const application = await startBackgroundApplication(context);
  await application.advance(240000);
  assert.equal(application.state.controller.getInterval(60), 300);
  application.state.controller.setInterval(300);
  await application.advance(60000);
  assert.deepEqual(application.writes, [1, 2, 3]);
});

test('the old renderer preference is migrated once, including an explicitly disabled schedule', async context => {
  const application = await startBackgroundApplication(context, null);
  await application.advance(90000);
  assert.deepEqual(application.writes, [], 'a slow renderer must not activate checks before its disabled preference is migrated');
  assert.equal(application.state.controller.getInterval(0), 0);
  assert.equal(application.state.controller.getInterval(300), 0);
  await application.advance(900000);
  assert.deepEqual(application.writes, []);
});

test('migrating the default one-minute preference activates its first background check', async context => {
  const application = await startBackgroundApplication(context, null);
  assert.equal(application.state.controller.getInterval(60), 60);
  await application.advance(60000);
  assert.deepEqual(application.writes, [1, 2, 3]);
});
