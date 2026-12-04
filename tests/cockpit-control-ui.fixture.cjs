const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
app.setPath('userData', process.env.ANCA_COCKPIT_UI_PROFILE);
const deadline = setTimeout(() => app.exit(1), 22000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await window.loadURL('data:text/html,<div id="root"></div>');
  const root = path.resolve(__dirname, '..');
  const styles = fs.readdirSync(path.join(root, 'dist/assets')).find(name => name.endsWith('.css'));
  if (styles) await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'dist/assets', styles), 'utf8'));
  await window.webContents.executeJavaScript(`(() => {
    const root=${JSON.stringify(root)},fs=require('node:fs'),ts=require(root+'/node_modules/typescript');
    require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
    require.extensions['.ts']=require.extensions['.tsx'];
    const React=require(root+'/node_modules/react'),{createRoot}=require(root+'/node_modules/react-dom/client');
    const {CockpitControlPanel}=require(root+'/src/renderer/components/CockpitControlPanel.tsx');
    const now=Date.now();
    const common={email:'same@example.com',accountId:'workspace',organizationId:null,accountName:null,plan:'plus',subscriptionEndsAt:now+172800000,subscriptionCheckedAt:now-60000,subscriptionQueryFailed:false,quotaUpdatedAt:now,resetCredits:null,requiresReauth:false,quotaError:false,stale:false,inPool:true,paused:false,isOAuthRepresentative:false,detailAvailable:true};
    window.snapshot={observedAt:now,total:21,offset:0,limit:20,accounts:[{...common,id:'id-a',accountId:'workspace-a',isOAuthRepresentative:true,primary:{remainingPercent:70,resetAt:now+86400000,windowMinutes:1440},secondary:null},{...common,id:'id-b',accountId:'workspace-b',subscriptionEndsAt:null,subscriptionCheckedAt:null,subscriptionQueryFailed:true,quotaUpdatedAt:null,primary:null,secondary:null,stale:true,paused:true,requiresReauth:true,detailAvailable:false}],pool:{configured:true,enabled:true,endpoint:'http://127.0.0.1:19527/v1',accessScope:'local',routingStrategy:'round-robin',memberCount:3,pausedCount:1,oauthRepresentativeId:'id-a',oauthRepresentativeEmail:'same@example.com',quota:{accountCount:3,availableAccountCount:2,abnormalAccountCount:0,cooldownAccountCount:0,missingAccountCount:1,fiveHourRemainingPercent:175,fiveHourCapacityPercent:200,weeklyRemainingPercent:null,weeklyCapacityPercent:null,updatedAt:now,stale:false},connection:'OFFLINE'},capabilities:{requestRefresh:false,editPool:false,bindOAuth:false},warnings:['Nguồn đang dùng dữ liệu lưu gần nhất.']};
    window.calls={load:[],refresh:0,open:0};
    const ui=createRoot(document.getElementById('root'));
    window.renderPanel=()=>ui.render(React.createElement(CockpitControlPanel,{snapshot:window.snapshot,loading:false,error:null,onLoad:input=>window.calls.load.push(input),onRequestRefresh:()=>window.calls.refresh++,onOpenCockpit:()=>window.calls.open++}));
    window.renderPanel();
  })()`);
  const run = script => window.webContents.executeJavaScript(script);
  const waitFor = async expression => {
    const expires = Date.now() + 4000;
    while (!(await run(expression))) {
      if (Date.now() > expires) throw new Error(`UI did not settle: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  await waitFor('document.body.textContent.includes("workspace-a")');
  const styleProfile = await run(`(() => {
    const panel = document.querySelector('[aria-label="Quản lý Cockpit"]');
    const header = panel?.querySelector('header');
    const titleContainer = header?.querySelector('h2')?.parentElement?.parentElement;
    const actionGroup = header?.querySelector('button')?.parentElement;
    const summaryGrid = panel?.querySelector('div.grid');
    const firstCell = panel?.querySelector('tbody td');
    const tableHead = panel?.querySelector('thead');
    return {
      rootClass: panel?.className ?? '',
      headerClass: header?.className ?? '',
      titleContainerClass: titleContainer?.className ?? '',
      actionClass: actionGroup?.className ?? '',
      summaryClass: summaryGrid?.firstElementChild?.className ?? '',
      tableHeadClass: tableHead?.className ?? '',
      firstCellClass: firstCell?.className ?? '',
      usesRawCanvasColors: /#(?:0f1117|12141a|151821|1a1d28|252936)/.test(panel?.innerHTML ?? ''),
    };
  })()`);
  assert.match(styleProfile.rootClass, /space-y-3(?:\s|$)/);
  assert.doesNotMatch(styleProfile.rootClass, /space-y-3\.5/);
  assert.match(styleProfile.headerClass, /gap-2\.5/);
  assert.match(styleProfile.headerClass, /pb-1/);
  assert.match(styleProfile.headerClass, /border-canvas-borderSubtle/);
  assert.match(styleProfile.titleContainerClass, /space-x-2\.5/);
  assert.match(styleProfile.actionClass, /gap-1\.5/);
  assert.match(styleProfile.summaryClass, /bg-canvas-panel/);
  assert.match(styleProfile.summaryClass, /\bp-3\b/);
  assert.match(styleProfile.tableHeadClass, /text-\[10px\]/);
  assert.match(styleProfile.tableHeadClass, /bg-canvas-subtle/);
  assert.match(styleProfile.firstCellClass, /\bpx-3\b/);
  assert.match(styleProfile.firstCellClass, /\bpy-2\b/);
  assert.equal(styleProfile.usesRawCanvasColors, false);
  const initial = await run(`(() => {
    const text=document.body.textContent,buttons=[...document.querySelectorAll('button')];
    const refresh=buttons.find(button=>button.textContent.includes('Yêu cầu Cockpit kiểm tra'));
    const next=buttons.find(button=>button.textContent.trim()==='Trang sau');
    const second=[...document.querySelectorAll('tr')].find(row=>row.textContent.includes('workspace-b'));
    next.click();buttons.find(button=>button.textContent.includes('Mở Cockpit')).click();
    return {text,refreshDisabled:refresh.disabled,second:second.textContent,calls:window.calls};
  })()`);
  assert.match(initial.text, /175%/);
  assert.match(initial.text, /200%/);
  assert.match(initial.text, /Tổng.*dung lượng/);
  assert.match(initial.text, /24 giờ/);
  assert.match(initial.text, /70%/);
  assert.match(initial.text, /Ngoại tuyến/);
  assert.match(initial.text, /id-a/);
  assert.match(initial.text, /workspace-b/);
  assert.match(initial.second, /Chưa xác minh/);
  assert.match(initial.second, /Truy vấn subscription thất bại/);
  assert.match(initial.second, /tạm dừng/);
  assert.doesNotMatch(initial.second, /0%/);
  assert.equal(initial.refreshDisabled, true);
  assert.deepEqual(initial.calls.load, [{ offset: 20, limit: 20, search: '' }]);
  assert.equal(initial.calls.open, 1);
  assert.equal(initial.calls.refresh, 0);
  await run(`window.snapshot={...window.snapshot,capabilities:{...window.snapshot.capabilities,requestRefresh:true}};window.renderPanel()`);
  await waitFor('[...document.querySelectorAll("button")].some(button=>button.textContent.includes("Yêu cầu Cockpit kiểm tra")&&!button.disabled)');
  await run(`(() => {
    [...document.querySelectorAll('button')].find(button=>button.textContent.includes('Yêu cầu Cockpit kiểm tra')).click();
    const input=document.querySelector('input[aria-label="Tìm tài khoản Cockpit"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'id-b');input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await new Promise(resolve => setTimeout(resolve, 50));
  await run('document.querySelector("form").requestSubmit()');
  const calls = await run('window.calls');
  assert.equal(calls.refresh, 1);
  assert.deepEqual(calls.load.at(-1), { offset: 0, limit: 20, search: 'id-b' });
  await run('window.snapshot={...window.snapshot,pool:{...window.snapshot.pool,configured:false},accounts:window.snapshot.accounts.map(account=>({...account,inPool:false}))};window.renderPanel()');
  await waitFor('document.body.textContent.includes("Chưa xác minh thành viên nhóm")');
  assert.equal(await run('document.body.textContent.includes("Ngoài API pool")'), false);
  console.log('Cockpit UI: pooled capacity above 100%, actual 24h window, unknown states, workspace identities, source actions and paging verified.');
  clearTimeout(deadline);
  window.destroy();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(deadline); app.exit(1); });
