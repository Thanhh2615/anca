const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { showStartupSplash } = require('../.test-build/main/startup-splash.js');
const timeout = setTimeout(() => app.exit(1), 15000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  await showStartupSplash(window, '<main>Animated splash</main>');
  assert.equal(window.contentView.children.length, 1);
  const splash = window.contentView.children[0];
  await window.loadURL('data:text/html,<main>Application content ready</main>');
  assert.equal(window.contentView.children[0], splash, 'splash must survive document replacement');
  assert.match(await splash.webContents.executeJavaScript('document.body.innerText'), /Animated splash/);
  await window.webContents.executeJavaScript(`new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      require('electron').ipcRenderer.send('app:renderer-ready');
      resolve();
    }));
  })`);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(window.contentView.children.length, 0, 'painted application replaces splash');
  assert.match(await window.webContents.executeJavaScript('document.body.innerText'), /Application content ready/);
  assert.equal(window.webContents.navigationHistory.canGoBack(), false);
  // Closing during startup must also dispose the overlay without exceptions.
  const closingWindow = new BrowserWindow({ show: false });
  await showStartupSplash(closingWindow, '<main>Startup</main>');
  closingWindow.destroy();
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => {
  console.error(error);
  clearTimeout(timeout);
  app.exit(1);
});
