const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const server = http.createServer((_, response) => response.end('<html><body><div id="root"></div></body></html>'));
const timeout = setTimeout(() => app.exit(1), 50000);

app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, width: 560, height: 910, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, offscreen: true } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const rendererHtml = fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8');
  const css = rendererHtml.match(/href="([^\"]+\.css)"/)?.[1];
  assert.ok(css, 'Build the renderer before running the UI fixture');
  await window.webContents.insertCSS(fs.readFileSync(path.resolve(__dirname, '../dist', css.replace(/^\//, '')), 'utf8'));
  await window.webContents.executeJavaScript(`(() => {
    const root = ${JSON.stringify(path.resolve(__dirname, '..'))};
    const fs = require('node:fs'), ts = require(root + '/node_modules/typescript');
    require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText, filename);
    require.extensions['.ts'] = require.extensions['.tsx'];
    const React = require(root + '/node_modules/react');
    const { createRoot } = require(root + '/node_modules/react-dom/client');
    const { AddCardModal } = require(root + '/src/renderer/modals/AddCardModal.tsx');
    const { EditCardModal } = require(root + '/src/renderer/modals/EditCardModal.tsx');
    const { CardsTab } = require(root + '/src/renderer/tabs/CardsTab.tsx');
    const { PhoneApprovalWatcher, CardVaultModals } = require(root + '/src/renderer/modals/CardVaultModals.tsx');
    const { ToastProvider } = require(root + '/src/renderer/components/Toast.tsx');
    window.closed = 0; window.saved = []; window.events = {}; window.lookups = [];
    window.clipboardState = { text: '', reject: false };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { if(window.clipboardState.reject)throw Error('Clipboard denied');window.clipboardState.text=text; } } });
    window.cardFixture = {id:3,alias:'Synthetic Visa',bin_6:'411111',card_last4:'1111',card_type:'VISA',funding_type:'HYBRID',expiry_month_year:'10/31',status:'ACTIVE',usage_count:0,created_at:'',updated_at:''};
    window.connection = {state:'ONLINE',deviceId:'device-phone-123456',deviceLabel:'Test iPhone',lastSeenAt:new Date().toISOString(),phoneUrl:'https://anca.test.ts.net/'};
    window.electronAPI = {
      getPhoneConnectionStatus: async () => window.connection,
      lookupBinOnline: bin => new Promise(resolve => window.lookups.push({bin,resolve})),
      onCardVaultApprovalPending: callback => {window.events.pending=callback;return ()=>{}},
      onCardVaultApprovalSettled: callback => {window.events.settled=callback;return ()=>{}},
      cancelCardVaultApproval: async id => {window.canceled=id;return true},
      onCardVaultLockedEvent: () => () => {},
    };
    window.root = createRoot(document.getElementById('root'));
    window.render = isOpen => window.root.render(React.createElement(ToastProvider,null,
      React.createElement(AddCardModal,{isOpen,vaultStatus:{state:'READY',mode:'V3_PHONE_APPROVAL'},onClose:()=>window.closed++,onSubmit:async input=>window.saved.push(input),onSubmitWithSecret:input=>new Promise(resolve=>{window.saved.push(input);window.releaseSave=resolve})}),
      React.createElement(PhoneApprovalWatcher)));
    window.renderManagement = () => window.root.render(React.createElement(ToastProvider,null,
      React.createElement(CardVaultModals,{mode:{type:'MANAGE_VAULT'},vaultStatus:{state:'READY',mode:'V3_PHONE_APPROVAL',activeCredentialsCount:1},onClose:()=>{},onSuccess:()=>{}})));
    window.renderEdit = () => window.root.render(React.createElement(ToastProvider,null,React.createElement(EditCardModal,{isOpen:true,card:window.cardFixture,onClose:()=>{},onSubmit:async(id,input)=>{window.edited=input}})));
    window.renderCards = () => window.root.render(React.createElement(ToastProvider,null,React.createElement(CardsTab,{cards:[window.cardFixture],loading:false,onRefresh:()=>{},onEditCard:()=>{},onDeleteCard:()=>{},onStatusChange:()=>{},onAddClick:()=>{},onRecommendClick:()=>{},onConfirmLinkClick:()=>{}})));
    window.copyRequests = []; window.revealClosed = 0; window.revealRefreshDone = false;
    window.electronAPI.revealCardNumber = async () => ({success:true,data:{fullPan:'4111111111111111',expiresAt:new Date(Date.now()+60000).toISOString()}});
    window.electronAPI.copyCardNumber = input => {window.copyRequests.push(input);return new Promise(resolve=>{window.releaseCopy=resolve})};
    window.renderReveal = () => {
      function RevealHarness() {
        const [mode,setMode]=React.useState({type:'REVEAL_PAN',card:{...window.cardFixture,card_uid:'synthetic-card-3'}});
        return React.createElement(CardVaultModals,{mode,vaultStatus:{state:'READY',mode:'V3_PHONE_APPROVAL',activeCredentialsCount:1},onClose:()=>{window.revealClosed++;setMode(null)},onSuccess:()=>window.revealRefreshDone?undefined:new Promise(resolve=>{window.finishRevealRefresh=()=>{window.revealRefreshDone=true;resolve()}})});
      }
      window.root.render(React.createElement(ToastProvider,null,React.createElement(RevealHarness)));
    };
    window.field = (placeholder, value) => {const input=[...document.querySelectorAll('input')].find(node=>node.placeholder.startsWith(placeholder));if(!input)throw Error('Missing '+placeholder);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));};
    window.render(true);
  })()`);
  const run = script => window.webContents.executeJavaScript(script);
  const settle = () => new Promise(resolve => setTimeout(resolve, 100));
  const field = async (name, value) => { await run(`window.field(${JSON.stringify(name)},${JSON.stringify(value)})`); await settle(); };
  await settle();
  await run(`document.querySelector('input[type=checkbox]').click()`); await settle();
  assert.ok(await run(`document.body.textContent.includes('Test iPhone')`));
  await field('VD: Thẻ', 'Thẻ thử nghiệm');
  await field('412345', '4111111111111111');
  assert.equal(await run(`document.querySelector('input[placeholder="VD: 457353"]')===null`), true, 'Full-PAN mode must not ask for BIN separately');
  assert.equal(await run(`document.querySelector('input[placeholder="VD: 1234"]')===null`), true, 'Full-PAN mode must not ask for last4 separately');
  await field('12/28', '1031');
  await run(`document.querySelector('[aria-label="Loại thẻ"]').value='HYBRID';document.querySelector('[aria-label="Loại thẻ"]').dispatchEvent(new Event('change',{bubbles:true}))`); await settle();
  await run(`document.querySelector('form').requestSubmit()`); await settle();
  assert.equal(await run('window.saved.length'), 1);
  assert.deepEqual(await run(`({bin:window.saved[0].bin_6,last4:window.saved[0].card_last4,expiry:window.saved[0].expiry_month_year,funding:window.saved[0].funding_type})`), {bin:'411111',last4:'1111',expiry:'10/31',funding:'HYBRID'});
  assert.equal(await run(`document.querySelector('button[aria-label="Đóng thêm thẻ"]').disabled`), true);
  assert.equal(await run(`document.querySelector('input[placeholder="VD: Thẻ Techcombank ảo #01, Visa Cake #2..."]').matches(':disabled')`), true);
  const request = {requestId:'req-1',actionType:'VAULT_CREATE_CARD',cardId:null,maskedCard:'411111••••1111',actionLabel:'Thêm thẻ',comparisonCode:'123456',expiresAt:Date.now()+60000,state:'PENDING_PHONE_APPROVAL',remainingAttempts:5};
  await run(`window.events.pending(${JSON.stringify(request)})`); await settle();
  assert.ok(await run(`document.querySelector('[aria-label="Duyệt thao tác trên iPhone"]').textContent.includes('Nhập PIN trên iPhone')`));
  assert.equal(await run(`document.querySelector('[aria-label="Mã duyệt trên iPhone"]')===null`), true, 'Phone approval must not require a reverse code on the PC');
  assert.equal(await run(`getComputedStyle(document.querySelector('[aria-label="Duyệt thao tác trên iPhone"]')).zIndex`), '80');
  if (process.env.CARD_APPROVAL_SCREENSHOT) fs.writeFileSync(process.env.CARD_APPROVAL_SCREENSHOT, (await window.webContents.capturePage()).toPNG());
  await run(`window.events.settled({requestId:'req-1',state:'CANCELED'});window.releaseSave()`); await settle();
  await run('window.render(false)'); await settle(); await settle();
  await run('window.render(true)'); await settle();
  assert.equal(await run(`document.querySelector('input[type=checkbox]').checked`), false);
  assert.equal(await run(`document.querySelector('input[placeholder="VD: 457353"]').value`), '');
  await run(`document.querySelector('input[type=checkbox]').click()`); await settle();
  for (const pasted of ['4111111111111111,10/31', '4111111111111111 10/31', '4111111111111111\t10/31', '4111 1111 1111 1111|10/2031']) {
    await field('Dán số thẻ', pasted);
    await run(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim()==='Trích xuất').click()`); await settle();
    assert.equal(await run(`document.querySelector('#add-card-full-pan').value`), '4111111111111111', 'Smart Paste must fill the full PAN once for each supported separator');
    assert.equal(await run(`document.querySelector('input[placeholder="12/28"]').value`), '10/31');
  }
  await field('Dán số thẻ', '411111xxxxxx1111|10/31');
  await run(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim()==='Trích xuất').click()`); await settle();
  assert.ok(await run(`document.body.textContent.includes('số thẻ đầy đủ hợp lệ')`), 'A masked paste cannot silently clear the full PAN');
  await run(`document.querySelector('input[type=checkbox]').click()`); await settle();
  window.setSize(430, 620); await settle();
  await run(`document.querySelector('input[type=checkbox]').click()`); await settle();
  const scrollGeometry = await run(`(()=>{const note=document.querySelector('input[placeholder^="Ghi chú riêng"]');note.scrollIntoView({block:'end'});const footer=document.querySelector('button[type=submit]').parentElement.getBoundingClientRect();return{noteBottom:note.getBoundingClientRect().bottom,footerTop:footer.top};})()`);
  assert.ok(scrollGeometry.noteBottom <= scrollGeometry.footerTop, 'Secret note must be scrollable fully above the footer in a small window');
  const geometry = await run(`(()=>{const dialog=document.querySelector('[role=dialog]');const submit=document.querySelector('button[type=submit]').getBoundingClientRect();return {overflow:dialog.scrollWidth>dialog.clientWidth,bottom:submit.bottom,height:innerHeight};})()`);
  assert.equal(geometry.overflow,false);
  assert.ok(geometry.bottom<=geometry.height);
  if (process.env.CARD_ADD_SCREENSHOT) fs.writeFileSync(process.env.CARD_ADD_SCREENSHOT, (await window.webContents.capturePage()).toPNG());
  for (const [width, height] of [[430,620],[360,480]]) {
    window.setSize(width,height); await settle();
    const scrollLayout = await run(`(()=>{const scroller=document.querySelector('[data-card-form-scroll]');scroller.scrollTop=0;const footer=document.querySelector('button[type=submit]').parentElement.getBoundingClientRect();scroller.scrollTop=scroller.scrollHeight;const last=scroller.querySelector('fieldset').lastElementChild.getBoundingClientRect();return{scrollTop:scroller.scrollTop,lastBottom:last.bottom,footerTop:footer.top,footerBottom:footer.bottom,viewport:innerHeight};})()`);
    assert.ok(scrollLayout.scrollTop>0, 'Form body must scroll in a compact window');
    assert.ok(scrollLayout.lastBottom<=scrollLayout.footerTop, 'The complete final section must scroll above the fixed footer');
    assert.ok(scrollLayout.footerBottom<=scrollLayout.viewport, 'Save buttons stay visible');
  }
  if (process.env.CARD_ADD_COMPACT_SCREENSHOT) fs.writeFileSync(process.env.CARD_ADD_COMPACT_SCREENSHOT, (await window.webContents.capturePage()).toPNG());
  await run('window.renderManagement()'); await settle();
  assert.ok(await run(`document.body.textContent.includes('Test iPhone')`));
  assert.equal(await run(`document.body.textContent.includes('Ghép nối thêm thiết bị iPhone khác')`), false);
  await run(`window.connection={...window.connection,state:'OFFLINE',phoneUrl:'http://localhost:51888/'};`);
  await new Promise(resolve => setTimeout(resolve, 3200));
  assert.equal(await run(`document.body.textContent.includes('localhost:51888')`), false, 'Never advertise a stale localhost link to the phone');
  assert.equal(await run(`document.querySelector('img[alt="Mở trang duyệt trên iPhone đã ghép nối"]')!==null`), false);
  assert.ok(await run(`document.body.textContent.includes('Chưa xác định được domain HTTPS')`));
  await run('window.renderEdit()'); await settle();
  await field('12/28', '1031');
  await run(`document.querySelector('form').requestSubmit()`); await settle();
  assert.equal(await run('window.edited.expiry_month_year'), '10/31');
  assert.equal(await run('window.edited.funding_type'), 'HYBRID');
  await run(`window.cardFixture.expiry_month_year='1031';window.renderCards()`); await settle();
  assert.ok(await run(`document.body.textContent.includes('Hybrid')`));
  await run(`document.querySelector('[aria-label="Sao chép hạn thẻ"]').click()`); await settle();
  assert.equal(await run('window.clipboardState.text'), '10/31');
  await run(`window.clipboardState.reject=true;document.querySelector('[aria-label="Sao chép hạn thẻ"]').click()`); await settle();
  assert.ok(await run(`document.body.textContent.includes('Không thể sao chép')`));
  await run('window.renderReveal()'); await settle();
  await run(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='Xác thực qua iPhone').click()`); await settle();
  assert.ok(await run(`document.querySelector('output')?.textContent.includes('4111 1111')`), 'Reveal must display the synthetic card before copying');
  assert.equal(await run(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Sao chép số thẻ vào Clipboard')).disabled`), true, 'Copy must not appear ready while the preceding reveal refresh still holds the action lock');
  await run('window.finishRevealRefresh()'); await settle();
  await run(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Sao chép số thẻ vào Clipboard')).click()`); await settle();
  assert.equal(await run('window.copyRequests.length'), 1, 'Copy from the revealed card must immediately start protected copy without a second PC confirmation');
  assert.deepEqual(await run('window.copyRequests[0]'), {cardId:3,cardUid:'synthetic-card-3',credentialId:undefined});
  assert.equal(await run(`document.querySelector('output')===null`), true, 'Hide the revealed PAN while protected copy awaits approval');
  await run(`window.releaseCopy({success:true,data:{copied:true,ttlSeconds:60}})`); await settle();
  assert.equal(await run('window.revealClosed'), 1);
  assert.ok(await run(`document.body.textContent.includes('60 giây')`));
  console.log('Add-card UI: PAN autofill, locked pending form, approval phases, connection identity, reset and compact viewport passed.');
  clearTimeout(timeout); window.destroy(); server.close(); app.exit(0);
}).catch(error => { console.error(error.stack); clearTimeout(timeout); server.close(); app.exit(1); });
