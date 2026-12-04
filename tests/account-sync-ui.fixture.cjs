const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const profile = process.env.ANCA_SYNC_UI_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'anca-sync-ui-'));
app.setPath('userData', profile);
const server = http.createServer((_, response) => response.end('<div id="root"></div>'));
const deadline = setTimeout(() => app.exit(1), 20000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const root = path.resolve(__dirname, '..');
  const styles = fs.readdirSync(path.join(root, 'dist/assets')).find(name => name.endsWith('.css'));
  if (styles) await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'dist/assets', styles), 'utf8'));
  await window.webContents.executeJavaScript(`(() => {
    const root = ${JSON.stringify(root)};
    const fs = require('node:fs'), ts = require(root + '/node_modules/typescript');
    require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true} }).outputText, filename);
    require.extensions['.ts'] = require.extensions['.tsx'];
    const React = require(root + '/node_modules/react');
    const {createRoot} = require(root + '/node_modules/react-dom/client');
    const {AccountSyncResultModal} = require(root + '/src/renderer/components/AccountSyncResultModal.tsx');
    const {AccountSourceBadge} = require(root + '/src/renderer/components/AccountSourceBadge.tsx');
    window.calls = {open:0,closed:0,omni:[],cockpit:[]};
    const result = {success:true,antigravityCount:9,codexCount:5,totalAntigravityFound:9,totalCodexFound:5,antigravityInserted:2,codexUpdated:3};
    const report = {success:false,checkedAt:new Date().toISOString(),omniRoute:result,cockpit:result,omniRouteLogin:{available:true,existing:2,missing:[{provider:'codex',id:'new',email:'new@example.com',plan:'PLUS'}],warnings:[]},cockpitLogin:{available:true,existing:2,missing:[{provider:'antigravity',id:'omni-only',email:'omni-only@example.com',plan:null}],warnings:[]},warnings:['Có nhiều workspace cùng email; chưa chọn phiên đăng nhập.']};
    window.syncUiReport = report;
    function Fixture() {
      const [opened,setOpened] = React.useState(true);
      return React.createElement(React.Fragment,null,
        React.createElement(AccountSourceBadge,{source:'OMNIROUTE_COCKPIT',syncedAt:report.checkedAt}),
        opened && React.createElement(AccountSyncResultModal,{report,onClose:()=>{window.calls.closed++;setOpened(false);},onOpenCockpit:()=>window.calls.open++,onOpenCockpitLogin:account=>window.calls.cockpit.push(account),onOpenOmniRoute:account=>window.calls.omni.push(account)}));
    }
    window.syncUiRoot = createRoot(document.getElementById('root'));
    window.syncUiRoot.render(React.createElement(Fixture));
  })()`);
  const waitFor = async expression => {
    const expires = Date.now() + 4000;
    while (!(await window.webContents.executeJavaScript(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  await waitFor('Boolean(document.querySelector("dialog[open]"))');
  const state = await window.webContents.executeJavaScript(`(() => {
    const dialog=document.querySelector('dialog');
    const bounds=dialog.getBoundingClientRect();
    const text=dialog.textContent;
    [...dialog.querySelectorAll('button')].find(button=>button.textContent.includes('Mở Cockpit')).click();
    [...dialog.querySelectorAll('button')].filter(button=>button.textContent.includes('Mở đăng nhập')).forEach(button=>button.click());
    return {partial:text.includes('Đã nhập danh sách') && text.includes('1 tài khoản chưa có'),boundary:text.includes('phiên OAuth riêng') && text.includes('không sao chép token'),login:window.calls.omni[0],cockpitLogin:window.calls.cockpit[0],warning:text.includes('nhiều workspace'),focus:dialog.contains(document.activeElement),fits:bounds.width<=innerWidth && bounds.height<=innerHeight,provenance:document.querySelector('span[title]').title,openCalls:window.calls.open};
  })()`);
  assert.equal(state.partial, true);
  assert.equal(state.boundary, true);
  assert.equal(state.login.email, 'new@example.com');
  assert.equal(state.login.provider, 'codex');
  assert.equal(state.cockpitLogin?.email, 'omni-only@example.com');
  assert.equal(state.cockpitLogin?.provider, 'antigravity');
  assert.equal(state.warning, true);
  assert.equal(state.focus, true);
  assert.equal(state.fits, true);
  assert.match(state.provenance, /Nguồn danh sách: OmniRoute \+ Cockpit/);
  assert.equal(state.openCalls, 1);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await waitFor('window.calls.closed === 1 && !document.querySelector("dialog")');
  // webviewTag stays disabled: exercise the real tab without contacting a native app or OAuth provider.
  await window.webContents.executeJavaScript(`(() => {
    const root = ${JSON.stringify(root)};
    const React = require(root + '/node_modules/react');
    const {flushSync} = require(root + '/node_modules/react-dom');
    const {OmniRouteTab} = require(root + '/src/renderer/tabs/OmniRouteTab.tsx');
    window.startups = [];
    window.electronAPI = {
      startOmniRoute: () => new Promise(resolve => window.startups.push(resolve)),
      onOmniRouteServerLog: () => () => {}, getOmniRouteServerLogs: async () => [],
    };
    window.renderOmni = (isActive, loginRequest) => flushSync(() => window.syncUiRoot.render(React.createElement(OmniRouteTab,{isActive,loginRequest})));
    window.renderOmni(true,{id:1,provider:'codex',email:'first@example.com'});
  })()`);
  await waitFor('window.startups.length === 1');
  await window.webContents.executeJavaScript("window.renderOmni(true,{id:2,provider:'antigravity',email:'second@example.com'})");
  assert.equal(await window.webContents.executeJavaScript('window.startups.length'), 1, 'startup requests coalesce');
  await window.webContents.executeJavaScript('window.startups[0]({success:true})');
  await waitFor("document.querySelector('webview').src === 'http://127.0.0.1:20130/dashboard/providers/antigravity'");
  assert.match(await window.webContents.executeJavaScript('document.body.textContent'), /second@example.com/);
  await window.webContents.executeJavaScript(`(() => {
    document.querySelector('webview').src = 'http://127.0.0.1:20130/dashboard/user-selected-page';
    window.renderOmni(false,{id:2,provider:'antigravity',email:'second@example.com'});
    window.renderOmni(true,{id:2,provider:'antigravity',email:'second@example.com'});
  })()`);
  await waitFor('window.startups.length === 2');
  await window.webContents.executeJavaScript('window.startups[1]({success:true})');
  await waitFor("!document.body.textContent.includes('Đang khởi động OmniRoute')");
  assert.equal(await window.webContents.executeJavaScript("document.querySelector('webview').src"), 'http://127.0.0.1:20130/dashboard/user-selected-page');
  await window.webContents.executeJavaScript("window.renderOmni(true,{id:3,provider:'codex',email:'third@example.com'})");
  await waitFor('window.startups.length === 3');
  await window.webContents.executeJavaScript("window.startups[2]({success:false,error:'Fixture startup failed'})");
  await waitFor("document.body.textContent.includes('Fixture startup failed')");
  assert.equal(await window.webContents.executeJavaScript("document.querySelector('webview').src"), 'http://127.0.0.1:20130/dashboard/user-selected-page');
  await window.webContents.executeJavaScript("document.querySelector('button[title=\"Khởi động lại / kết nối OmniRoute\"]').click()");
  await waitFor('window.startups.length === 4');
  await window.webContents.executeJavaScript('window.startups[3]({success:true})');
  await waitFor("document.querySelector('webview').src === 'http://127.0.0.1:20130/dashboard/providers/codex'");
  await window.webContents.executeJavaScript(`(() => {
    const root = ${JSON.stringify(root)};
    require.extensions['.png'] = module => { module.exports = 'logo.png'; };
    const React = require(root + '/node_modules/react');
    const App = require(root + '/src/renderer/App.tsx').default;
    window.electronAPI = new Proxy({}, {get: (_,name) => {
      if (name.startsWith('on')) return () => () => {};
      if (name === 'syncAccountSources') return async () => window.syncUiReport;
      if (name === 'startOmniRoute') return async () => ({success:true});
      if (name === 'getDashboardSummary' || name === 'getCardVaultStatus') return async () => null;
      if (name === 'getPollingState') return async () => true;
      if (name === 'getQuotaAutoRefreshInterval') return async () => 0;
      if (name === 'getAppVersion') return async () => 'test';
      return async () => [];
    }});
    localStorage.setItem('anca_quota_autorefresh','0');
    window.syncUiRoot.render(React.createElement(App));
    window.clickSync = () => [...document.querySelectorAll('aside button')].find(button => button.title === 'Đồng bộ tài khoản' || button.textContent.trim() === 'Đồng bộ tài khoản').click();
  })()`);
  await waitFor("[...document.querySelectorAll('aside button')].some(button => button.textContent.trim() === 'Đồng bộ tài khoản' || button.title === 'Đồng bộ tài khoản')");
  await window.webContents.executeJavaScript('window.clickSync()');
  await waitFor('Boolean(document.querySelector("dialog[open]"))');
  await window.webContents.executeJavaScript("document.querySelector('button[aria-label=\"Đăng nhập new@example.com tại OmniRoute\"]').click()");
  await waitFor("document.body.textContent.includes('Kết nối tài khoản new@example.com')");
  await window.webContents.executeJavaScript(`(() => {
    window.syncUiReport = {...window.syncUiReport,success:true,omniRouteLogin:{available:true,existing:3,missing:[],warnings:[]},cockpitLogin:{available:true,existing:3,missing:[],warnings:[]},warnings:[]};
    window.clickSync();
  })()`);
  await waitFor('Boolean(document.querySelector("dialog[open]"))');
  assert.equal(await window.webContents.executeJavaScript("document.body.textContent.includes('Kết nối tài khoản new@example.com')"), false, 'a confirmed comparison clears the obsolete login instruction');
  await window.webContents.executeJavaScript(`(() => {
    document.querySelector('button[aria-label="Đóng kết quả đồng bộ"]').click();
    window.syncUiReport = {...window.syncUiReport,success:false,omniRouteLogin:{available:true,existing:3,missing:[{provider:'antigravity',id:'another',email:'another@example.com',plan:null}],warnings:[]}};
  })()`);
  await waitFor('!document.querySelector("dialog")');
  await window.webContents.executeJavaScript('window.clickSync()');
  await waitFor('Boolean(document.querySelector("dialog[open]"))');
  await window.webContents.executeJavaScript("document.querySelector('button[aria-label=\"Đăng nhập another@example.com tại OmniRoute\"]').click()");
  await waitFor("document.querySelector('webview').src === 'http://127.0.0.1:20130/dashboard/providers/antigravity'");
  console.log('Account sync dialog: partial status, provenance, open action, focus, bounds and Escape verified.');
  console.log('Native login navigation: both providers, latest request during startup, tab reactivation and failed-start retry verified without live OAuth.');
  console.log('App sync: confirmed accounts clear login instructions and later requests still navigate correctly.');
  clearTimeout(deadline);
  window.destroy();
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(deadline); server.close(); app.exit(1); });

process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Electron may still hold its cache files. */ } });
