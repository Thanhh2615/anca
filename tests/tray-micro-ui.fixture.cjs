const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
app.setPath('userData', process.env.ANCA_TRAY_MICRO_PROFILE);
const server = http.createServer((_, response) => response.end('<div id="root"></div>'));
const deadline = setTimeout(() => app.exit(1), 32000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const popup = new BrowserWindow({ show: false, frame: false, width: 420, height: 101, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await popup.loadURL(`http://127.0.0.1:${server.address().port}`);
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  const css = html.match(/href="\.\/([^"\s]+\.css)"/)[1];
  await popup.webContents.insertCSS(fs.readFileSync(path.join(root, 'dist', css), 'utf8'));
  const run = code => popup.webContents.executeJavaScript(code);
  await run(`(() => {
    const root=${JSON.stringify(root)},fs=require('node:fs'),ts=require(root+'/node_modules/typescript');
    require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
    require.extensions['.ts']=require.extensions['.tsx'];
    require.extensions['.png']=(module,filename)=>{module.exports='data:image/png;base64,'+fs.readFileSync(filename).toString('base64');};
    const React=require(root+'/node_modules/react'),{createRoot}=require(root+'/node_modules/react-dom/client');
    const {TrayPanel}=require(root+'/src/renderer/components/TrayPanel.tsx');
    localStorage.setItem('tray-panel:mode','micro');localStorage.setItem('tray-panel:collapsed','true');localStorage.setItem('tray-panel:quota-tab','cockpit');
    window.calls={actions:[],resize:[],reset:0,refresh:0};
    window.trayPanelAPI={onSnapshot:cb=>{window.emitSnapshot=cb;return()=>{};},setHovered:async()=>{},
      act:async action=>window.calls.actions.push(action),resizeCorner:async payload=>window.calls.resize.push(payload),
      resetSize:async()=>{window.calls.reset++;},refreshCockpit:async()=>{window.calls.refresh++;return{success:true};},
      setPanelMode:async mode=>window.emitSnapshot({...window.snapshot,panelMode:mode,collapsed:mode!=='full'})};
    createRoot(document.getElementById('root')).render(React.createElement(TrayPanel));
  })()`);
  const waitFor = async expression => {
    const expires = Date.now() + 4500;
    while (!(await run(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const settle = () => run('new Promise(resolve=>setTimeout(resolve,50))');
  const emit = async snapshot => { await run(`window.snapshot=${JSON.stringify(snapshot)};window.emitSnapshot(window.snapshot)`); await settle(); };
  const capture = async filename => {
    if (!process.env.ANCA_TRAY_MICRO_SCREENSHOT_DIR) return;
    await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    fs.writeFileSync(path.join(process.env.ANCA_TRAY_MICRO_SCREENSHOT_DIR, filename), (await popup.webContents.capturePage()).toPNG());
  };
  const snapshot = {
    accounts: [{ id: 1, name: 'fixture@example.com', provider: 'codex', status: 'OK', checkedAt: Date.now(), limits: [
      { label: '5 giờ', remaining: 97, cap: 100, remainingPercent: 97, unit: 'percent', resetAt: Date.now() + 3600000 },
      { label: 'Tuần', remaining: 16, cap: 100, remainingPercent: 16, unit: 'percent', resetAt: null },
    ] }], totalAccounts: 6, checking: false, checkResult: null, collapsed: true, panelMode: 'micro',
    recentCalls: [{ id: 'call-1', model: 'deepseek-v4.1-flash-free', route: 'main', package: 'orchestrator', account: 'request@example.com', status: '429', timestamp: new Date(Date.now() - 49000).toISOString(), tokens: 100020, durationMs: 5600 }],
    cockpit: { pool: { configured: true, enabled: true, memberCount: 4, connection: 'ONLINE', quota: { accountCount: 4, availableAccountCount: 4, abnormalAccountCount: 0, cooldownAccountCount: 0, missingAccountCount: 0, fiveHourRemainingPercent: 377, fiveHourCapacityPercent: 400, weeklyRemainingPercent: 245, weeklyCapacityPercent: 400, updatedAt: Date.now(), stale: false } } },
  };
  const measureLayout = () => run(`(() => {
    const failures=[];
    const inside=(rect,container,label)=>{if(rect.left<container.left-1||rect.right>container.right+1||rect.top<container.top-1||rect.bottom>container.bottom+1)failures.push(label);};
    const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
    for(const card of document.querySelectorAll('article'))inside(card.getBoundingClientRect(),viewport,'card outside viewport');
    for(const meter of document.querySelectorAll('[role="meter"]'))inside(meter.getBoundingClientRect(),meter.closest('article').getBoundingClientRect(),'meter outside card');
    const header=document.querySelector('header');
    const buttons=[...header.querySelectorAll('button')];
    for(const button of buttons){const rect=button.getBoundingClientRect();inside(rect,header.getBoundingClientRect(),'button outside header');const target=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);if(!button.contains(target))failures.push('button covered: '+button.title);}
    for(const [index,button] of buttons.entries())for(const other of buttons.slice(index+1)){const a=button.getBoundingClientRect(),b=other.getBoundingClientRect();if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)failures.push('overlapping header buttons');}
    const walker=document.createTreeWalker(document.querySelector('main'),NodeFilter.SHOW_TEXT);
    while(walker.nextNode()){
      const text=walker.currentNode,element=text.parentElement;
      if(!text.textContent.trim()||element.closest('.sr-only'))continue;
      const range=document.createRange();range.selectNodeContents(text);
      const card=element.closest('article'),limit=card?card.getBoundingClientRect():viewport;
      for(const rect of range.getClientRects()){
        if(rect.bottom>limit.bottom+1||rect.top<limit.top-1)failures.push('text clipped vertically: '+text.textContent);
        if(!element.closest('.truncate')&&(rect.right>limit.right+1||rect.left<limit.left-1))failures.push('text clipped horizontally: '+text.textContent);
      }
    }
    const logo=header.querySelector('img').getBoundingClientRect();
    if(document.elementFromPoint(logo.left+1,logo.top+1)?.closest('[title*="nhấp đúp"]'))failures.push('grip covers logo');
    const callButton=document.querySelector('article button[title*=OmniRoute]');
    if(callButton)for(const span of callButton.querySelectorAll('span')){
      const rect=span.getBoundingClientRect();
      if(!rect.width||!rect.height)continue;
      for(const [x,y] of [[rect.left+1,rect.top+1],[rect.right-1,rect.bottom-1]])if(!callButton.contains(document.elementFromPoint(x,y)))failures.push('request field covered: '+span.textContent);
    }
    return failures;
  })()`);
  await waitFor('Boolean(window.emitSnapshot)');
  await emit(snapshot);
  assert.deepEqual(await measureLayout(), [], '420x101 Micro must contain all visible content');
  console.log('Micro original 420x101 geometry: PASS');
  // Additional behavior cases are exercised after the original geometry regression.
  for (const width of [420, 440, 540, 612, 780]) {
    const height = Math.round(width * 130 / 540);
    popup.setSize(width, height);
    await waitFor(`innerWidth===${width}&&innerHeight===${height}`);await settle();
    await emit(snapshot);
    const text = await run('document.body.innerText');
    for (const field of ['377%', '245%', '400%', 'còn lại', 'orchestrator', 'main', 'request@example.com', '100.020 tok', '5.6s', '— tok/s']) assert.ok(text.includes(field), `Micro must preserve ${field}`);
    assert.deepEqual(await measureLayout(), [], `Cockpit ${width}x${height}`);
    const metricSpacing = await run(`(() => {
      const row=document.querySelector('article[aria-label="Hoạt động OmniRoute"] button > div:last-child');
      const bounds=[...row.children].map(element=>element.getBoundingClientRect());
      const scale=document.querySelector('main > div').getBoundingClientRect().width/540;
      return {maximumGap:Math.max(...bounds.slice(1).map((rect,index)=>rect.left-bounds[index].right)),scale};
    })()`);
    assert.ok(metricSpacing.maximumGap <= 10 * metricSpacing.scale, `Micro request metrics must form a compact group at ${width}px; gap=${metricSpacing.maximumGap}`);
    await capture(`micro-cockpit-${width}.png`);
    await run('[...document.querySelectorAll("header button")].find(button=>button.textContent.includes("TK")).click()');await settle();
    assert.ok((await run('document.body.innerText')).includes('fixture@example.com'));
    const quotaRows = await run(`(() => [...document.querySelectorAll('article[aria-label="Quota tài khoản"] [role="meter"]')].map(meter=>{
      const cell=meter.parentElement;
      const label=[...cell.querySelectorAll('*')].find(element=>element.children.length===0&&element.textContent===meter.getAttribute('aria-label').replace('Quota ','').replace(' còn lại',''));
      const amount=cell.querySelector('span[title]');
      const labelBounds=label.getBoundingClientRect(),amountBounds=amount.getBoundingClientRect();
      return {aligned:Math.abs(labelBounds.top-amountBounds.top)<=1,toRight:amountBounds.left>=labelBounds.right,fontSize:Number.parseFloat(getComputedStyle(amount).fontSize)};
    }))()`);
    assert.ok(quotaRows.every(row=>row.aligned&&row.toRight&&row.fontSize<=9.5), `Quota amounts must use small type on the upper right of each column at ${width}px`);
    const expectedReset = await run('new Date(window.snapshot.accounts[0].limits[0].resetAt).toLocaleString("vi-VN",{hour:"2-digit",minute:"2-digit",day:"2-digit",month:"2-digit"})');
    const accountText = await run('document.querySelector("article[aria-label=\\"Quota tài khoản\\"]").innerText');
    assert.ok(accountText.includes(`Reset ${expectedReset}`), `Micro must visibly render the account reset time at ${width}px`);
    assert.ok(accountText.includes('Reset —'), 'Missing reset schedules must stay explicitly unknown');
    assert.deepEqual(await measureLayout(), [], `Accounts ${width}x${height}`);
    await run('[...document.querySelectorAll("header button")].find(button=>button.textContent==="Cockpit").click()');await settle();
  }
  const usdSnapshot = {
    ...snapshot,
    accounts: [{ ...snapshot.accounts[0], name: 'Command Code', provider: 'commandcode', limits: [
      { label: '5 giờ', remaining: 12.95, cap: 15, remainingPercent: 86.33, unit: 'usd', resetAt: new Date('2026-11-02T15:30:00+07:00').getTime() },
      { label: 'Tuần', remaining: 33.83, cap: 50, remainingPercent: 67.66, unit: 'usd', resetAt: new Date('2026-11-09T08:33:00+07:00').getTime() },
    ] }],
  };
  for (const width of [420, 540]) {
    popup.setSize(width, Math.round(width * 130 / 540));await waitFor(`innerWidth===${width}`);
    await waitFor('document.querySelector("main > div").getBoundingClientRect().width<=innerWidth-1&&document.querySelector("main > div").getBoundingClientRect().height<=innerHeight-1');
    await emit(usdSnapshot);
    await run('[...document.querySelectorAll("header button")].find(button=>button.textContent.includes("TK")).click()');await settle();
    const text = await run('document.querySelector("article[aria-label=\\"Quota tài khoản\\"]").innerText');
    assert.ok(text.includes('$12.95') && text.includes('$33.83'), 'USD values must keep their two decimal places');
    assert.equal((text.match(/Reset /g) || []).length, 2, 'Both quota columns must show their reset schedules');
    assert.deepEqual(await measureLayout(), [], `USD quota reset layout at ${width}px`);
    await capture(`micro-tuned-accounts-${width}.png`);
    await run('[...document.querySelectorAll("header button")].find(button=>button.textContent==="Cockpit").click()');await settle();
  }
  popup.setSize(420, 101);await waitFor('innerWidth===420&&innerHeight===101');
  await waitFor('document.querySelector("main > div").getBoundingClientRect().width<=innerWidth-1&&document.querySelector("main > div").getBoundingClientRect().height<=innerHeight-1');await settle();
  const longSnapshot = {
    ...snapshot,
    accounts: [{ ...snapshot.accounts[0], name: 'very.long.account.identity.that.should.be.ellipsized@example.com' }],
    recentCalls: [{ ...snapshot.recentCalls[0], model: 'a-very-long-provider/very-long-model-name-that-must-not-cover-status', package: 'orchestrator-with-a-very-long-package-name', route: 'a-very-long-route-name', account: 'very.long.request.account.that.should.be.ellipsized@example.com', status: '200', tokens: 123456789, output_tokens: 100, request_duration_ms: 2000, usage_provenance: 'reported' }],
  };
  await emit(longSnapshot);
  assert.deepEqual(await measureLayout(), [], 'long request identities and compact large token total');
  assert.ok((await run('document.body.innerText')).includes('≈ 50 tok/s'), 'successful request average must retain approximation marker');
  assert.equal(await run('Boolean(document.querySelector("[title=\\"Gói: orchestrator-with-a-very-long-package-name\\"]"))'), true);
  await run('[...document.querySelectorAll("header button")].find(button=>button.textContent.includes("TK")).click()');await settle();
  assert.deepEqual(await measureLayout(), [], 'long quota account identity');
  await capture('micro-account-420.png');
  for (const status of ['ERROR', 'UNKNOWN', 'EXHAUSTED']) {
    await emit({ ...snapshot, accounts: [{ ...snapshot.accounts[0], status, limits: status === 'EXHAUSTED' ? snapshot.accounts[0].limits.map(limit => ({ ...limit, remaining: 0, remainingPercent: 0 })) : [] }] });
    assert.deepEqual(await measureLayout(), [], `quota account ${status}`);
  }
  await emit({ ...snapshot, accounts: [], recentCalls: [] });
  assert.deepEqual(await measureLayout(), [], 'empty quota account and request');
  assert.ok((await run('document.body.innerText')).includes('Chưa có tài khoản quota.'));
  await run('[...document.querySelectorAll("header button")].find(button=>button.textContent==="Cockpit").click()');await settle();
  for (const quota of [null, { ...snapshot.cockpit.pool.quota, stale: true }, { ...snapshot.cockpit.pool.quota, fiveHourRemainingPercent: null, weeklyRemainingPercent: null }, { ...snapshot.cockpit.pool.quota, fiveHourCapacityPercent: 0, weeklyCapacityPercent: 0 }, { ...snapshot.cockpit.pool.quota, fiveHourRemainingPercent: 0, weeklyRemainingPercent: 0 }]) {
    await emit({ ...snapshot, cockpit: { pool: { ...snapshot.cockpit.pool, quota } } });
    assert.deepEqual(await measureLayout(), [], 'missing, stale, unknown or zero pool quota');
    if (quota?.stale || quota?.fiveHourCapacityPercent === 0 || quota?.fiveHourRemainingPercent === null) assert.ok((await run('document.body.innerText')).includes('Chưa xác minh'));
    assert.equal(await run('[...document.querySelectorAll("[role=meter]")].every(meter=>Number(meter.getAttribute("aria-valuenow"))>=0&&Number(meter.getAttribute("aria-valuenow"))<=100)'), true);
  }
  await emit({ ...snapshot, cockpit: { pool: { ...snapshot.cockpit.pool, configured: false } }, recentCalls: [{ ...snapshot.recentCalls[0], package: undefined, account: undefined, tokens: 0, durationMs: 0 }] });
  assert.deepEqual(await measureLayout(), [], 'unconfigured pool, optional request fields and zero metrics');
  assert.ok((await run('document.body.innerText')).includes('0 tok'));
  assert.ok((await run('document.body.innerText')).includes('0.0s'));
  await emit({ ...snapshot, recentCalls: [{ ...snapshot.recentCalls[0], route: 'orchestrator' }] });
  assert.equal(await run('(document.querySelector("article button[title*=OmniRoute]").innerText.match(/orchestrator/g)||[]).length'), 1, 'snapshot route matching combo must not duplicate package');
  await emit({ ...snapshot, checkError: 'Không thể đọc dữ liệu quota. Vui lòng thử lại sau.' });
  assert.ok((await run('document.body.innerText')).includes('Không thể đọc dữ liệu quota.'), 'Micro must expose failed quota refresh instead of silently hiding errors');
  assert.deepEqual(await measureLayout(), [], 'quota refresh error notice');
  await emit(snapshot);
  await run('document.querySelector("article button[title*=OmniRoute]").click()');
  assert.deepEqual(await run('window.calls.actions'), ['open-omniroute']);
  await run('document.querySelector("[aria-label=\\"Làm mới Cockpit\\"]").click()');await settle();
  assert.equal(await run('window.calls.refresh'), 1);
  const grip = '[title*="nhấp đúp"]';
  await run(`document.querySelector('${grip}').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,screenX:100,screenY:100}));window.dispatchEvent(new PointerEvent('pointerup'))`);
  assert.equal(await run('window.calls.resize[0].corner'), 'top-left');
  await run(`document.querySelector('${grip}').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  assert.equal(await run('window.calls.reset'), 1);
  await run('document.querySelector("[aria-label=\\"Chế độ thu gọn\\"]").click()');await settle();
  assert.equal(await run('localStorage.getItem("tray-panel:mode")'), 'mini');
  await run('document.querySelector("[aria-label=\\"Chế độ siêu gọn\\"]").click()');await settle();
  assert.equal(await run('localStorage.getItem("tray-panel:mode")'), 'micro');
  assert.deepEqual(await measureLayout(), [], 'returning from Mini preserves Micro geometry');
  await run('document.querySelector("[aria-label=\\"Đóng bảng xem nhanh\\"]").click()');
  assert.deepEqual(await run('window.calls.actions'), ['open-omniroute', 'hide']);
  console.log('Micro sizes, quota metadata, request metadata, header actions and resize: PASS');
  clearTimeout(deadline);popup.destroy();server.close();app.exit(0);
}).catch(error => { console.error(error);clearTimeout(deadline);server.close();app.exit(1); });
