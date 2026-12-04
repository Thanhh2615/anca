const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-form-fixture-'));
app.setPath('userData', userData);
const timeout = setTimeout(() => app.exit(1), 75000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  window.webContents.on('console-message', (_event, level, message) => { if (level >= 3) console.error(message); });
  await window.loadURL('data:text/html,<div id="root"></div>');
  const result = await window.webContents.executeJavaScript(`(async () => {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const root = ${JSON.stringify(path.resolve(__dirname, '..'))};
    const ts = require(root + '/node_modules/typescript');
    require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText, filename);
    require.extensions['.ts'] = require.extensions['.tsx'];
    require.extensions['.png'] = module => { module.exports = 'logo.png'; };

    const React = require(root + '/node_modules/react');
    const { createRoot } = require(root + '/node_modules/react-dom/client');
    const { FormField, FormError } = require(root + '/src/renderer/components/forms/FormField.tsx');
    const { AddChatGPTModal } = require(root + '/src/renderer/modals/AddChatGPTModal.tsx');
    const { EditChatGPTModal } = require(root + '/src/renderer/modals/EditChatGPTModal.tsx');
    const { AddAntigravityModal } = require(root + '/src/renderer/modals/AddAntigravityModal.tsx');
    const { EditAntigravityModal } = require(root + '/src/renderer/modals/EditAntigravityModal.tsx');
    const { BulkAddAntigravityModal } = require(root + '/src/renderer/modals/BulkAddAntigravityModal.tsx');

    let step = 'init';
    try {
    const wait = () => new Promise(resolve => setTimeout(resolve, 50));
    const waitFor = async (predicate) => {
      const deadline = Date.now() + 5000;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('modal fixture did not settle');
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    };
    const mount = (name, Component, props) => {
      const host = document.createElement('div');
      host.dataset.modal = name;
      document.body.append(host);
      createRoot(host).render(React.createElement(Component, props));
      return host;
    };
    const labels = host => [...host.querySelectorAll('label')].map(label => label.textContent.trim());
    const field = (host, text) => [...host.querySelectorAll('label')].find(label => label.textContent.trim() === text);
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const eq = (actual, expected, message) => { if (actual !== expected) throw new Error(message + ': ' + JSON.stringify(actual) + ' !== ' + JSON.stringify(expected)); };

    const direct = document.createElement('div');
    document.body.append(direct);
    createRoot(direct).render(React.createElement(FormField, { label: 'Direct label' }, React.createElement('input', { id: 'direct-control' })));
    const errorHost = document.createElement('div');
    document.body.append(errorHost);
    const errorRoot = createRoot(errorHost);
    errorRoot.render(React.createElement(FormError, { message: 'Lỗi thử' }));

    const chatgptAccount = {
      id: 7, current_email: 'edit@example.com', password: 'secret', two_factor_secret: 'TOTP',
      trial_start_date: '2026-01-01', trial_end_date: '2026-12-31', status: 'ACTIVE', plan: 'PLUS',
      no_phone_update: 0, notes: 'note',
    };
    const antigravityAccount = {
      id: 8, google_email: 'google@example.com', phone_masked: '0909', password: 'secret',
      two_factor_secret: 'AGY2FA',
      verification_status: 'VERIFIED', quota_plan: 'PRO', created_at: '2026-01-01T00:00:00.000Z',
      trial_end_date: '2026-12-31', notes: 'note',
    };
    let bulkSubmitted = null;
    let chatgptSubmitted = null;
    const addChatGPT = mount('add-chatgpt', AddChatGPTModal, { isOpen: true, onClose: () => {}, onSubmit: async (items) => { chatgptSubmitted = items; } });
    const editChatGPT = mount('edit-chatgpt', EditChatGPTModal, { isOpen: true, onClose: () => {}, account: chatgptAccount, onSubmit: async () => {} });
    const addAntigravity = mount('add-antigravity', AddAntigravityModal, { isOpen: true, onClose: () => {}, onSubmit: async () => {} });
    const editAntigravity = mount('edit-antigravity', EditAntigravityModal, { isOpen: true, onClose: () => {}, account: antigravityAccount, onSubmit: async () => {} });
    const bulkAntigravity = mount('bulk-antigravity', BulkAddAntigravityModal, { isOpen: true, onClose: () => {}, onSubmit: async (items) => { bulkSubmitted = items; } });
    await wait();
    await waitFor(() => field(editAntigravity, 'Số điện thoại')?.parentElement.querySelector('input')?.value === '0909');
    await waitFor(() => field(editChatGPT, 'Ghi chú')?.parentElement.querySelector('input')?.value === 'note');

    step = 'direct';
    eq(document.querySelector('#direct-control').previousElementSibling.textContent, 'Direct label', 'direct label');
    eq(document.querySelector('#direct-control').parentElement.querySelectorAll(':scope > label').length, 1, 'direct field wrapper');
    check(errorHost.textContent.includes('Lỗi thử'), 'FormError text');
    check(errorHost.querySelector('div[class*="p-2.5"]'), 'FormError class');
    errorRoot.render(React.createElement(FormError, { message: null }));
    await wait();
    assert.equal(errorHost.textContent, '');

    const chatgptLabels = labels(addChatGPT);
    step = 'add-chatgpt';
    assert.ok(chatgptLabels.includes('Danh sách tài khoản (email|pass|2fa):'));
    assert.ok(chatgptLabels.includes('Ghi chú chung'));
    const chatgptNote = field(addChatGPT, 'Ghi chú chung');
    assert.ok(chatgptNote.className.includes('flex items-center space-x-1'));
    assert.equal(chatgptNote.parentElement.querySelector('input').previousElementSibling, chatgptNote);
    assert.equal(addChatGPT.querySelector('textarea').required, true);

    const editLabels = labels(editChatGPT);
    step = 'edit-chatgpt';
    ['Mật khẩu', 'Mã 2FA Secret Key', 'Trạng thái tài khoản', 'Gói', 'Ghi chú', 'Không cần update số điện thoại'].forEach(label => assert.ok(editLabels.includes(label), label));
    assert.equal(field(editChatGPT, 'Ghi chú').parentElement.querySelector('input').value, 'note');
    assert.equal(editChatGPT.querySelector('input[type="checkbox"]').checked, false);
    assert.equal(editChatGPT.querySelector('select').value, 'ACTIVE');

    const addAgyLabels = labels(addAntigravity);
    step = 'add-antigravity';
    ['Email Google *', 'Mật khẩu', 'Mã 2FA Secret Key', 'Trạng thái SĐT', 'Gói Quota', 'Ghi chú'].forEach(label => assert.ok(addAgyLabels.includes(label), label));
    const addAgyPhone = field(addAntigravity, 'Số điện thoại (tuỳ chọn)');
    assert.ok(addAgyPhone);
    assert.equal(addAntigravity.querySelectorAll('select').length, 2);
    assert.equal(addAntigravity.querySelector('input[type="date"][required]'), null);

    const editAgyLabels = labels(editAntigravity);
    step = 'edit-antigravity';
    ['Số điện thoại', 'Mật khẩu', 'Mã 2FA Secret Key', 'Trạng thái xác minh', 'Gói Quota', 'Ghi chú'].forEach(label => assert.ok(editAgyLabels.includes(label), label));
    assert.equal(field(editAntigravity, 'Số điện thoại').parentElement.querySelector('input').value, '0909');
    assert.equal(field(editAntigravity, 'Mã 2FA Secret Key').parentElement.querySelector('input').value, 'AGY2FA');
    assert.equal(editAntigravity.querySelectorAll('select').length, 2);

    step = 'bulk-antigravity';
    assert.ok(bulkAntigravity.textContent.includes('tk|mk|2fa|sdt'));
    assert.equal(bulkAntigravity.querySelector('input[type="date"][required]'), null);
    assert.equal(addChatGPT.querySelector('input[type="date"][required]'), null);
    assert.equal(editChatGPT.querySelector('input[type="date"][required]'), null);

    const setReactValue = (el, val) => {
      const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    setReactValue(bulkAntigravity.querySelector('textarea'), 'user1@gmail.com|Pass123|JBSWY3DP|0987654321\\nuser2@gmail.com|Pass456||');
    await wait();
    bulkAntigravity.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.deepEqual(bulkSubmitted, [
      { google_email: 'user1@gmail.com', password: 'Pass123', two_factor_secret: 'JBSWY3DP', phone_masked: '0987654321', verification_status: 'VERIFIED', quota_plan: 'FREE', trial_end_date: undefined, notes: undefined },
      { google_email: 'user2@gmail.com', password: 'Pass456', two_factor_secret: undefined, phone_masked: undefined, verification_status: 'VERIFIED', quota_plan: 'FREE', trial_end_date: undefined, notes: undefined },
    ]);

    setReactValue(addChatGPT.querySelector('textarea'), 'codex1@example.com|SecretPass|TOTPKEY');
    await wait();
    addChatGPT.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.equal(chatgptSubmitted.length, 1);
    assert.equal(chatgptSubmitted[0].original_email, 'codex1@example.com');
    assert.equal(chatgptSubmitted[0].password, 'SecretPass');
    assert.equal(chatgptSubmitted[0].two_factor_secret, 'TOTPKEY');
    assert.equal(chatgptSubmitted[0].trial_end_date, undefined);

    return 'PASS';
    } catch (error) {
      return 'FAIL[' + step + ']: ' + (error && (error.stack || error.message) || String(error));
    }
  })()`);
  assert.equal(result, 'PASS');
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
