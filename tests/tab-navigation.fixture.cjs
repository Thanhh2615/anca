const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const server = http.createServer((_, response) => response.end('<div id="root"></div>'));
// Mouse commands spawn a fresh PowerShell per step (~4s each for Add-Type), so the budget
// must cover six sequential commands on a cold/slow host.
const timeout = setTimeout(() => { console.error('Tab navigation timed out'); app.exit(1); }, 60000);
const useMouseCommands = process.argv.includes('--mouse-buttons');
app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, frame: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  if (useMouseCommands) {
    const fs = require('node:fs');
    const source = path.join(__dirname, '../src/main/mouse-navigation.ts');
    const ts = require('typescript');
    require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS }
    }).outputText, filename);
    require(source).registerMouseNavigation(window);
  }
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  window.webContents.on('console-message', (_, level, message) => { if (level >= 3) console.error(message); });
  const loads = { count: 0 };
  window.webContents.on('did-navigate', () => loads.count++);
  await window.webContents.executeJavaScript(`(async () => {
    try {
    const root = ${JSON.stringify(path.resolve(__dirname, '..'))};
    const fs = require('fs');
    const ts = require(root + '/node_modules/typescript');
    require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }
    }).outputText, filename);
    require.extensions['.ts'] = require.extensions['.tsx'];
    require.extensions['.png'] = module => { module.exports = 'logo.png'; };
    const React = require(root + '/node_modules/react');
    const { createRoot } = require(root + '/node_modules/react-dom/client');
    const App = require(root + '/src/renderer/App.tsx').default;
    window.electronAPI = new Proxy({}, { get: (_, name) => {
      if (name === 'onNavigateToTab') return callback => { window.trayNavigate = callback; return () => {}; };
      if (name.startsWith('on')) return () => () => {};
      if (name === 'getDashboardSummary') return async () => null;
      if (name === 'getCockpitControlSnapshot') return async () => null;
      if (name === 'getPollingState') return async () => true;
      if (name === 'getQuotaAutoRefreshInterval') return async legacy => legacy ?? 0;
      if (name === 'getAppVersion') return async () => 'test';
      return async () => [];
    } });
    localStorage.setItem('anca_quota_autorefresh','0');
    createRoot(document.getElementById('root')).render(React.createElement(React.StrictMode, null, React.createElement(App)));
    window.clickAppTab = label => {
      const button = [...document.querySelectorAll('aside nav button')].find(node => node.textContent.trim().startsWith(label));
      if (!button) throw new Error('Tab not found: ' + label);
      button.click();
    };
    window.currentAppTab = () => document.querySelector('aside nav button.text-white span')?.textContent.trim();
    await new Promise(resolve => setTimeout(resolve, 200));
    } catch (error) { console.error(error.stack); throw error; }
  })()`);
  const settle = () => new Promise(resolve => setTimeout(resolve, 80));
  const current = () => window.webContents.executeJavaScript('window.currentAppTab()');
  const click = async label => { await window.webContents.executeJavaScript(`window.clickAppTab(${JSON.stringify(label)})`, true); await settle(); };
  const back = async () => {
    if (useMouseCommands) await require('./windows-mouse-command.cjs')(window, 'back');
    else window.webContents.navigationHistory.goBack();
    await settle();
  };
  assert.equal(await current(), 'Tổng quan');
  await back();
  assert.equal(await current(), 'Tổng quan', 'Back at the beginning must keep the application open');
  await click('Kiểm Tra Quota');
  await click('Kiểm Tra Quota');
  await click('ChatGPT Codex');
  assert.equal(await current(), 'ChatGPT Codex');
  await back();
  assert.equal(await current(), 'Kiểm Tra Quota', 'mouse Back must return to the previous application tab');
  await back();
  assert.equal(await current(), 'Tổng quan', 'clicking the same tab twice must not add a history entry');
  assert.equal(window.webContents.navigationHistory.canGoBack(), false);
  if (useMouseCommands) await require('./windows-mouse-command.cjs')(window, 'forward');
  else window.webContents.navigationHistory.goForward();
  await settle();
  assert.equal(await current(), 'Kiểm Tra Quota');
  await click('Kho Thẻ Ngân Hàng');
  assert.equal(window.webContents.navigationHistory.canGoForward(), false, 'new navigation discards the old forward branch');
  await click('OmniRoute');
  await back();
  assert.equal(await current(), 'Kho Thẻ Ngân Hàng', 'Back also restores the tab visited before OmniRoute');
  await back();
  assert.equal(await current(), 'Kiểm Tra Quota');
  await click('Hybrid OmO');
  assert.equal(await current(), 'Hybrid OmO', 'Hybrid OmO tab must be reachable');
  await back();
  assert.equal(await current(), 'Kiểm Tra Quota', 'Back from Hybrid OmO restores the previous tab');
  assert.equal(loads.count, 0, 'tab history must not reload the application document');
  await click('Tổng quan');
  await window.webContents.executeJavaScript("window.trayNavigate('quota', 'cockpit')");
  await settle();
  assert.equal(await window.webContents.executeJavaScript(`[...document.querySelectorAll('button[aria-pressed]')].find(button => button.textContent.includes('Cockpit · Codex'))?.getAttribute('aria-pressed')`), 'true', 'tray Cockpit navigation must survive QuotaTab remount from Dashboard');
  clearTimeout(timeout);
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); server.close(); app.exit(1); });
