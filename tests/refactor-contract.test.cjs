const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const manifest = require('./refactor-contract-manifest.json');

test('IPC registration order and channel set match the refactor contract', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const channels = [];
  const listeners = new Map();
  const app = new EventEmitter();
  app.getPath = () => path.join(__dirname, '.tmp-contract');
  const mainWindow = new EventEmitter();
  mainWindow.isDestroyed = () => false;
  mainWindow.webContents = { mainFrame: { url: 'file:///anca/index.html' }, send: () => {} };
  let minimizeCalls = 0;
  mainWindow.minimize = () => { minimizeCalls += 1; };
  const database = {
    syncFromOmniRoute: async () => ({ success: true }),
    syncCockpitInventory: () => ({ success: true }),
    syncCodexQuotaAccounts: async () => ({ success: true, count: 0 }),
  };
  const imports = {
    electron: {
      app,
      ipcMain: { handle: (channel, listener) => { channels.push(channel); listeners.set(channel, listener); } },
      BrowserWindow: class {},
      dialog: {},
      shell: {},
    },
    './account-sync': require('../.test-build/main/account-sync.js'),
    './account-sync-schedule': require('../.test-build/main/account-sync-schedule.js'),
    './cockpit-client': { readCockpitAccounts: async () => ({ accounts: [], warnings: [], codexReadable: true }) },
    './omniroute-client': { OmniRouteClient: class { async getConnections() { return []; } } },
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
  const loaded = { exports: {} };
  vm.runInNewContext(compiled, {
    module: loaded,
    exports: loaded.exports,
    console,
    require: name => imports[name] ?? (name.startsWith('.') ? {} : require(name)),
  });
  loaded.exports.registerIpcHandlers(database, {}, mainWindow, undefined, undefined, undefined, undefined, {});
  context.after(() => mainWindow.emit('closed'));
  assert.deepEqual(channels, manifest.ipcChannels);

  const { IPC_CHANNELS } = require('../.test-build/shared/ipc-events.js');
  const minimize = listeners.get(IPC_CHANNELS.WINDOW_MINIMIZE);
  assert.equal(typeof minimize, 'function');
  assert.throws(
    () => minimize({ sender: {}, senderFrame: null }),
    /untrusted renderer/
  );
  assert.equal(minimizeCalls, 0);
  await minimize({
    sender: mainWindow.webContents,
    senderFrame: mainWindow.webContents.mainFrame,
  });
  assert.equal(minimizeCalls, 1);
});

test('preload surface and AppDatabase public methods keep the refactor contract', () => {
  const preloadSource = fs.readFileSync(path.join(__dirname, '../src/preload/index.ts'), 'utf8');
  const apiBlock = preloadSource.split('const api: IElectronAPI = {')[1].split('\n};')[0];
  const preloadApi = [...apiBlock.matchAll(/^  ([A-Za-z_$][\w$]*):/gm)].map(match => match[1]);
  assert.deepEqual(preloadApi, manifest.preloadApi);

  const { AppDatabase } = require('../.test-build/main/database.js');
  for (const method of manifest.databasePublicMethods) {
    assert.equal(typeof AppDatabase.prototype[method], 'function', `missing AppDatabase.${method}`);
  }
});

test('fixture roots and direct database access stay known to the refactor', () => {
  const fixtureRoots = new Set();
  for (const fixture of manifest.tests.fixtureFiles) {
    const source = fs.readFileSync(path.join(__dirname, fixture), 'utf8');
    for (const match of source.matchAll(/src\/renderer\/[A-Za-z0-9_./-]+\.tsx/g)) fixtureRoots.add(match[0]);
  }
  assert.deepEqual([...fixtureRoots].sort(), manifest.tests.fixtureRendererRoots);

  const directAccess = [];
  for (const file of manifest.tests.testFiles) {
    fs.readFileSync(path.join(__dirname, file), 'utf8').split('\n').forEach((line, index) => {
      if (/\bdatabase\.(?:db|dbPath)\b/.test(line)) directAccess.push(`${file}:${index + 1}`);
    });
  }
  assert.deepEqual(directAccess, manifest.tests.directDatabaseAccess.map(entry => entry.split(':').slice(0, 2).join(':')));
});
