const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

async function renderApplication(storedInterval, search = '') {
  const storage = new Map(storedInterval === null ? [] : [['anca_quota_autorefresh', storedInterval]]);
  const calls = [];
  const rendered = [];
  const react = { createElement: () => ({}), StrictMode: () => null };
  const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/renderer/main.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    exports: {}, console, URLSearchParams,
    document: { getElementById: () => ({}) },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    window: { location: { search }, electronAPI: {
      getQuotaAutoRefreshInterval: async legacy => { calls.push(legacy); return 300; },
    } },
    require: name => ({
      react, 'react-dom/client': { createRoot: () => ({ render: element => rendered.push(element) }) },
      './App': { default: () => null }, './components/TrayPanel': { TrayPanel: () => null }, './index.css': {},
    })[name],
  });
  await new Promise(resolve => setImmediate(resolve));
  return { calls, rendered, storage };
}

test('renderer startup migrates its legacy interval and loads the authoritative background value before rendering', async () => {
  const application = await renderApplication('0');
  assert.deepEqual(application.calls, [0]);
  assert.equal(application.storage.get('anca_quota_autorefresh'), '300');
  assert.equal(application.rendered.length, 1);
});

test('renderer startup uses the one-minute default when no local interval exists', async () => {
  const application = await renderApplication(null);
  assert.deepEqual(application.calls, [60]);
});

test('opening the tray panel cannot migrate or reset the automatic quota interval', async () => {
  const application = await renderApplication('60', '?view=tray');
  assert.deepEqual(application.calls, []);
  assert.equal(application.storage.get('anca_quota_autorefresh'), '60');
  assert.equal(application.rendered.length, 1);
});
