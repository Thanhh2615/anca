const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const dist = path.resolve(__dirname, '../dist');
const state = { blockHybrid: true, rejected: 0 };
const injectedAPI = `<script>
const emptyPeriod={totalTokens:0,inputTokens:0,outputTokens:0,callsCount:0,periodLabel:'Fixture'};
const snapshot={protocolVersion:1,fetchedAt:Date.now(),opencode:{state:'unavailable'},projects:[],sessions:[],agents:[],savedRoutes:[],effectiveRoutes:[],observations:[]};
window.electronAPI=new Proxy({}, {get:(_,name)=>{
  if(String(name).startsWith('on'))return ()=>()=>{};
  if(name==='notifyRendererReady')return ()=>{};
  return async()=> name==='getOmoHybridSnapshot'?snapshot:name==='getDashboardSummary'||name==='getCardVaultStatus'?null:name==='getAppVersion'?'fixture':name==='getPollingState'?false:name==='getQuotaAutoRefreshInterval'?0:name==='getTokenUsageStats'?{today:emptyPeriod,week:emptyPeriod,month:emptyPeriod,all:emptyPeriod}:[];
}});
</script>`;
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (/\/OmoHybridTab-[^/]+\.js$/.test(pathname) && state.blockHybrid) { state.rejected++; response.writeHead(404); response.end('Chunk replaced by rebuild'); return; }
  const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
  try {
    const extension = path.extname(file);
    response.setHeader('content-type', extension === '.js' ? 'application/javascript' : extension === '.css' ? 'text/css' : extension === '.html' ? 'text/html' : 'image/png');
    response.setHeader('cache-control', 'no-store');
    response.end(extension === '.html' ? fs.readFileSync(file, 'utf8').replace('<head>', '<head>' + injectedAPI) : fs.readFileSync(file));
  } catch { response.writeHead(404); response.end(); }
});
const timeout = setTimeout(() => { console.error('Hybrid production bundle test timed out'); app.exit(1); }, 25000);
app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  window.webContents.on('console-message', (_event, level, message) => { if (level >= 2) errors.push(message); });
  const waitFor = async expression => {
    const deadline = Date.now() + 8000;
    while (!await window.webContents.executeJavaScript(expression)) {
      if (Date.now() >= deadline) throw Error('Production UI did not settle: ' + expression + '\n' + errors.join('\n'));
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  };
  await window.loadURL(`http://127.0.0.1:${server.address().port}/`);
  await waitFor("!!document.querySelector('aside')");
  await window.webContents.executeJavaScript("[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Hybrid OmO')).click()");
  await waitFor("!!document.querySelector('[role=alert]') || !document.querySelector('aside')");
  assert.equal(state.rejected, 1, 'Exercise the real lazy production import');
  assert.equal(await window.webContents.executeJavaScript("!!document.querySelector('aside')"), true, 'A rejected lazy tab import must not unmount the whole application');
  await waitFor("!!document.querySelector('[role=alert]') && document.body.textContent.includes('Tải lại Anca')");
  state.blockHybrid = false;
  await window.webContents.executeJavaScript("[...document.querySelectorAll('button')].find(button=>button.textContent==='Tải lại Anca').click()");
  await waitFor("!!document.querySelector('[aria-label=\"Chế độ Hybrid OmO\"]')");
  console.log('PASS: production lazy-import failure is contained, sidebar survives, and reload opens Hybrid.');
  clearTimeout(timeout); window.destroy(); server.close(); app.exit(0);
}).catch(error => { console.error(error.stack); clearTimeout(timeout); server.close(); app.exit(1); });
