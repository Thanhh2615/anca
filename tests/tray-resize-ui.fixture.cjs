const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
app.setPath('userData', process.env.ANCA_TRAY_RESIZE_PROFILE);
const server = http.createServer((_, response) => response.end('<div id="root"></div>'));
const deadline = setTimeout(() => app.exit(1), 22000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, frame: false, width: 408, height: 430, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const root = path.resolve(__dirname, '..');
  const styles = fs.readdirSync(path.join(root, 'dist/assets')).filter(name => name.endsWith('.css'));
  for (const style of styles) await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'dist/assets', style), 'utf8'));
  await window.webContents.executeJavaScript(`(() => {
    const root=${JSON.stringify(root)},fs=require('node:fs'),ts=require(root+'/node_modules/typescript');
    require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
    require.extensions['.ts']=require.extensions['.tsx'];
    require.extensions['.png']=(module)=>{module.exports='logo.png';};
    const React=require(root+'/node_modules/react'),{createRoot}=require(root+'/node_modules/react-dom/client');
    const {TrayPanel}=require(root+'/src/renderer/components/TrayPanel.tsx');
    localStorage.setItem('tray-panel:collapsed','true');
    window.calls={resize:[],reset:0,actions:[]};
    let snapshotCb = null;
    window.trayPanelAPI={onSnapshot:cb=>{ snapshotCb = cb; return ()=>{}; },onHidden:()=>()=>{},setHovered:async()=>{},
      resizeCorner:async payload=>window.calls.resize.push(payload),resetSize:async()=>{window.calls.reset++;},
      act:async action=>window.calls.actions.push(action)};
    window.emitSnapshot = data => snapshotCb && snapshotCb(data);
    createRoot(document.getElementById('root')).render(React.createElement(TrayPanel));
  })()`);
  const run = code => window.webContents.executeJavaScript(code);
  const waitFor = async expression => {
    const expires = Date.now() + 4500;
    while (!(await run(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  await waitFor('Boolean(document.querySelector("header"))');
  const measureGrip = () => run(`(() => {
    const grip=document.querySelector('[title*="nhấp đúp"]');
    const bounds=grip.getBoundingClientRect(),icon=document.querySelector('header img').getBoundingClientRect(),frame=document.querySelector('main').getBoundingClientRect();
    return {x:bounds.x-frame.x,y:bounds.y-frame.y,width:bounds.width,svgWidth:grip.querySelector('svg').getBoundingClientRect().width,
      overlapsLogo:document.elementFromPoint(icon.left+1,icon.top+1)?.closest('[title*="nhấp đúp"]')===grip,
      cornerChild:grip.parentElement.tagName==='MAIN',region:grip.style.webkitAppRegion,
      hitGrip:document.elementFromPoint(bounds.x+6*bounds.width/22,bounds.y+6*bounds.height/22)?.closest('[title*="nhấp đúp"]')===grip};
  })()`);
  const headerPadding = await run('Number.parseFloat(getComputedStyle(document.querySelector("header")).paddingLeft)');
  assert.equal(headerPadding, 16, 'restore the original header alignment instead of shifting the logo');
  const initial = await measureGrip();
  assert.ok(initial.x <= 2 && initial.y <= 2, 'resize grip must sit at the window top-left corner, not over the app logo');
  assert.equal(initial.overlapsLogo, false, 'resize hit target must not overlap the app logo');
  assert.equal(initial.cornerChild, true);
  assert.equal(initial.region, 'no-drag');
  assert.equal(initial.hitGrip, true);
  const appearance = await run(`(() => {
    const grip=document.querySelector('[title*="nhấp đúp"]'),svg=grip.querySelector('svg');
    const icon=svg.getBoundingClientRect(),bounds=grip.getBoundingClientRect();
    return {width:icon.width,height:icon.height,insetX:icon.x-bounds.x,insetY:icon.y-bounds.y,dots:svg.querySelectorAll('circle').length};
  })()`);
  assert.equal(appearance.width, 14, 'keep the original bottom-right grip icon size');
  assert.equal(appearance.height, 14);
  assert.equal(appearance.dots, 6);
  assert.ok(appearance.insetX >= 4 && appearance.insetY >= 4, 'dots need breathing room from the window border');
  await run(`document.querySelector('[title*="nhấp đúp"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,screenX:100,screenY:100}))`);
  assert.deepEqual(await run('window.calls.resize[0]'), { corner: 'top-left', screenX: 100, screenY: 100, phase: 'start' });
  await run(`window.dispatchEvent(new PointerEvent('pointermove',{screenX:80,screenY:80}))`);
  await waitFor('window.calls.resize.some(call=>call.phase==="move")');
  await run(`window.dispatchEvent(new PointerEvent('pointerup'))`);
  assert.deepEqual(await run('window.calls.resize.at(-1)'), { corner: 'top-left', screenX: 80, screenY: 80, phase: 'end' });
  await run(`document.querySelector('[title*="nhấp đúp"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  assert.equal(await run('window.calls.reset'), 1);
  window.setSize(320, 337);
  await waitFor('window.innerWidth===320');
  await waitFor('Math.abs(Number(document.querySelector("main > div").style.zoom)-320/408)<0.001');
  const smallest = await measureGrip();
  assert.ok(Math.abs(smallest.svgWidth - 14 * 320 / 408) < 0.15, 'grip icon must scale down with the Mini content');
  assert.ok(Math.abs(smallest.width - 22 * 320 / 408) < 0.15, 'resize hit area must use the same content scale');
  assert.equal(smallest.overlapsLogo, false, 'grip must remain clear of the scaled logo at minimum size');
  window.setSize(612, 645);
  await waitFor('window.innerWidth===612');
  await waitFor('Math.abs(document.querySelector("[title*=\\"nhấp đúp\\"] svg").getBoundingClientRect().width-21)<0.15');
  const largest = await measureGrip();
  assert.equal(largest.overlapsLogo, false);
  assert.equal(largest.hitGrip, true);
  assert.equal(smallest.hitGrip, true);
  assert.ok(smallest.x <= 2 && smallest.y <= 2);
  await run(`[...document.querySelectorAll('footer button')].find(button=>button.textContent.includes('Thoát')).click()`);
  assert.deepEqual(await run('window.calls.actions'), ['quit']);

  // Verify Micro mode renders without crashing when snapshot with recentCalls is present
  await run(`(() => {
    window.emitSnapshot({
      accounts: [{ id: 1, name: 'test@example.com', provider: 'codex', status: 'OK', checkedAt: Date.now(), limits: [{ label: '5h', remaining: 350, cap: 400, remainingPercent: 87.5, unit: 'percent', resetAt: null }] }],
      totalAccounts: 1,
      recentCalls: [{ id: 'call-1', model: 'deepseek-v4.1-flash-free', route: 'main', status: '200', timestamp: new Date().toISOString(), tokens: 37626, durationMs: 5900 }],
      checking: false,
      checkResult: null,
      panelMode: 'micro'
    });
  })()`);
  await waitFor('Boolean(document.querySelector("article"))');
  const microText = await run('document.body.innerText');
  assert.ok(microText.includes('deepseek-v4.1-flash-free'), 'Micro mode renders omniroute recent call');
  assert.ok(microText.includes('37.626 tok'), 'Micro mode renders formatted tokens');

  console.log('Mini corner resize & Micro mode rendering: verified without crash.');

  // Verify Full mode has corner resize grip and provider classification tabs
  await run(`(() => {
    window.emitSnapshot({
      accounts: [
        { id: 1, name: 'codex@example.com', provider: 'codex', status: 'OK', checkedAt: Date.now(), limits: [] },
        { id: 2, name: 'claude@example.com', provider: 'claude', status: 'OK', checkedAt: Date.now(), limits: [] },
        { id: 3, name: 'cmd@example.com', provider: 'commandcode', status: 'OK', checkedAt: Date.now(), limits: [] },
      ],
      totalAccounts: 3,
      recentCalls: [],
      checking: false,
      checkResult: null,
      panelMode: 'full',
      collapsed: false
    });
  })()`);
  await waitFor('Boolean(document.querySelector("[role=\\"tablist\\"][aria-label=\\"Phân loại tài khoản\\"]"))');
  const fullGrip = await measureGrip();
  assert.equal(fullGrip.hitGrip, true, 'Full mode must have active resize grip');

  // Verify provider filter tabs
  const tabLabels = await run(`[...document.querySelectorAll('[role="tablist"][aria-label="Phân loại tài khoản"] [role="tab"]')].map(t => t.textContent.trim())`);
  assert.ok(tabLabels.some(t => t.includes('Tất cả')), 'renders Tat ca tab');
  assert.ok(tabLabels.some(t => t.includes('Codex')), 'renders Codex tab');
  assert.ok(tabLabels.some(t => t.includes('Claude2API')), 'renders Claude2API tab');
  assert.ok(tabLabels.some(t => t.includes('CommandCode')), 'renders CommandCode tab');

  // Click Claude2API tab and verify filtered view
  await run(`[...document.querySelectorAll('[role="tablist"][aria-label="Phân loại tài khoản"] [role="tab"]')].find(t => t.textContent.includes('Claude2API')).click()`);
  await waitFor('document.body.innerText.includes("claude@example.com")');
  const visibleCardEmails = await run(`[...document.querySelectorAll('article span')].map(s => s.textContent.trim())`);
  assert.ok(visibleCardEmails.includes('claude@example.com'), 'shows claude account card');
  assert.ok(!visibleCardEmails.includes('codex@example.com'), 'filters out codex account card');

  console.log('Full mode resize grip & provider filter tabs: verified successfully.');
  clearTimeout(deadline);
  window.destroy();
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(deadline); server.close(); app.exit(1); });
