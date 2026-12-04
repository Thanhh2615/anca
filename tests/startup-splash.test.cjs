const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const electronPath = require.resolve('electron');
const ipcMain = new EventEmitter();
const views = [];
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: {
  ipcMain,
  WebContentsView: class {
    constructor() {
      this.webContents = { loadURL: async () => {}, close: () => {}, isDestroyed: () => false };
      views.push(this);
    }
    setBounds(bounds) { this.bounds = bounds; }
  },
} };
const { showStartupSplash } = require('../.test-build/main/startup-splash.js');

test('splash stays above renderer navigation until the main frame reports painted content', async () => {
  const window = new EventEmitter();
  const children = [];
  Object.assign(window, {
    webContents: { mainFrame: {} },
    isDestroyed: () => false,
    contentView: {
      addChildView: (view) => children.push(view),
      removeChildView: (view) => children.splice(children.indexOf(view), 1),
    },
    getContentBounds: () => ({ x: 20, y: 30, width: 1280, height: 820 }),
  });
  await showStartupSplash(window, '<main>Splash</main>');
  window.emit('did-finish-load');
  assert.equal(children.length, 1, 'navigation must not remove the visible splash');
  ipcMain.emit('app:renderer-ready', { sender: {}, senderFrame: {} });
  assert.equal(children.length, 1, 'another renderer cannot dismiss the splash');
  assert.deepEqual(views[0].bounds, { x: 0, y: 0, width: 1280, height: 820 });
  ipcMain.emit('app:renderer-ready', { sender: window.webContents, senderFrame: {} });
  assert.equal(children.length, 1, 'a child frame cannot dismiss the splash');
  ipcMain.emit('app:renderer-ready', { sender: window.webContents, senderFrame: window.webContents.mainFrame });
  assert.equal(children.length, 0);
  assert.equal(ipcMain.listenerCount('app:renderer-ready'), 0);
  assert.equal(window.listenerCount('resize'), 0);
});
