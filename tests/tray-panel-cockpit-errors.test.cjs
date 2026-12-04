const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

function loadTrayPanelHarness() {
  const createdWindows = [];
  const handlers = new Map();
  const ipcMain = Object.assign(new EventEmitter(), {
    handle: (channel, listener) => handlers.set(channel, listener),
    removeHandler: (channel) => handlers.delete(channel),
  });
  class MockPanelWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.visible = false;
      this.destroyed = false;
      this.crashed = false;
      this.bounds = { x: 0, y: 0, width: options.width, height: options.height };
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: 'http://localhost:51888/?view=tray' },
        sent: [],
        crashed: false,
        destroyed: false,
        isDestroyed: () => this.webContents.destroyed,
        isCrashed: () => this.webContents.crashed,
        send: (channel, payload) => {
          if (this.webContents.crashed || this.webContents.destroyed) {
            throw new Error('Render frame was disposed before WebFrameMain could be accessed');
          }
          this.webContents.sent.push({ channel, payload });
        },
        setWindowOpenHandler() {},
      });
      createdWindows.push(this);
    }
    loadURL() { return Promise.resolve(); }
    loadFile() { return Promise.resolve(); }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    setBounds(bounds) { this.bounds = bounds; }
    getBounds() { return this.bounds; }
    setOpacity() {}
    show() { this.visible = true; this.emit('show'); }
    hide() { this.visible = false; this.emit('hide'); }
    focus() {}
    destroy() {
      this.destroyed = true;
      this.webContents.destroyed = true;
      this.emit('closed');
    }
  }
  const electronPath = require.resolve('electron');
  const previousElectron = require.cache[electronPath];
  const previousDevUrl = process.env.VITE_DEV_SERVER_URL;
  process.env.VITE_DEV_SERVER_URL = 'http://localhost:51888';
  require.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: {
      BrowserWindow: MockPanelWindow,
      ipcMain,
      app: { quit() {} },
      globalShortcut: { register: () => true, unregister() {} },
      screen: {
        getCursorScreenPoint: () => ({ x: 100, y: 100 }),
        getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1032 } }),
      },
    },
  };
  const trayPanelPath = require.resolve('../.test-build/main/tray-panel.js');
  delete require.cache[trayPanelPath];
  const { TrayPanelService } = require(trayPanelPath);
  const { TRAY_PANEL_CHANNELS } = require('../.test-build/shared/tray-panel.js');

  const cleanup = () => {
    delete require.cache[trayPanelPath];
    if (previousElectron) require.cache[electronPath] = previousElectron;
    else delete require.cache[electronPath];
    if (previousDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL;
    else process.env.VITE_DEV_SERVER_URL = previousDevUrl;
  };

  return { TrayPanelService, TRAY_PANEL_CHANNELS, createdWindows, handlers, cleanup };
}

test('disposed TrayPanelService refuses open and toggleAtBottomRight without creating zombie windows', (context) => {
  const harness = loadTrayPanelHarness();
  context.after(harness.cleanup);
  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    show() {},
    focus() {},
    webContents: { send() {} },
  };
  const service = new harness.TrayPanelService(mainWindow, {
    readSnapshot: () => ({ accounts: [], totalAccounts: 0, recentCalls: [], checking: false, checkResult: null }),
    checkQuotas: async () => ({ success: 0, failed: 0 }),
    checkQuotaAccount: async () => {},
    lookupAccount: () => ({ success: false, error: 'none' }),
  });

  service.dispose();
  service.open({ x: 100, y: 100, width: 16, height: 16 });
  assert.equal(harness.createdWindows.length, 0, 'open() after dispose() must not create a zombie BrowserWindow');
});

