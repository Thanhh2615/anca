const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

test('midnight and manual sync share the background pipeline without opening UI; expiry sync reads only Cockpit', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-sync-runtime-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date(2026, 9, 21, 23, 59, 59) });
  const handlers = new Map();
  const events = [];
  const calls = { omni: 0, cockpit: 0, plan: 0 };
  const source = { codexReadable: true };
  const app = new EventEmitter();
  app.getPath = () => directory;
  const mainWindow = new EventEmitter();
  mainWindow.isDestroyed = () => false;
  mainWindow.webContents = { mainFrame: { url: 'file:///anca/index.html' }, send: channel => events.push(channel) };
  const result = { success: true, antigravityCount: 0, codexCount: 1, totalAntigravityFound: 0, totalCodexFound: 1 };
  const database = {
    syncFromOmniRoute: async () => { calls.omni++; return result; },
    syncCockpitInventory: () => { calls.cockpit++; return result; },
    syncCodexQuotaAccounts: async () => ({ success: true, count: 1 }),
  };
  const imports = {
    electron: { app, ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } },
    './account-sync': require('../.test-build/main/account-sync.js'),
    './account-sync-schedule': require('../.test-build/main/account-sync-schedule.js'),
    './cockpit-client': { readCockpitAccounts: async () => ({ accounts: [], warnings: [], codexReadable: source.codexReadable }) },
    './omniroute-client': { OmniRouteClient: class { async getConnections() { calls.plan++; return []; } } },
    './omniroute-startup-status': require('../.test-build/main/omniroute-startup-status.js'),
    './cockpit-watch': { watchCockpitChanges: () => () => {} },
    './trusted-renderer': { isTrustedRendererUrl: () => true },
    './ipc-validation': require('../.test-build/main/ipc-validation.js'),
    './ipc/integration-core-handlers': require('../.test-build/main/ipc/integration-core-handlers.js'),
    './ipc/account-handlers': require('../.test-build/main/ipc/account-handlers.js'),
    './ipc/card-handlers': require('../.test-build/main/ipc/card-handlers.js'),
    './ipc/vault-handlers': require('../.test-build/main/ipc/vault-handlers.js'),
    './ipc/bin-handlers': require('../.test-build/main/ipc/bin-handlers.js'),
    './ipc/system-data-handlers': require('../.test-build/main/ipc/system-data-handlers.js'),
    './ipc/integration-tools-handlers': require('../.test-build/main/ipc/integration-tools-handlers.js'),
    './ipc/system-app-handlers': require('../.test-build/main/ipc/system-app-handlers.js'),
    './ipc/quota-handlers': require('../.test-build/main/ipc/quota-handlers.js'),
    './ipc/window-handlers': require('../.test-build/main/ipc/window-handlers.js'),
    './pi-workers': require('../.test-build/main/pi-workers.js'),
    '../shared/ipc-events': require('../.test-build/shared/ipc-events.js'),
  };
  const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/ipc.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports, console,
    require: name => imports[name] ?? (name.startsWith('.') ? {} : require(name)),
  });
  module.exports.registerIpcHandlers(database, {}, mainWindow, undefined, undefined, undefined, undefined, {});
  context.after(() => mainWindow.emit('closed'));
  context.mock.timers.tick(1000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, { omni: 1, cockpit: 1, plan: 1 });
  assert.deepEqual(events, ['cockpit:changed'], 'the automatic path only invalidates data; it must not request a modal or notification');
  const event = { sender: mainWindow.webContents, senderFrame: mainWindow.webContents.mainFrame };
  await handlers.get('app:sync-account-sources')(event);
  assert.deepEqual(calls, { omni: 2, cockpit: 2, plan: 2 }, 'manual sync remains available on the same day');
  await handlers.get('cockpit:sync-expiry')(event);
  assert.deepEqual(calls, { omni: 2, cockpit: 3, plan: 2 }, 'the Codex expiry action must not call OmniRoute');
  source.codexReadable = false;
  const unreadable = await handlers.get('cockpit:sync-expiry')(event);
  assert.equal(unreadable.success, false);
  assert.match(unreadable.error, /Không đọc được danh sách Codex/);
  assert.throws(() => handlers.get('cockpit:sync-expiry')(event, { root: directory }));
  app.emit('before-quit');
  context.mock.timers.tick(86400000);
  assert.deepEqual(calls, { omni: 2, cockpit: 4, plan: 2 });
});
