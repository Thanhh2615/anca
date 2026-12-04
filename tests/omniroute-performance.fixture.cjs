const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
app.setPath('userData', process.env.ANCA_PERFORMANCE_PROFILE);
const server = http.createServer((_, response) => response.end('<html><body><div id="root"></div></body></html>'));
const deadline = setTimeout(() => app.exit(1), 20000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, webPreferences: {
    nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, webviewTag: true,
  } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const project = path.resolve(__dirname, '..');
  await window.webContents.executeJavaScript(`(() => {
    const project=${JSON.stringify(project)},fs=require('node:fs'),ts=require(project+'/node_modules/typescript');
    require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
    require.extensions['.ts']=require.extensions['.tsx'];
    const React=require(project+'/node_modules/react'),{createRoot}=require(project+'/node_modules/react-dom/client');
    const {OmniRouteTab}=require(project+'/src/renderer/tabs/OmniRouteTab.tsx');
    const state=window.fixture={commits:0,disposed:0,listeners:{}};
    const subscribe=name=>callback=>{state.listeners[name]=callback;return()=>{delete state.listeners[name];state.disposed++;};};
    window.electronAPI={startOmniRoute:()=>new Promise(()=>{}),getOmniRouteRecentCalls:async()=>[],onOmniRouteCallLog:subscribe('call'),getOmniRouteServerLogs:async()=>[],onOmniRouteServerLog:subscribe('server')};
    state.root=createRoot(document.getElementById('root'));
    state.render=active=>state.root.render(React.createElement(React.Profiler,{id:'omniroute',onRender:()=>{state.commits++;}},React.createElement(OmniRouteTab,{isActive:active})));
    state.render(false);
    state.emit=(index)=>{
      state.listeners.server?.({id:'log-'+index,timestamp:new Date().toISOString(),message:'fixture-message-'+index,level:'info',component:'fixture'});
      state.listeners.call?.({id:'call-'+index,timestamp:new Date().toISOString(),model:'fixture-model-'+index,status:'200',combo:'fixture'});
    };
  })()`);
  const run = script => window.webContents.executeJavaScript(script);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const burst = (start, count) => run(`(async()=>{for(const index of Array.from({length:${count}},(_,i)=>i+${start})){fixture.emit(index);await new Promise(resolve=>setTimeout(resolve,3));}})()`);
  await run(`(async()=>{
    for(const attempt of Array.from({length:100},(_,i)=>i)) {
      const guest=document.querySelector('webview');
      try { if(guest?.getWebContentsId()) { await guest.executeJavaScript('true'); guest.dispatchEvent(new Event('did-stop-loading')); return; } } catch {}
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    throw new Error('Fixture webview did not become ready');
  })()`);
  await pause(150);
  const hiddenBefore = await run('fixture.commits');
  await burst(0, 100);
  await pause(150);
  const hiddenCommits = (await run('fixture.commits')) - hiddenBefore;
  console.log(JSON.stringify({ hiddenCommits }));
  assert.equal(hiddenCommits, 0, 'inactive OmniRoute must not render for log events');

  await run('fixture.render(true)');
  await pause(150);
  await run('fixture.webview=document.querySelector("webview"); true');
  const browserBefore = await run('fixture.commits');
  // Server logs must not render while their view is hidden; calls remain visible in the header.
  await run(`(async()=>{for(const index of Array.from({length:100},(_,i)=>i+100)){fixture.listeners.server({id:'log-'+index,timestamp:new Date().toISOString(),message:'fixture-message-'+index,level:'info',component:'fixture'});await new Promise(resolve=>setTimeout(resolve,3));}})()`);
  await pause(150);
  const browserCommits = (await run('fixture.commits')) - browserBefore;
  assert.equal(browserCommits, 0, 'hidden server log view must not render for server events');
  await run(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Log CMD')).click()`);
  await pause(150);
  assert.equal(await run(`document.querySelector('[aria-label="Log CMD OmniRoute"]').textContent.includes('fixture-message-199')`), true);
  const visibleBefore = await run('fixture.commits');
  await burst(200, 100);
  await pause(150);
  const visibleCommits = (await run('fixture.commits')) - visibleBefore;
  assert.ok(visibleCommits <= 15, `visible log burst caused ${visibleCommits} commits`);
  assert.equal(await run(`document.querySelector('[aria-label="Log CMD OmniRoute"]').textContent.includes('fixture-message-299')`), true);
  assert.equal(await run(`document.querySelector('[aria-label="Log CMD OmniRoute"]').querySelectorAll('time').length`), 200);
  await run(`fixture.listeners.server({id:'log-299',timestamp:new Date().toISOString(),message:'fixture-message-299-updated',level:'info',component:'fixture'}); true`);
  await pause(150);
  const visibleMessages = await run(`Array.from(document.querySelector('[aria-label="Log CMD OmniRoute"]').querySelectorAll('time'),time=>time.parentElement.lastElementChild.textContent)`);
  assert.equal(visibleMessages.length, 200, 'duplicate server log ID must not add a row');
  assert.equal(new Set(visibleMessages).size, 200, 'visible fixture log messages must be unique');
  assert.equal(visibleMessages[visibleMessages.length - 1], 'fixture-message-299-updated', 'latest row must contain updated message');
  assert.equal(await run('document.querySelector("webview")===fixture.webview'), true);
  await run('fixture.render(false)');
  await pause(100);
  await run('fixture.render(true)');
  await pause(150);
  const unmountBefore = await run('fixture.commits');
  await run(`(() => {
    fixture.listeners.server({id:'log-300',timestamp:new Date().toISOString(),message:'fixture-message-300',level:'info',component:'fixture'});
    fixture.root.unmount();
    return true;
  })()`);
  await pause(150);
  assert.equal(await run('fixture.commits'), unmountBefore, 'pending log flush must not commit after unmount');
  assert.equal(await run('Object.keys(fixture.listeners).length'), 0);
  console.log(JSON.stringify({ hiddenCommits, browserCommits, visibleCommits, retainedRows: 200, webviewPreserved: true }));
  clearTimeout(deadline);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