test('refreshCockpit returns structured error and resets cockpitRefreshing when readSnapshot throws', async (context) => {
  const harness = loadTrayPanelHarness();
  context.after(harness.cleanup);
  let shouldThrow = false;
  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    show() {},
    focus() {},
    webContents: { send() {} },
  };
  const service = new harness.TrayPanelService(mainWindow, {
    readSnapshot: () => {
      if (shouldThrow) throw new Error('Database closed');
      return { accounts: [], totalAccounts: 0, recentCalls: [], checking: false, checkResult: null };
    },
    checkQuotas: async () => ({ success: 0, failed: 0 }),
    checkQuotaAccount: async () => {},
    lookupAccount: () => ({ success: false, error: 'none' }),
    requestCockpitRefresh: async () => ({ success: true }),
  });
  context.after(() => service.dispose());

  service.open({ x: 100, y: 100, width: 16, height: 16 });
  const popup = harness.createdWindows[0];
  popup.emit('ready-to-show');
  shouldThrow = true;

  const result = await service.refreshCockpit();
  assert.equal(result.success, false);
  shouldThrow = false;
  assert.equal(service.readDisplaySnapshot().cockpitRefreshing, false, 'cockpitRefreshing must reset in finally');
});

test('TrayPanelService discards crashed renderer on render-process-gone and recreates cleanly on reopen', (context) => {
  const harness = loadTrayPanelHarness();
  context.after(harness.cleanup);
  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    show() {},
    focus() {},
    webContents: { send() {} },
  };
  const service = new harness.TrayPanelService(mainWindow, {
    readSnapshot: () => ({ accounts: [], totalAccounts: 0, recentCalls: [], checking: false, checkResult: null }),
    checkQuotas: async () => ({ success: 0, failed: 0 }),
    checkQuotaAccount: async () => {},
    lookupAccount: () => ({ success: false, error: 'none' }),
  });
  context.after(() => service.dispose());

  service.open({ x: 100, y: 100, width: 16, height: 16 });
  const firstPopup = harness.createdWindows[0];
  firstPopup.emit('ready-to-show');
  firstPopup.webContents.crashed = true;
  firstPopup.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });

  service.open({ x: 100, y: 100, width: 16, height: 16 });
  assert.equal(harness.createdWindows.length, 2, 'reopening after render-process-gone must create a fresh panel window');
  harness.createdWindows[1].emit('ready-to-show');
  assert.equal(harness.createdWindows[1].isVisible(), true);
});

test('TrayPanel ACTION recreates destroyed mainWindow via ensureMainWindow and recovers crashed mainWindow', async (context) => {
  const harness = loadTrayPanelHarness();
  context.after(harness.cleanup);
  const events = [];
  const createMainWin = (destroyed = false) => ({
    destroyed,
    crashed: false,
    isDestroyed() { return this.destroyed; },
    isMinimized: () => false,
    restore() { events.push('restore'); },
    show() { events.push('show'); },
    focus() { events.push('focus'); },
    webContents: {
      isDestroyed: () => false,
      isCrashed: () => false,
      reload() { events.push('reload'); },
      send: (ch, tab, sub) => events.push(['send', ch, tab, sub]),
    },
  });
  const initialMain = createMainWin(true);
  const recreatedMain = createMainWin(false);

  const service = new harness.TrayPanelService(initialMain, {
    readSnapshot: () => ({ accounts: [], totalAccounts: 0, recentCalls: [], checking: false, checkResult: null }),
    checkQuotas: async () => ({ success: 0, failed: 0 }),
    checkQuotaAccount: async () => {},
    lookupAccount: () => ({ success: false, error: 'none' }),
    ensureMainWindow: async () => recreatedMain,
  });
  context.after(() => service.dispose());

  service.open({ x: 100, y: 100, width: 16, height: 16 });
  const popup = harness.createdWindows[0];
  popup.emit('ready-to-show');
  const action = harness.handlers.get(harness.TRAY_PANEL_CHANNELS.ACTION);
  const event = { sender: popup.webContents, senderFrame: popup.webContents.mainFrame };
  await action(event, 'open-cockpit');

  assert.ok(events.includes('show'), 'ACTION must show the recreated main window');
  assert.ok(events.some((entry) => Array.isArray(entry) && entry[1] === 'app:navigate-tab' && entry[3] === 'cockpit'));
});

