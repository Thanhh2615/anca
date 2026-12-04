const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
app.setPath('userData', process.env.ANCA_OMNIROUTE_FAILURE_PROFILE);
const server = http.createServer((_, response) => response.end('<html><body><div id="root"></div></body></html>'));
const deadline = setTimeout(() => app.exit(1), 32000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, webviewTag: true } });
  window.webContents.on('console-message', (_, level, message) => { if (level >= 2) console.error(`Renderer: ${message}`); });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  const css = html.match(/href="([^\"]+\.css)"/)?.[1];
  assert.ok(css, 'Build the renderer before running the failure fixture');
  await window.webContents.insertCSS(fs.readFileSync(path.resolve(root, 'dist', css.replace(/^\.\//, '')), 'utf8'));
  await window.webContents.executeJavaScript(`(() => {
    const root=${JSON.stringify(root)},fs=require('node:fs'),ts=require(root+'/node_modules/typescript');
    require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
    require.extensions['.ts']=require.extensions['.tsx'];
    const React=require(root+'/node_modules/react'),{createRoot}=require(root+'/node_modules/react-dom/client');
    const {OmniRouteTab}=require(root+'/src/renderer/tabs/OmniRouteTab.tsx');
    window.electronAPI={startOmniRoute:async()=>({success:true}),getOmniRouteRecentCalls:async()=>[],onOmniRouteCallLog:()=>()=>{},getOmniRouteServerLogs:async()=>[],onOmniRouteServerLog:()=>()=>{}};
    createRoot(document.getElementById('root')).render(React.createElement(OmniRouteTab,{isActive:false}));
  })()`);

  const run = script => window.webContents.executeJavaScript(script);
  const waitFor = async expression => {
    const expires = Date.now() + 6000;
    while (!(await run(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const failureOverlay = `Boolean([...document.querySelectorAll('h3')].find(node => node.textContent.includes('Không thể kết nối đến OmniRoute')))`;
  const fireFail = props => run(`(() => {
    const webview = document.querySelector('webview');
    const event = new Event('did-fail-load');
    Object.assign(event, ${JSON.stringify(props)});
    webview.dispatchEvent(event);
    return true;
  })()`);

  await waitFor(`Boolean(document.querySelector('webview'))`);

  // A failing subframe (provider OAuth iframe, aborted resource navigation) must not blank the tab.
  await fireFail({ errorCode: -105, errorDescription: 'NAME_NOT_RESOLVED', isMainFrame: false });
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(await run(failureOverlay), false, 'a subframe load failure must not show the fatal OmniRoute overlay');

  // The main frame is the real signal.
  await fireFail({ errorCode: -105, errorDescription: 'NAME_NOT_RESOLVED', isMainFrame: true });
  await waitFor(failureOverlay);
  assert.match(await run('document.body.textContent'), /NAME_NOT_RESOLVED/);
  clearTimeout(deadline);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
