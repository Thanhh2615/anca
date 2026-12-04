const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const timeout = setTimeout(() => app.exit(1), 15000);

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
    const { TrayPanel } = require(root + '/src/renderer/components/TrayPanel.tsx');
    const clock = { now: 30000 };
    Date.now = () => clock.now;
    const copied = [];
    const checkedQuotaAccounts = [];
    const nativeSetTimeout = window.setTimeout.bind(window);
    let releaseCopyFeedback;
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 1200) {
        const timerId = nativeSetTimeout(() => {}, 60000);
        releaseCopyFeedback = () => { window.clearTimeout(timerId); callback(...args); };
        return timerId;
      }
      return nativeSetTimeout(callback, delay, ...args);
    };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { copied.push(text); } } });
    const pending = {};
    const lookupCalls = [];
    window.trayPanelAPI = {
      onSnapshot: callback => {
        callback({
          accounts: [
            { id: 1, name: 'quick@example.com', provider: 'codex', status: 'OK', checkedAt: 30000, limits: [] },
            { id: 2, name: 'OpenCode Go', provider: 'opencode', status: 'OK', checkedAt: 30000, limits: [] },
          ],
          totalAccounts: 2, recentCalls: [], checking: false, checkResult: null,
        });
        return () => {};
      },
      onHidden: callback => { pending.onHidden = callback; return () => { pending.onHidden = null; }; },
      checkQuotaAccount: async accountId => { checkedQuotaAccounts.push(accountId); },
      act: async action => { if (action === 'hide') pending.onHidden?.(); },
      setCollapsed: async val => { pending.collapsed = val; },
      lookupAccount: email => {
      lookupCalls.push(email);
      if (email === 'pending@example.com' || clock.now >= 60000) return new Promise(resolve => { pending.resolve = resolve; });
      return Promise.resolve({ success: true, email, password: ' demo password ', totp: { token: '287082', expiresAt: 60000 } });
    } };
    const waitFor = async predicate => {
      const deadline = performance.now() + 5000;
      while (!predicate()) {
        if (performance.now() > deadline) throw new Error('Account lookup UI did not settle');
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    };
    createRoot(document.getElementById('root')).render(React.createElement(React.StrictMode, null, React.createElement(TrayPanel)));
    await waitFor(() => document.querySelector('#quick-account-email'));
    await waitFor(() => document.querySelector('[aria-label="Sao chép email quick@example.com"]'));
    assert.equal(getComputedStyle(document.querySelector('header')).webkitAppRegion, 'drag', 'the title bar must drag the frameless window');
    assert.equal(getComputedStyle(document.querySelector('[aria-label="Đóng bảng xem nhanh"]')).webkitAppRegion, 'no-drag', 'the close button must remain clickable');
    const collapseBtn = document.querySelector('[aria-label="Thu gọn cửa sổ"]');
    assert.ok(collapseBtn, 'the collapse button must exist in header beside close button');
    assert.equal(getComputedStyle(collapseBtn).webkitAppRegion, 'no-drag', 'the collapse button must remain clickable');
    collapseBtn.click();
    await waitFor(() => document.querySelector('[aria-label="Mở rộng cửa sổ"]'));
    assert.equal(pending.collapsed, true, 'clicking collapse invokes setCollapsed with true');
    assert.ok(document.querySelector('[aria-label="Sao chép email quick@example.com"]'), 'recent account quota card is shown in collapsed mode');
    assert.equal(document.querySelector('[aria-label="Kiểm tra quota OpenCode Go"]'), null, 'secondary accounts are hidden in collapsed mode');
    assert.equal(document.querySelector('#quick-account-email'), null, 'account lookup is hidden in collapsed mode');
    assert.ok(document.body.textContent.includes('Alt + Shift + W'), 'shortcut toggle remains visible in collapsed mode');
    assert.ok(document.body.textContent.includes('Mở Anca'), 'footer open app remains visible in collapsed mode');
    assert.ok(document.body.textContent.includes('Thoát'), 'footer quit remains visible in collapsed mode');
    document.querySelector('[aria-label="Mở rộng cửa sổ"]').click();
    await waitFor(() => document.querySelector('[aria-label="Thu gọn cửa sổ"]'));
    assert.equal(pending.collapsed, false, 'clicking expand invokes setCollapsed with false');
    await waitFor(() => document.querySelector('#quick-account-email'));
    await waitFor(() => document.querySelector('[aria-label="Kiểm tra quota OpenCode Go"]'));
    const copyEmail = document.querySelector('[aria-label="Sao chép email quick@example.com"]');
    assert.ok(copyEmail, 'the quota Gmail must have a copy button');
    assert.equal(document.querySelector('[aria-label="Sao chép email OpenCode Go"]'), null);
    copyEmail.click();
    await waitFor(() => document.querySelector('[aria-label="Đã sao chép email quick@example.com"]'));
    assert.equal(typeof releaseCopyFeedback, 'function');
    releaseCopyFeedback();
    await waitFor(() => document.querySelector('[aria-label="Sao chép email quick@example.com"]'));
    const reloadQuota = document.querySelector('[aria-label="Kiểm tra quota quick@example.com"]');
    assert.ok(reloadQuota, 'each quota account must have its own refresh button');
    reloadQuota.click();
    await waitFor(() => checkedQuotaAccounts.length === 1);
    assert.deepEqual(checkedQuotaAccounts, [1], 'the refresh button must check only its own account');
    const reloadOtherQuota = document.querySelector('[aria-label="Kiểm tra quota OpenCode Go"]');
    assert.ok(reloadOtherQuota, 'non-email quota accounts must also have a refresh button');
    reloadOtherQuota.click();
    await waitFor(() => checkedQuotaAccounts.length === 2);
    assert.deepEqual(checkedQuotaAccounts, [1, 2]);
    const input = document.querySelector('#quick-account-email');
    const enterEmail = async email => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, email);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => !document.querySelector('button[type="submit"]').disabled);
      document.querySelector('form').requestSubmit();
    };
    await enterEmail('quick@example.com');
    await waitFor(() => document.querySelector('[aria-label="Mật khẩu đã lưu"]'));
    assert.equal(document.querySelector('[aria-label="Mật khẩu đã lưu"]').value, ' demo password ');
    assert.equal(document.querySelector('[aria-label="Mã 2FA"]').textContent, '287082');
    const credentials = document.querySelector('[role="group"][aria-label="Thông tin đăng nhập"]');
    assert.ok(credentials, 'credentials share one compact result panel');
    assert.ok(credentials.contains(document.querySelector('[aria-label="Mật khẩu đã lưu"]')));
    assert.ok(credentials.contains(document.querySelector('[aria-label="Mã 2FA"]')));
    assert.equal(document.querySelector('label[for="quick-account-password"]').textContent, 'Mật khẩu');
    document.querySelector('[aria-label="Sao chép mật khẩu"]').click();
    await waitFor(() => document.querySelector('[aria-label="Đã sao chép mật khẩu"]'));
    document.querySelector('[aria-label="Sao chép mã 2FA"]').click();
    await waitFor(() => document.querySelector('[aria-label="Đã sao chép mã 2FA"]'));
    assert.deepEqual(copied, ['quick@example.com', ' demo password ', '287082']);
    clock.now = 60000;
    await waitFor(() => !document.querySelector('[aria-label="Mã 2FA"]'));
    assert.deepEqual(lookupCalls, ['quick@example.com', 'quick@example.com'], 'expiry must request a new code without clicking Search');
    assert.equal(document.querySelector('[aria-label="Mật khẩu đã lưu"]').value, ' demo password ', 'password stays visible while refreshing');
    await new Promise(resolve => setTimeout(resolve, 550));
    assert.equal(lookupCalls.length, 2, 'only one refresh may be in flight');
    pending.resolve({ success: true, email: 'quick@example.com', password: ' demo password ', totp: { token: '359152', expiresAt: 90000 } });
    pending.resolve = null;
    await waitFor(() => document.querySelector('[aria-label="Mã 2FA"]')?.textContent === '359152');
    assert.ok(document.body.textContent.includes('30s'), 'new code starts a new countdown');
    assert.ok(document.querySelector('[aria-label="Sao chép mã 2FA"]'), 'copy feedback resets for the new code');
    window.dispatchEvent(new Event('blur'));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(document.querySelector('[aria-label="Mật khẩu đã lưu"]').value, ' demo password ', 'switching apps must preserve lookup results');
    clock.now = 90000;
    await waitFor(() => lookupCalls.length === 3);
    assert.equal(lookupCalls[2], 'quick@example.com', 'the next expiry also auto-refreshes');
    document.querySelector('[aria-label="Đóng bảng xem nhanh"]').click();
    await waitFor(() => !document.querySelector('[aria-label="Mật khẩu đã lưu"]'));
    pending.resolve({ success: true, email: 'quick@example.com', password: 'late refresh password', totp: { token: '969429', expiresAt: 120000 } });
    pending.resolve = null;
    clock.now = 120000;
    await new Promise(resolve => setTimeout(resolve, 550));
    assert.equal(document.querySelector('[aria-label="Mật khẩu đã lưu"]'), null, 'a late automatic refresh cannot restore hidden credentials');
    assert.equal(lookupCalls.length, 3, 'hiding the panel stops automatic refreshes');
    await enterEmail('pending@example.com');
    await waitFor(() => pending.resolve);
    document.querySelector('[aria-label="Đóng bảng xem nhanh"]').click();
    pending.resolve({ success: true, email: 'pending@example.com', password: 'late password', totp: null });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(document.querySelector('[aria-label="Mật khẩu đã lưu"]'), null, 'a late response cannot reveal credentials after the panel is hidden');
    return 'PASS';
  })()`);
  assert.equal(result, 'PASS');
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