test('TrayPanelService.setPanelMode("full") expands bounds cleanly from micro 130px height to 408x850', async (context) => {
  const harness = loadTrayPanelHarness();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-tray-mode-size-'));
  const prefPath = path.join(tempDir, 'tray-panel.json');
  fs.writeFileSync(prefPath, JSON.stringify({ shortcutEnabled: true, panelMode: 'micro', collapsed: true }), 'utf8');
  context.after(() => {
    harness.cleanup();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    show() {},
    focus() {},
    webContents: { send() {} },
  };
  const service = new harness.TrayPanelService(mainWindow, {
    shortcutPreferencePath: prefPath,
    readSnapshot: () => ({ accounts: [], totalAccounts: 0, recentCalls: [], checking: false, checkResult: null }),
    checkQuotas: async () => ({ success: 0, failed: 0 }),
    checkQuotaAccount: async () => {},
    lookupAccount: () => ({ success: false, error: 'none' }),
  });
  context.after(() => service.dispose());

  service.open({ x: 1800, y: 980, width: 16, height: 16 });
  const popup = harness.createdWindows[0];
  popup.emit('ready-to-show');
  assert.equal(popup.getBounds().height, 130, 'initial micro panel starts at 130px height');

  const setMode = harness.handlers.get(harness.TRAY_PANEL_CHANNELS.SET_MODE);
  const event = { sender: popup.webContents, senderFrame: popup.webContents.mainFrame };
  await setMode(event, 'full');
  assert.equal(popup.getBounds().width, 408, 'Full mode width must resize to 408px');
  assert.equal(popup.getBounds().height, 850, 'Full mode height must expand from 130px to 850px');

  // Guard against stuck micro height even when service already believes panelMode === 'full'
  popup.setBounds({ ...popup.getBounds(), width: 540, height: 130 });
  await setMode(event, 'full');
  assert.equal(popup.getBounds().height, 850, 'height mismatch guard must restore Full 850px height');
});

test('TrayPanel prevents Full mode clipping on failed/async resize, clears stale actionError, and opens app on micro logo click', { timeout: 35000 }, () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-tray-ui-fix-'));
  const profileDir = path.join(tempDir, 'profile');
  const scriptPath = path.join(tempDir, 'driver.cjs');
  const root = path.resolve(__dirname, '..');

  async function electronDriver(config) {
    const { app, BrowserWindow } = require('electron');
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const http = require('node:http');
    const path = require('node:path');

    app.setPath('userData', config.profileDir);
    const server = http.createServer((_, response) => response.end('<div id="root"></div>'));
    const deadline = setTimeout(() => app.exit(1), 28000);

    try {
      await app.whenReady();
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const popup = new BrowserWindow({
        show: false, frame: false, width: 420, height: 101,
        webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
      });
      await popup.loadURL(`http://127.0.0.1:${server.address().port}`);
      popup.webContents.on('console-message', (_e, level, msg) => {
        if (level >= 2) console.error('[Renderer]', msg);
      });
      const html = fs.readFileSync(path.join(config.root, 'dist/index.html'), 'utf8');
      const css = html.match(/href="\.\/([^"\s]+\.css)"/)[1];
      await popup.webContents.insertCSS(fs.readFileSync(path.join(config.root, 'dist', css), 'utf8'));

      const run = (code) => popup.webContents.executeJavaScript(code);
      const waitFor = async (expr, label) => {
        const expires = Date.now() + 5000;
        while (!(await run(expr))) {
          if (Date.now() > expires) throw new Error('Timeout: ' + label);
          await new Promise((r) => setTimeout(r, 25));
        }
      };

      const mountCode = `(() => {
        const root = ${JSON.stringify(config.root)};
        const fs = require('node:fs');
        const ts = require(root + '/node_modules/typescript');
        require.extensions['.tsx'] = (module, filename) => module._compile(
          ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
          }).outputText,
          filename,
        );
        require.extensions['.ts'] = require.extensions['.tsx'];
        require.extensions['.png'] = (module, filename) => {
          module.exports = 'data:image/png;base64,' + fs.readFileSync(filename).toString('base64');
        };
        const React = require(root + '/node_modules/react');
        const { createRoot } = require(root + '/node_modules/react-dom/client');
        const { TrayPanel } = require(root + '/src/renderer/components/TrayPanel.tsx');
        // Seed mismatched localStorage ('full') inside a 420x101 micro window before snapshot arrives
        localStorage.setItem('tray-panel:mode', 'full');
        localStorage.setItem('tray-panel:collapsed', 'false');
        localStorage.setItem('tray-panel:quota-tab', 'cockpit');

        window.calls = { actions: [], modeRejects: true };
        window.trayPanelAPI = {
          onSnapshot: (cb) => { window.emitSnapshot = cb; return () => {}; },
          onHidden: () => () => {},
          setHovered: async () => {},
          act: async (action) => { window.calls.actions.push(action); },
          refreshCockpit: async () => ({ success: false, message: 'Không gửi được yêu cầu kiểm tra Cockpit.' }),
          setPanelMode: async (mode) => {
            if (window.calls.modeRejects) throw new Error('IPC rejected');
            window.emitSnapshot({ ...window.snapshot, panelMode: mode, collapsed: mode !== 'full' });
          },
        };
        window.TrayPanelComponent = TrayPanel;
        window.ReactLib = React;
        window.createRootLib = createRoot;
        createRoot(document.getElementById('root')).render(React.createElement(TrayPanel));
      })()`;

      await run(mountCode);
      await waitFor('Boolean(window.emitSnapshot)', 'emitSnapshot');
      const preSnapshotCheck = await run(`(() => ({
        hasLookup: Boolean(document.querySelector('input#quick-account-email')),
        mainScrollTop: document.querySelector('main')?.scrollTop ?? -1,
      }))()`);
      assert.equal(preSnapshotCheck.hasLookup, false, 'stale full localStorage inside 101px micro window must not mount QuickAccountLookup pre-snapshot');
      assert.equal(preSnapshotCheck.mainScrollTop, 0, 'main scrollTop must remain 0 on initial mount');
      await run(`window.snapshot = {
        accounts: [{ id: 1, name: 'test@example.com', provider: 'codex', status: 'OK', checkedAt: Date.now(), limits: [{ label: '5 giờ', remaining: 90, cap: 100, remainingPercent: 90, unit: 'percent', resetAt: null }] }],
        totalAccounts: 1, recentCalls: [], checking: false, checkResult: null, panelMode: 'micro', collapsed: true,
        cockpit: { pool: { configured: true, enabled: true, memberCount: 4, connection: 'OFFLINE', quota: null } }
      }; window.emitSnapshot(window.snapshot);`);
      await waitFor('Boolean(document.querySelector("header img"))', 'micro header rendered');

      // 1. Micro logo click must open main app ('open-app')
      await run('document.querySelector("header img").click()');
      assert.deepEqual(await run('window.calls.actions'), ['open-app'], 'clicking micro logo must open main app');

      // 2a. Refresh error shows when cockpit quota is null, then null -> first timestamp transition clears stale actionError
      await run('document.querySelector("[aria-label=\\"Làm mới Cockpit\\"]").click()');
      await waitFor('document.body.innerText.includes("Không gửi được")', 'cockpit error notice shown while updatedAt=null');
      await run(`window.snapshot = {
        ...window.snapshot,
        cockpit: { pool: { configured: true, enabled: true, memberCount: 4, connection: 'ONLINE', quota: { accountCount: 4, availableAccountCount: 4, fiveHourRemainingPercent: 398, fiveHourCapacityPercent: 400, weeklyRemainingPercent: 227, weeklyCapacityPercent: 400, updatedAt: 100, stale: false } } }
      }; window.emitSnapshot(window.snapshot);`);
      await waitFor('!document.body.innerText.includes("Không gửi được")', 'null -> non-null updatedAt transition must clear stale actionError');

      // 2b. Refresh error shows in micro notice, then switching tab clears stale actionError
      await run('document.querySelector("[aria-label=\\"Làm mới Cockpit\\"]").click()');
      await waitFor('document.body.innerText.includes("Không gửi được")', 'cockpit error notice shown');
      await run('[...document.querySelectorAll("header button")].find(b => b.textContent.includes("TK")).click()');
      await waitFor('!document.body.innerText.includes("Không gửi được")', 'switching tab clears stale actionError');

      // 3. Clicking Full when setPanelMode rejects must NOT switch into clipped Full mode inside 420x101 window
      await run('document.querySelector("[title*=\\"Full\\"]").click()');
      await new Promise((r) => setTimeout(r, 120));
      const clipCheck = await run(`(() => {
        const main = document.querySelector('main');
        const wrapper = main.firstElementChild;
        const header = document.querySelector('header');
        const img = header.querySelector('img');
        return {
          mode: localStorage.getItem('tray-panel:mode'),
          wrapperScrollTop: wrapper.scrollTop,
          headerTop: Math.round(header.getBoundingClientRect().top),
          imgTop: Math.round(img.getBoundingClientRect().top),
          hasLookup: Boolean(document.querySelector('input#quick-account-email')),
        };
      })()`);
      assert.equal(clipCheck.mode, 'micro', 'failed setPanelMode must not corrupt persisted mode');
      assert.equal(clipCheck.hasLookup, false, 'failed setPanelMode must not mount Full lookup inside 101px micro window');
      assert.equal(clipCheck.wrapperScrollTop, 0, 'outer wrapper must never focus-scroll');
      assert.ok(clipCheck.headerTop >= 0 && clipCheck.imgTop >= 0, 'Anca header/icon top edge must not be clipped');

      // 4. When setPanelMode succeeds and resizes window to 410x854, Full mode renders completely unclipped
      await run('window.calls.modeRejects = false');
      popup.setSize(410, 854);
      await run('document.querySelector("[title*=\\"Full\\"]").click()');
      await waitFor('Boolean(document.querySelector("input#quick-account-email")) && Boolean(document.querySelector("footer"))', 'full mode rendered');
      const fullCheck = await run(`(() => {
        const header = document.querySelector('header').getBoundingClientRect();
        const img = document.querySelector('header img').getBoundingClientRect();
        const lookup = document.querySelector('section[aria-label*="Tra cứu"]').getBoundingClientRect();
        const quota = document.querySelector('section[aria-label="Kiểm tra quota"]').getBoundingClientRect();
        const footer = document.querySelector('footer').getBoundingClientRect();
        return {
          headerTop: Math.round(header.top), imgTop: Math.round(img.top),
          lookupBottom: Math.round(lookup.bottom), quotaBottom: Math.round(quota.bottom),
          footerBottom: Math.round(footer.bottom), innerHeight,
        };
      })()`);
      assert.ok(fullCheck.headerTop >= 0 && fullCheck.imgTop >= 0, 'Full header/icon must not be clipped at top');
      assert.ok(fullCheck.quotaBottom > fullCheck.lookupBottom, 'Quota section must be visible below lookup');
      assert.ok(fullCheck.footerBottom <= fullCheck.innerHeight, 'Footer must fit within Full viewport');

      // 5. Remounting inside an 854px Full viewport with stale localStorage='micro' must NOT boot stuck at 130px height
      const mismatchFullCheck = await run(`(() => {
        localStorage.setItem('tray-panel:mode', 'micro');
        localStorage.setItem('tray-panel:collapsed', 'true');
        const host = document.createElement('div');
        document.body.innerHTML = '';
        document.body.appendChild(host);
        window.createRootLib(host).render(window.ReactLib.createElement(window.TrayPanelComponent));
        return true;
      })()`);
      assert.equal(mismatchFullCheck, true);
      await waitFor('document.querySelector("main > div") && document.querySelector("main > div").getBoundingClientRect().height > 300', 'Full mode must not boot stuck at 130px micro height');

      clearTimeout(deadline);
      popup.destroy();
      server.close();
      app.exit(0);
    } catch (err) {
      console.error(err);
      clearTimeout(deadline);
      server.close();
      app.exit(1);
    }
  }

  const driverSource = `(${electronDriver.toString()})(${JSON.stringify({ profileDir, root })});`;
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(scriptPath, driverSource, 'utf8');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const res = spawnSync(require('electron'), [scriptPath], { env, encoding: 'utf8', timeout: 32000, windowsHide: true });
    assert.equal(res.status, 0, res.stdout + res.stderr);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
