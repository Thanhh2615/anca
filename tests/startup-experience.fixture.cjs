const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

app.setPath('userData', process.env.ANCA_STARTUP_EXPERIENCE_PROFILE);
const deadline = setTimeout(() => app.exit(1), 38000);

const snapshot = (phase, message, extra = {}) => ({
  phase, message, launched: false, reused: false, finished: false, updatedAt: Date.now(), ...extra,
});

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false, width: 1100, height: 760,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, webviewTag: true },
  });
  window.webContents.on('console-message', (_, level, message) => { if (level >= 2) console.error(`Renderer: ${message}`); });
  await window.loadURL('data:text/html,<html><body><div id="root"></div><div id="tab"></div></body></html>');
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  const css = html.match(/href="([^"]+\.css)"/)?.[1];
  assert.ok(css, 'Build the renderer before running the startup experience fixture');
  await window.webContents.insertCSS(fs.readFileSync(path.resolve(root, 'dist', css.replace(/^\.\//, '')), 'utf8'));

  const bootstrap = `(() => {
    const root=${JSON.stringify(root.replace(/\\/g, '/'))},fs=require('node:fs'),ts=require(root+'/node_modules/typescript');
    require.extensions['.png']=(module,filename)=>{ module.exports=filename; };
    require.extensions['.tsx']=(module,filename)=>{ if(filename.endsWith('.d.ts')) return module._compile('',filename); return module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename); };
    require.extensions['.ts']=require.extensions['.tsx'];
    const React=require(root+'/node_modules/react'),{createRoot}=require(root+'/node_modules/react-dom/client');
    const listeners=[];
    window.__readyCalls=0;
    window.__pushStartup=(entry)=>{ for (const listener of [...listeners]) listener(entry); };
    const pending=()=>new Promise(()=>{});
    const explicit={
      notifyRendererReady:()=>{ window.__readyCalls+=1; },
      getOmniRouteStartupStatus:async()=>({phase:'waiting-ready',message:'Đang chờ OmniRoute sẵn sàng…',launched:true,reused:false,finished:false,updatedAt:1}),
      onOmniRouteStartupStatus:(callback)=>{ listeners.push(callback); return ()=>{ const index=listeners.indexOf(callback); if(index>=0) listeners.splice(index,1); }; },
      getOmniRouteRecentCalls:async()=>[],
      onOmniRouteCallLog:()=>()=>{},
      getOmniRouteServerLogs:async()=>[],
      onOmniRouteServerLog:()=>()=>{},
      getOmniRouteModelCatalog:async()=>[],
      getOmniRouteStartupPhase:()=>{},
      startOmniRoute:async()=>({success:true}),
      getAppVersion:async()=>'1.0.0',
      getPollingState:async()=>true,
      // Every data panel getter stays pending: the shell must render and dismiss the splash anyway.
      getChatGPTAccounts:pending, getAntigravityAccounts:pending, getCards:pending,
      getActivityLogs:pending, getDashboardSummary:pending, getExpiringTrialAccounts:pending,
      getCardVaultStatus:pending,
    };
    window.electronAPI=new Proxy(explicit,{ get:(target,prop)=>{
      if (prop in target) return target[prop];
      if (typeof prop!=='string') return undefined;
      if (prop.startsWith('on')) return ()=>()=>{};
      return pending;
    }});
    const App=require(root+'/src/renderer/App.tsx').default;
    const {OmniRouteTab}=require(root+'/src/renderer/tabs/OmniRouteTab.tsx');
    createRoot(document.getElementById('root')).render(React.createElement(App));
    createRoot(document.getElementById('tab')).render(React.createElement(OmniRouteTab,{isActive:true}));
    return true;
  })()`;
  try {
    new Function(bootstrap);
  } catch (error) {
    console.error('[fixture] bootstrap syntax error:', error.message);
  }
  await window.webContents.executeJavaScript(bootstrap);
  console.log('[fixture] bootstrap done');

  const run = script => window.webContents.executeJavaScript(script);
  const waitFor = async (expression, label) => {
    const expires = Date.now() + 8000;
    while (!(await run(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${label ?? expression}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const toastText = `[...document.querySelectorAll('#root .pointer-events-auto[role="status"],#root .pointer-events-auto[role="alert"]')].map(node=>node.textContent).join(' | ')`;
  const tabText = `document.getElementById('tab').textContent`;

  await waitFor('window.__readyCalls >= 1', 'renderer must signal paint-ready while data is still pending');
  await waitFor(`document.getElementById('root').textContent.includes('Đang tải dữ liệu hệ thống')`, 'the shell must show an honest loading state');

  await waitFor(`${toastText}.includes('Đang chờ OmniRoute sẵn sàng')`, 'late subscribers must see the in-progress launch');
  await run(`window.__pushStartup({phase:'failed',message:'Cập nhật thất bại trước khi khởi chạy',launched:false,reused:false,finished:true,updatedAt:2})`);
  await waitFor(`${toastText}.includes('Cập nhật thất bại trước khi khởi chạy')`, 'pre-launch failures must be announced');

  const launching = `(() => { window.__pushStartup(${JSON.stringify(snapshot('launching', 'Đang khởi chạy OmniRoute…', { launched: true }))}); return true; })()`;
  await run(launching);
  await waitFor(`${toastText}.includes('Đang khởi chạy OmniRoute')`, 'the launch must be announced');
  await waitFor(`${tabText}.includes('Đang khởi chạy OmniRoute')`, 'the OmniRoute tab must show the real launch phase');

  const ready = `(() => { window.__pushStartup(${JSON.stringify(snapshot('ready', 'OmniRoute đã khởi chạy và sẵn sàng.', { launched: true, finished: true, updatedAt: Date.now() + 10 }))}); return true; })()`;
  await run(ready);
  await waitFor(`${toastText}.includes('OmniRoute đã khởi chạy và sẵn sàng')`, 'the final launch result must be visible');
  await waitFor(`${tabText}.includes('OmniRoute đã khởi chạy và sẵn sàng')`, 'the tab must show the finished launch result');

  // Wait out the toast lifetime so a reused server cannot inherit the earlier "launched" claim.
  await new Promise(resolve => setTimeout(resolve, 3400));
  const reused = `(() => { window.__pushStartup(${JSON.stringify(snapshot('ready', 'OmniRoute đã chạy sẵn và sẵn sàng.', { reused: true, finished: true, updatedAt: Date.now() + 20 }))}); return true; })()`;
  await run(reused);
  await waitFor(`${tabText}.includes('OmniRoute đã chạy sẵn và sẵn sàng')`, 'an already running server must be reported as reused');
  assert.equal((await run(toastText)).includes('khởi chạy'), false, 'a reused server must never raise a launch/launch-success toast');

  clearTimeout(deadline);
  app.exit(0);
}).catch(error => {
  console.error(error);
  clearTimeout(deadline);
  app.exit(1);
});
