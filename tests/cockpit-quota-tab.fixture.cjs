const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
app.setPath('userData', process.env.ANCA_COCKPIT_TAB_PROFILE);
const server = http.createServer((_, response) => response.end('<div id="root"></div>'));
const deadline = setTimeout(() => app.exit(1), 22000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, width: 1200, height: 850, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const root = path.resolve(__dirname, '..');
  const styles = fs.readdirSync(path.join(root, 'dist/assets')).find(name => name.endsWith('.css'));
  if (styles) await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'dist/assets', styles), 'utf8'));
  await window.webContents.executeJavaScript(`(() => {
    const root=${JSON.stringify(root)},fs=require('node:fs'),ts=require(root+'/node_modules/typescript');
    require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
    require.extensions['.ts']=require.extensions['.tsx'];
    const React=require(root+'/node_modules/react'),{createRoot}=require(root+'/node_modules/react-dom/client');
    const {QuotaTab}=require(root+'/src/renderer/tabs/QuotaTab.tsx');
    const {ToastProvider}=require(root+'/src/renderer/components/Toast.tsx');
    window.calls={read:0,refresh:0,open:0};window.failRead=false;window.changeListener=null;
    window.snapshot={observedAt:Date.now(),total:0,offset:0,limit:20,accounts:[],pool:{configured:true,enabled:true,endpoint:'http://127.0.0.1:19527/v1',accessScope:'localhost',routingStrategy:'auto',memberCount:5,pausedCount:0,oauthRepresentativeId:'one',oauthRepresentativeEmail:'representative@example.com',quota:null,connection:'ONLINE'},capabilities:{requestRefresh:true,editPool:false,bindOAuth:false},warnings:[]};
    window.electronAPI={syncCodexQuotaAccounts:async()=>({success:true,count:0}),getQuotaAccounts:async()=>[],getQuotaTokenStats:async()=>null,
      onOmniRouteCallLog:()=>()=>{},onQuotaBrowserUpdated:()=>()=>{},
      onCockpitChanged:callback=>{window.changeListener=callback;return()=>{window.changeListener=null;}},
      getCockpitControlSnapshot:async input=>{window.calls.read++;if(window.failRead)throw new Error('Fixture unavailable');return {...window.snapshot,...input};},
      requestCockpitRefresh:async()=>{window.calls.refresh++;return {success:true,message:'Cockpit received refresh request'};},
      openCockpitTools:async()=>{window.calls.open++;return {success:true};}};
    createRoot(document.getElementById('root')).render(React.createElement(ToastProvider,null,React.createElement(QuotaTab)));
  })()`);
  const run = code => window.webContents.executeJavaScript(code);
  const waitFor = async expression => {
    const expires = Date.now() + 4500;
    while (!(await run(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  await waitFor('Boolean(document.querySelector("button[aria-pressed]"))');
  assert.equal(await run('window.calls.read'), 0);
  await run('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Cockpit · Codex")).click()');
  await waitFor('document.body.textContent.includes("representative@example.com")');
  assert.equal(await run('window.calls.read'), 1);
  const cockpitHeaderTypography = await run(`(() => {
    const selector = document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]');
    const header = selector?.closest('header');
    const title = header?.querySelector('h2');
    const subtitle = header?.querySelector('p');
    return { titleClass: title?.className ?? '', subtitleClass: subtitle?.className ?? '' };
  })()`);
  assert.match(cockpitHeaderTypography.titleClass, /text-sm/);
  assert.match(cockpitHeaderTypography.titleClass, /font-semibold/);
  assert.match(cockpitHeaderTypography.subtitleClass, /text-\[11px\]/);
  assert.match(cockpitHeaderTypography.subtitleClass, /text-slate-500/);
  const cockpitHeaderLayout = await run(`(() => {
    const selector = document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]');
    const header = selector?.closest('header');
    return {
      selectorInCockpitHeader: Boolean(header?.querySelector('button')?.textContent.includes('Đọc lại dữ liệu')),
      headerText: header?.textContent ?? '',
    };
  })()`);
  assert.equal(cockpitHeaderLayout.selectorInCockpitHeader, true, 'quota schedule must share the Cockpit action header');
  assert.match(cockpitHeaderLayout.headerText, /Tự kiểm tra hạn mức/);
  const cockpitSourceLayout = await run(`(() => {
    const sourceSelector = document.querySelector('[role="group"][aria-label="Nguồn quản lý quota"]');
    return { outerClass: sourceSelector?.parentElement?.className ?? '' };
  })()`);
  assert.match(cockpitSourceLayout.outerClass, /space-y-3(?:\s|$)/);
  assert.doesNotMatch(cockpitSourceLayout.outerClass, /space-y-3\.5/);
  await run('window.snapshot.pool.memberCount=6;window.changeListener()');
  await waitFor('document.body.textContent.includes("6 tài khoản")');
  await run('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Yêu cầu Cockpit kiểm tra")).click()');
  await waitFor('window.calls.refresh===1 && !document.querySelector("button[disabled]")?.textContent.includes("Đọc lại")');
  await run('window.failRead=true;window.changeListener()');
  await waitFor('document.body.textContent.includes("Dữ liệu lần đọc trước được giữ lại")');
  assert.equal(await run('document.body.textContent.includes("representative@example.com")'), true);
  await run('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Mở Cockpit Tools")).click()');
  assert.equal(await run('window.calls.open'), 1);
  await run('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Anca / OmniRoute").click()');
  await waitFor('document.body.textContent.includes("Kiểm Tra Quota")');
  await run('window.failRead=false;window.snapshot.pool.memberCount=7;window.changeListener()');
  await run('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Cockpit · Codex")).click()');
  await waitFor('document.body.textContent.includes("7 tài khoản")');
  assert.equal(await run("document.querySelector('input').value"), '');
  console.log('Quota tab: Cockpit source, native change invalidation, explicit refresh/open and failed-read retention verified.');
  clearTimeout(deadline);
  window.destroy();
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(deadline); server.close(); app.exit(1); });
