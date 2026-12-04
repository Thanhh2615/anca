const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-expiry-ui-'));
app.setPath('userData', profile);
const server = http.createServer((_, response) => response.end('<div id="root"></div>'));
const deadline = setTimeout(() => app.exit(1), 20000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, width: 1250, height: 850, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const root = path.resolve(__dirname, '..');
  await window.webContents.executeJavaScript(`(() => {
    const root=${JSON.stringify(root)}, fs=require('node:fs'), ts=require(root+'/node_modules/typescript');
    require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
    require.extensions['.ts']=require.extensions['.tsx'];
    const React=require(root+'/node_modules/react'), {createRoot}=require(root+'/node_modules/react-dom/client');
    const {ChatGPTTab}=require(root+'/src/renderer/tabs/ChatGPTTab.tsx');
    const {AntigravityTab}=require(root+'/src/renderer/tabs/AntigravityTab.tsx');
    const {ToastProvider}=require(root+'/src/renderer/components/Toast.tsx');
    window.calls=0;
    const noop=()=>{};
    function Fixture() {
      const [busy,setBusy]=React.useState(false);
      const [expiry,setExpiry]=React.useState('2099-01-01');
      const onSyncExpiry=async()=>{window.calls++;setBusy(true);await new Promise(resolve=>{window.finish=resolve;});setExpiry('2099-12-31');setBusy(false);};
      return React.createElement(ChatGPTTab,{accounts:[{id:1,original_email:'fixture@example.com',current_email:'fixture@example.com',trial_end_date:expiry,status:'ACTIVE',source:'COCKPIT',created_at:'',updated_at:''},{id:2,original_email:'noexpiry@example.com',current_email:'noexpiry@example.com',trial_end_date:'',status:'ACTIVE',source:'MANUAL',created_at:'',updated_at:''}],loading:false,onRefresh:noop,onEditAccount:noop,onDeleteAccount:noop,onArchiveAccount:noop,onRestoreAccount:noop,onChangeEmail:noop,onLinkCard:noop,onStatusChange:noop,onAddClick:noop,onChangeEmailSelect:noop,onSyncExpiry,syncingExpiry:busy});
    }
    const tree=createRoot(document.getElementById('root'));
    tree.render(React.createElement(ToastProvider,null,React.createElement(Fixture)));
    window.showAntigravity=()=>tree.render(React.createElement(ToastProvider,null,React.createElement(AntigravityTab,{accounts:[{id:10,google_email:'agy@gmail.com',password:'pass123',two_factor_secret:'JBSWY3DPEHPK3PXP',phone_masked:'0987654321',verification_status:'VERIFIED',quota_plan:'PRO',source:'MANUAL',created_at:'',updated_at:''}],loading:false,onRefresh:noop,onEditAccount:noop,onDeleteAccount:noop,onAddClick:noop,onBulkAddClick:noop,onAutoCheckAccount:noop,onBulkAutoCheck:noop})));
  })()`);
  const run = code => window.webContents.executeJavaScript(code);
  const waitFor = async expression => {
    const expires = Date.now() + 4000;
    while (!(await run(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  await waitFor('document.body.textContent.includes("Cập nhật hạn dùng")');
  assert.equal(await run('document.body.textContent.includes("Không có hạn")'), true);
  await run('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Cập nhật hạn dùng")).click()');
  await waitFor('Boolean(document.querySelector("button[disabled]")) && window.calls===1');
  assert.equal(await run('document.body.textContent.includes("2099-01-01")'), true);
  await run('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Đang cập nhật hạn")).click()');
  assert.equal(await run('window.calls'), 1);
  await run('window.finish()');
  await waitFor('document.body.textContent.includes("2099-12-31") && document.body.textContent.includes("Cập nhật hạn dùng")');
  assert.equal(await run('document.querySelector("thead").textContent.toLowerCase().includes("hạn dùng thử")'), true);
  await run('window.electronAPI = { get2FAToken: async () => ({ success: true, token: "654321", expiresInSeconds: 30 }) }; void 0;');
  await run('window.showAntigravity(); void 0;');
  await waitFor('document.body.textContent.includes("Antigravity")');
  assert.equal(await run('document.body.textContent.includes("Đồng bộ tài khoản")'), false);
  assert.equal(await run('document.body.textContent.includes("JBSWY3DPEHPK3PXP")'), true);
  await run('document.querySelector("button[title=\\"Lấy mã 2FA nhanh\\"]").click()');
  await waitFor('document.body.textContent.includes("654321")');
  console.log('Codex expiry button, busy state, existing expiry column and Antigravity action removal verified.');
  clearTimeout(deadline);
  window.destroy();
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(deadline); server.close(); app.exit(1); });

process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chromium can briefly hold cache files. */ } });
