const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
app.setPath('userData', process.env.ANCA_NAVIGATION_TEST_PROFILE);
const server = require('node:http').createServer((_, response) => response.end('<html><body><div id="root"></div></body></html>'));
const deadline = setTimeout(() => { console.error('Navigation UI fixture timed out'); app.exit(1); }, 25000);
app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}/#pi-workers`);
  await window.webContents.executeJavaScript(`(() => {
    const root = ${JSON.stringify(path.resolve(__dirname, '..'))};
    const fs = require('node:fs');
    const ts = require(root + '/node_modules/typescript');
    require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
    require.extensions['.ts'] = require.extensions['.tsx'];
    require.extensions['.png'] = module => { module.exports = ''; };
    const React = require(root + '/node_modules/react');
    const { createRoot } = require(root + '/node_modules/react-dom/client');
    const { Sidebar } = require(root + '/src/renderer/components/Sidebar.tsx');
    const { useTabNavigation } = require(root + '/src/renderer/hooks/useTabNavigation.ts');
    window.electronAPI = { onNavigateToTab: () => () => {} };
    function Harness() {
      const navigation = useTabNavigation();
      window.activeTab = navigation.activeTab;
      return React.createElement(Sidebar, { activeTab: navigation.activeTab, onTabChange: navigation.navigateToTab, counts: { chatgpt: 0, antigravity: 0, cards: 0 }, onOpenAiSettings: () => {}, onExport: () => {}, onImport: () => {}, appVersion: 'test' });
    }
    window.root = createRoot(document.getElementById('root'));
    window.root.render(React.createElement(Harness));
  })()`);
  await new Promise(resolve => setTimeout(resolve, 150));
  const result = await window.webContents.executeJavaScript(`({ activeTab: window.activeTab, hash: window.location.hash, labels: [...document.querySelectorAll('nav button span')].map(node => node.textContent.trim()) })`);
  assert.equal(result.activeTab, 'dashboard', `legacy route must fall back: ${JSON.stringify(result)}`);
  assert.equal(result.hash, '#dashboard', 'legacy route must be replaced by safe dashboard route');
  assert.equal(result.labels.includes('Pi Workers'), false, 'navigation must not expose Pi Workers');
  await window.webContents.executeJavaScript('window.root.unmount()');
  console.log('PASS navigation UI: Pi Workers hidden; legacy hash falls back to dashboard');
  window.destroy(); clearTimeout(deadline); server.close(); app.exit(0);
}).catch(error => { console.error(error); clearTimeout(deadline); server.close(); app.exit(1); });
