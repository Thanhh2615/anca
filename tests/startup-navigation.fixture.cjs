const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const timeout = setTimeout(() => app.exit(1), 15000);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  const rendererUrl = 'data:text/html,<main>Application ready</main>';
  await window.loadURL('data:text/html,<main>Anca splash</main>');
  const source = fs.readFileSync(path.join(__dirname, '../src/main/index.ts'), 'utf8');
  const start = source.indexOf('  if (process.env.VITE_DEV_SERVER_URL) {');
  const end = source.indexOf('  void startPhoneBridgeWhenReady();', start);
  assert.ok(start >= 0 && end > start, 'Startup navigation block must exist');
  // Execute the production startup navigation against a real Electron window.
  const loadRenderer = new Function('mainWindow', 'process', 'path', '__dirname', 'safeLog', 'elapsed',
    `return (async () => { ${source.slice(start, end)} })();`);
  await loadRenderer(window, { env: { VITE_DEV_SERVER_URL: rendererUrl } }, path, __dirname, () => {}, () => '0ms');
  window.webContents.navigationHistory.goBack();
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(window.webContents.getURL(), rendererUrl, 'Mouse Back must not return to the startup splash');
  assert.equal(window.webContents.navigationHistory.canGoBack(), false);
  console.log('PASS: Back keeps the application open instead of returning to splash');
  clearTimeout(timeout);
  app.exit(0);
}).catch((error) => {
  console.error(error);
  clearTimeout(timeout);
  app.exit(1);
});
