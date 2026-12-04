const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const timeout = setTimeout(() => app.exit(1), 20000);
const server = http.createServer((_, res) => res.end('<div id="root"></div>'));
app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
  const result = await window.webContents.executeJavaScript(`(async () => {
    const fs = require('fs');
    const assert = require('node:assert/strict');
    const root = ${JSON.stringify(require('node:path').resolve(__dirname, '..'))};
    const ts = require(root + '/node_modules/typescript');
    require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
      compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true}
    }).outputText, filename);
    require.extensions['.ts'] = require.extensions['.tsx'];
    const React = require(root + '/node_modules/react');
    const { createRoot } = require(root + '/node_modules/react-dom/client');
    const { QuotaTab } = require(root + '/src/renderer/tabs/QuotaTab.tsx');
    const { ToastProvider } = require(root + '/src/renderer/components/Toast.tsx');
    const intervals = new Map();
    window.setInterval = (callback, delay) => { intervals.set(delay, callback); return delay; };
    window.clearInterval = (id) => intervals.delete(id);
    const waitFor = async predicate => {
      const deadline = Date.now() + 3000;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('Quota selector did not settle: ' + document.body.textContent);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    };
    const calls = { count: 0, saved: [] };
    window.electronAPI = {
      getQuotaAccounts: async () => [], onQuotaBrowserUpdated: () => () => {},
      setQuotaAutoRefreshInterval: async seconds => { calls.saved.push(seconds); return seconds; },
      checkAllQuotaAccounts: async () => { calls.count++; return {success:0,failed:0}; }
    };
    localStorage.setItem('anca_quota_autorefresh','300');
    createRoot(document.getElementById('root')).render(React.createElement(ToastProvider, null, React.createElement(QuotaTab)));
    await waitFor(() => document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]'));
    const select = document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]');
    const initialValue = select.value;
    select.value = '120';
    select.dispatchEvent(new Event('change', {bubbles:true}));
    await waitFor(() => select.value === '120' && !select.disabled && calls.saved.length === 1);
    [...document.querySelectorAll('button')].find(button => button.textContent.includes('Cockpit · Codex')).click();
    await waitFor(() => document.body.textContent.includes('Cockpit · Quota') && document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]'));
    const cockpitSelect = document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]');
    assert.equal(cockpitSelect.value, '120', 'Cockpit displays the shared background interval');
    cockpitSelect.value = '30';
    cockpitSelect.dispatchEvent(new Event('change', {bubbles:true}));
    await waitFor(() => cockpitSelect.value === '30' && !cockpitSelect.disabled && calls.saved.length === 2);
    [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Anca / OmniRoute').click();
    await waitFor(() => document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]')?.value === '30');
    return { calls, initialValue, selectedValue: document.querySelector('select[aria-label="Chu kỳ tự kiểm tra hạn mức"]').value, intervals: [...intervals.keys()] };
  })()`);
  assert.equal(result.initialValue, '300', 'the selector displays the persisted background interval');
  assert.deepEqual(result.calls.saved, [120, 30]);
  assert.equal(result.selectedValue, '30');
  assert.equal(result.calls.count, 0, 'the renderer must not own automatic upstream checks');
  assert.deepEqual(result.intervals, [10000], 'only the relative-time display uses a renderer timer');
  clearTimeout(timeout);
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); server.close(); app.exit(1); });
