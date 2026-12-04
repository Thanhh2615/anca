const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-dashboard-fixture-'));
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
    const { ToastProvider } = require(root + '/src/renderer/components/Toast.tsx');
    const { DashboardTab } = require(root + '/src/renderer/tabs/DashboardTab.tsx');

    const accounts = [
      {
        id: 1, name: 'alpha@example.com', provider: 'commandcode', lastStatus: 'OK', lastCheckedAt: Date.now(),
        quotaData: JSON.stringify({
          fiveHour: { used: 1, cap: 4 },
          weekly: { used: 2, cap: 10 },
          monthly: { used: 3, cap: 20 },
        }),
      },
      {
        id: 2, name: 'beta@example.com', provider: 'opencode', lastStatus: 'EXHAUSTED', lastCheckedAt: 0,
        quotaData: null,
      },
    ];
    window.electronAPI = {
      getQuotaAccounts: async () => accounts,
      getOmniRouteRecentCalls: async () => [],
      onOmniRouteCallLog: () => () => {},
    };

    const summary = {
      chatgptTotal: 3, chatgptActive: 2, chatgptExpiringSoon: 0, chatgptExpired: 0, chatgptEmailChanged: 1,
      antigravityTotal: 2, accountsAlive: 4, accountsDie: 0, chatgptSynced: 1, antigravitySynced: 1,
      chatgptManual: 2, antigravityManual: 1, cardsTotal: 0, cardsActive: 0,
    };
    const navigations = [];
    const host = document.createElement('div');
    document.body.append(host);
    createRoot(host).render(React.createElement(ToastProvider, null,
      React.createElement(DashboardTab, {
        summary,
        expiringAccounts: [],
        cards: [],
        onNavigate: tab => navigations.push(tab),
      })));

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const waitFor = async predicate => {
      const deadline = Date.now() + 5000;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('dashboard fixture did not settle');
        await wait(20);
      }
    };
    let step = 'initial';
    try {
      await waitFor(() => host.textContent.includes('alpha@example.com'));
      assert.ok(host.textContent.includes('Tổng Quan Hệ Thống'));

      step = 'metrics';
      assert.ok(host.textContent.includes('ChatGPT Trial Hoạt Động'));
      assert.ok(host.textContent.includes('Kho Nick Antigravity'));
      assert.ok(host.textContent.includes('Kho Thẻ Thanh Toán'));

      step = 'quota-flat';
      const flat = host.textContent;
      assert.ok(flat.includes('2 nick'));
      assert.ok(flat.includes('beta@example.com'));
      assert.ok(flat.includes('Hoạt động'));
      assert.ok(flat.includes('Hết quota'));
      assert.ok(flat.includes('$3.00'));
      assert.ok(flat.includes('$8.00'));
      assert.ok(flat.includes('$17.00'));
      assert.ok(flat.includes('chưa có dữ liệu'));

      step = 'empty-lists';
      assert.ok(flat.includes('Không có tài khoản nào sắp hết hạn.'));
      assert.ok(flat.includes('Chưa có hoạt động nào.'));

      step = 'quota-grouped';
      host.querySelector('button[title="Nhóm theo loại nick (nhà cung cấp)"]').click();
      await wait(50);
      assert.ok(host.textContent.includes('Command Code'));
      assert.ok(host.textContent.includes('OpenCode'));

      step = 'navigate';
      [...host.querySelectorAll('button')].find(button => button.textContent.trim() === 'alpha@example.com').click();
      await wait(20);
      assert.deepEqual(navigations, ['quota']);

      return 'PASS';
    } catch (error) {
      return 'FAIL[' + step + ']: ' + (error && (error.stack || error.message) || String(error));
    }
  })()`);
  assert.equal(result, 'PASS');
  clearTimeout(timeout);
  process.exitCode = 0;
  process.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
