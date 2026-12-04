const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const calls = { windows: [], handlers: new Map(), shownMain: 0, checks: 0, quit: 0 };
const shortcuts = new Map();
const ipcMain = Object.assign(new EventEmitter(), {
  handle: (channel, listener) => calls.handlers.set(channel, listener),
  removeHandler: channel => calls.handlers.delete(channel),
});
class PopupWindow extends EventEmitter {
  constructor(options) {
    super(); this.options = options; this.visible = false; this.destroyed = false;
    this.webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: 'http://localhost:51888/?view=tray' },
      sent: [], send: (channel, payload) => this.webContents.sent.push({ channel, payload }),
      setWindowOpenHandler() {},
    });
    calls.windows.push(this);
  }
  loadURL() { return Promise.resolve(); }
  loadFile() { return Promise.resolve(); }
  isVisible() { return this.visible; }
  isDestroyed() { return this.destroyed; }
  setBounds(bounds) { this.bounds = bounds; }
  getBounds() { return this.bounds || { x: 0, y: 0, width: this.options.width, height: this.options.height }; }
  setOpacity(val) { this.opacity = val; }
  getOpacity() { return this.opacity ?? 1.0; }
  show() { this.visible = true; this.emit('show'); }
  hide() { this.visible = false; this.emit('hide'); }
  focus() {}
  destroy() { this.destroyed = true; this.emit('closed'); }
}
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: {
  BrowserWindow: PopupWindow, ipcMain,
  app: { quit: () => { calls.quit++; } },
  globalShortcut: { register: (key, callback) => { shortcuts.set(key, callback); return true; }, unregister: key => shortcuts.delete(key) },
  screen: { getCursorScreenPoint: () => ({ x: -100, y: 100 }), getDisplayNearestPoint: () => ({ workArea: { x: -1280, y: 0, width: 1280, height: 680 } }) },
}};
process.env.VITE_DEV_SERVER_URL = 'http://localhost:51888';

test('tray panel opens separately, stays inside its display and restricts IPC to its own main frame', async context => {
  const { TrayPanelService } = require('../.test-build/main/tray-panel.js');
  const { TRAY_PANEL_CHANNELS } = require('../.test-build/shared/tray-panel.js');
  const mainWindow = {
    isDestroyed: () => false, isMinimized: () => true, restore: () => {},
    show: () => { calls.shownMain++; }, focus: () => {},
    webContents: { send() {} },
  };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-tray-shortcut-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const preferencePath = path.join(directory, 'tray-panel.json');
  const reads = [];
  const accountChecks = [];
  let finishAccountCheck;
  const options = {
    shortcutPreferencePath: preferencePath,
    readSnapshot: recentEmails => { reads.push(recentEmails); return { accounts: [], totalAccounts: 0, recentCalls: [], checking: false, checkResult: null }; },
    checkQuotas: async () => { calls.checks++; return { success: 1, failed: 0 }; },
    checkQuotaAccount: async accountId => { accountChecks.push(accountId); await new Promise(resolve => { finishAccountCheck = resolve; }); },
    lookupAccount: email => email === 'missing@example.com' ? { success: false, error: 'Not found' } : ({ success: true, email, password: 'saved-password', totp: { token: '123456', expiresAt: 60000 } }),
  };
  const service = new TrayPanelService(mainWindow, options);
  context.after(() => service.dispose());
  service.open({ x: -30, y: 700, width: 24, height: 24 });
  const popup = calls.windows.at(-1);
  popup.emit('ready-to-show');
  assert.equal(popup.isVisible(), true);
  assert.equal(calls.shownMain, 0);
  assert.ok(popup.bounds.x >= -1280 && popup.bounds.x + popup.bounds.width <= 0);
  assert.ok(popup.bounds.y >= 0 && popup.bounds.y + popup.bounds.height <= 680);
  assert.equal(popup.options.webPreferences.nodeIntegration, false);
  assert.equal(popup.options.alwaysOnTop, true);
  assert.equal(popup.options.height, 850);
  assert.match(popup.options.webPreferences.preload, /tray-panel\.js$/);
  const check = calls.handlers.get(TRAY_PANEL_CHANNELS.CHECK);
  const event = { sender: popup.webContents, senderFrame: popup.webContents.mainFrame };
  await assert.rejects(async () => check({ ...event, sender: {} }), /untrusted renderer/i);
  await assert.rejects(async () => check({ ...event, senderFrame: { url: event.senderFrame.url } }), /untrusted renderer/i);
  await assert.rejects(async () => check(event, 'unexpected'), /./);
  await Promise.all([check(event), check(event)]);
  assert.equal(calls.checks, 1);
  const checkQuotaAccount = calls.handlers.get(TRAY_PANEL_CHANNELS.CHECK_ACCOUNT);
  assert.equal(typeof checkQuotaAccount, 'function', 'the tray panel exposes a per-account quota check');
  await assert.rejects(async () => checkQuotaAccount({ ...event, sender: {} }, 12), /untrusted renderer/i);
  await assert.rejects(async () => checkQuotaAccount(event, 0), /./);
  const accountCheck = checkQuotaAccount(event, 12);
  assert.deepEqual(accountChecks, [12], 'the account refresh passes only the selected account ID');
  finishAccountCheck();
  await accountCheck;
  const lookupAccount = calls.handlers.get(TRAY_PANEL_CHANNELS.LOOKUP);
  await assert.rejects(async () => lookupAccount({ ...event, sender: {} }, 'quick@example.com'), /untrusted renderer/i);
  await assert.rejects(async () => lookupAccount(event, 'bad-email'), /./);
  assert.equal((await lookupAccount(event, 'quick@example.com')).totp.token, '123456');
  await lookupAccount(event, 'other@example.com');
  await lookupAccount(event, 'quick@example.com');
  await lookupAccount(event, 'missing@example.com');
  assert.deepEqual(reads.at(-1), ['quick@example.com', 'other@example.com']);
  assert.deepEqual(JSON.parse(fs.readFileSync(preferencePath, 'utf8')).recentAccountEmails, ['quick@example.com', 'other@example.com']);
  assert.doesNotMatch(fs.readFileSync(preferencePath, 'utf8'), /saved-password|123456/);
  const action = calls.handlers.get(TRAY_PANEL_CHANNELS.ACTION);
  await assert.rejects(async () => action(event, 'delete-account'), /./);
  await action(event, 'open-quota');
  assert.equal(calls.shownMain, 1);
  assert.equal(popup.isVisible(), true, 'opening the main app must leave the panel visible');
  service.open({ x: -30, y: 700, width: 24, height: 24 });
  assert.equal(popup.isVisible(), true);
  const draggedBounds = { x: -900, y: 8, width: 408, height: 664 };
  popup.setBounds(draggedBounds);
  popup.emit('blur');
  assert.equal(popup.isVisible(), true, 'switching applications must leave the panel visible');
  popup.webContents.emit('before-input-event', { preventDefault() {} }, { key: 'Escape' });
  assert.equal(popup.isVisible(), true, 'Escape must not dismiss the pinned panel');
  await action(event, 'hide');
  assert.equal(popup.isVisible(), false, 'the explicit X action hides the panel');
  assert.ok(popup.webContents.sent.some(entry => entry.channel === TRAY_PANEL_CHANNELS.HIDDEN));
  assert.equal(typeof shortcuts.get('Alt+Shift+W'), 'function');
  shortcuts.get('Alt+Shift+W')();
  assert.equal(popup.isVisible(), true, 'global shortcut must open even immediately after blur');
  assert.deepEqual(popup.bounds, draggedBounds, 'reopening must keep the user-moved position');
  shortcuts.get('Alt+Shift+W')();
  assert.equal(popup.isVisible(), false, 'pressing the same shortcut again must hide the panel');
  shortcuts.get('Alt+Shift+W')();
  assert.equal(popup.isVisible(), true, 'the next shortcut press must reopen the panel');
  assert.deepEqual(popup.bounds, draggedBounds, 'the next reopen must keep the same position too');
  const setShortcut = calls.handlers.get(TRAY_PANEL_CHANNELS.SHORTCUT);
  await setShortcut(event, false);
  assert.equal(shortcuts.size, 0);
  assert.equal(JSON.parse(fs.readFileSync(preferencePath, 'utf8')).shortcutEnabled, false);
  await setShortcut(event, true);
  assert.equal(shortcuts.size, 1);
  assert.equal(JSON.parse(fs.readFileSync(preferencePath, 'utf8')).shortcutEnabled, true);
  await setShortcut(event, false);
  const setCollapsed = calls.handlers.get(TRAY_PANEL_CHANNELS.SET_COLLAPSED);
  assert.equal(typeof setCollapsed, 'function', 'the tray panel exposes a collapsed toggle IPC');
  await assert.rejects(async () => setCollapsed({ ...event, sender: {} }, true), /untrusted renderer/i);
  await assert.rejects(async () => setCollapsed(event, 'not-a-boolean'), /./);
  await setCollapsed(event, true);
  assert.equal(popup.bounds.height, 430, 'collapsing resizes window to compact height');
  assert.equal(JSON.parse(fs.readFileSync(preferencePath, 'utf8')).collapsed, true, 'collapsed preference is persisted');
  assert.equal(popup.webContents.sent.at(-1).payload.collapsed, true, 'snapshot notifies renderer of collapsed state');

  const setMode = calls.handlers.get(TRAY_PANEL_CHANNELS.SET_MODE);
  assert.equal(typeof setMode, 'function', 'the tray panel exposes a mode toggle IPC');
  await assert.rejects(async () => setMode({ ...event, sender: {} }, 'micro'), /untrusted renderer/i);
  await assert.rejects(async () => setMode(event, 'invalid-mode'), /./);
  await setMode(event, 'micro');
  assert.equal(popup.bounds.height, 130, 'switching to micro mode resizes window to micro height');
  assert.equal(popup.bounds.width, 540, 'switching to micro mode resizes window to micro width');
  assert.equal(JSON.parse(fs.readFileSync(preferencePath, 'utf8')).panelMode, 'micro', 'micro mode preference is persisted');
  assert.equal(popup.webContents.sent.at(-1).payload.panelMode, 'micro', 'snapshot notifies renderer of micro mode');
  assert.equal(popup.webContents.sent.at(-1).payload.collapsed, true, 'micro mode reports collapsed as true');
  await setMode(event, 'mini');
  assert.equal(popup.bounds.height, 430, 'switching to mini mode restores compact height');
  assert.equal(popup.webContents.sent.at(-1).payload.panelMode, 'mini');
  const resizeContent = calls.handlers.get(TRAY_PANEL_CHANNELS.RESIZE_CONTENT);
  assert.equal(typeof resizeContent, 'function', 'the tray panel exposes a content resize IPC');
  await assert.rejects(async () => resizeContent({ ...event, sender: {} }, 420), /untrusted renderer/i);
  await assert.rejects(async () => resizeContent(event, 'not-a-number'), /./);
  await resizeContent(event, 412);
  assert.equal(popup.bounds.height, 412, 'content resize updates window bounds when collapsed');

  const setHovered = calls.handlers.get(TRAY_PANEL_CHANNELS.SET_HOVERED);
  assert.equal(typeof setHovered, 'function', 'the tray panel exposes a hovered state IPC');
  await assert.rejects(async () => setHovered({ ...event, sender: {} }, true), /untrusted renderer/i);
  await assert.rejects(async () => setHovered(event, 'not-a-boolean'), /./);
  await setHovered(event, true);
  assert.equal(popup.getOpacity(), 1.0, 'hovering brings window to 100% opacity');

  const setTranslucent = calls.handlers.get(TRAY_PANEL_CHANNELS.SET_TRANSLUCENT);
  assert.equal(typeof setTranslucent, 'function', 'the tray panel exposes a translucent toggle IPC');
  await assert.rejects(async () => setTranslucent({ ...event, sender: {} }, false), /untrusted renderer/i);
  await assert.rejects(async () => setTranslucent(event, 'not-a-boolean'), /./);
  await setTranslucent(event, false);
  assert.equal(JSON.parse(fs.readFileSync(preferencePath, 'utf8')).translucent, false, 'translucent preference is persisted');
  assert.equal(popup.webContents.sent.at(-1).payload.translucent, false, 'snapshot notifies renderer of translucent state');

  const resizeCorner = calls.handlers.get(TRAY_PANEL_CHANNELS.RESIZE_CORNER);
  assert.equal(typeof resizeCorner, 'function', 'the tray panel exposes a diagonal resize IPC');
  await assert.rejects(async () => resizeCorner({ ...event, sender: {} }, { corner: 'bottom-right', screenX: 0, screenY: 0, phase: 'start' }), /untrusted renderer/i);
  await assert.rejects(async () => resizeCorner(event, { corner: 'invalid', screenX: 0, screenY: 0, phase: 'start' }), /./);

  popup.setBounds({ x: -800, y: 100, width: 408, height: 430 });
  await resizeCorner(event, { corner: 'bottom-right', screenX: 100, screenY: 100, phase: 'start' });
  await resizeCorner(event, { corner: 'bottom-right', screenX: 150, screenY: 150, phase: 'move' });
  assert.equal(popup.bounds.width, 457, 'diagonal dragging resizes width proportionally');
  assert.equal(popup.bounds.height, 482, 'diagonal dragging resizes height maintaining aspect ratio');
  const ratio = popup.bounds.width / popup.bounds.height;
  assert.ok(Math.abs(ratio - (408 / 430)) < 0.01, 'aspect ratio is strictly maintained');

  await resizeCorner(event, { corner: 'bottom-right', screenX: 1000, screenY: 1000, phase: 'move' });
  assert.equal(popup.bounds.width, 612, 'cannot exceed maximum collapsed width');
  assert.equal(popup.bounds.height, 645, 'cannot exceed maximum collapsed height');

  await resizeCorner(event, { corner: 'bottom-right', screenX: -500, screenY: -500, phase: 'move' });
  assert.equal(popup.bounds.width, 320, 'cannot shrink below minimum collapsed width');
  assert.equal(popup.bounds.height, 337, 'cannot shrink below minimum collapsed height');

  await resizeCorner(event, { corner: 'bottom-right', screenX: -500, screenY: -500, phase: 'end' });
  const savedPref = JSON.parse(fs.readFileSync(preferencePath, 'utf8'));
  assert.equal(savedPref.collapsedWidth, 320, 'custom collapsed width is persisted');
  assert.equal(savedPref.collapsedHeight, 337, 'custom collapsed height is persisted');

  const resetSize = calls.handlers.get(TRAY_PANEL_CHANNELS.RESET_SIZE);
  assert.equal(typeof resetSize, 'function', 'the tray panel exposes a reset size IPC');
  await assert.rejects(async () => resetSize({ ...event, sender: {} }), /untrusted renderer/i);
  await resetSize(event);
  assert.equal(popup.bounds.width, 408, 'reset restores default collapsed width');
  assert.equal(popup.bounds.height, 430, 'reset restores default collapsed height');

  // Test micro mode diagonal resizing and reset
  await setMode(event, 'micro');
  assert.equal(popup.bounds.height, 130, 'switch to micro mode');
  assert.equal(popup.bounds.width, 540, 'switch to micro mode width');
  await resizeCorner(event, { corner: 'bottom-right', screenX: 100, screenY: 100, phase: 'start' });
  await resizeCorner(event, { corner: 'bottom-right', screenX: 150, screenY: 150, phase: 'move' });
  const microRatio = popup.bounds.width / popup.bounds.height;
  assert.ok(Math.abs(microRatio - (540 / 130)) < 0.02, 'micro aspect ratio is strictly maintained');
  await resizeCorner(event, { corner: 'bottom-right', screenX: 150, screenY: 150, phase: 'end' });
  const microSaved = JSON.parse(fs.readFileSync(preferencePath, 'utf8'));
  assert.ok(microSaved.microWidth && microSaved.microHeight, 'custom micro dimensions are persisted');
  await resetSize(event);
  assert.equal(popup.bounds.width, 540, 'reset in micro restores default micro width');
  assert.equal(popup.bounds.height, 130, 'reset in micro restores default micro height');
  await setMode(event, 'mini');
  assert.equal(popup.bounds.height, 412, 'restore to mini mode before restart test');

  service.dispose();
  assert.equal(popup.isDestroyed(), true);
  assert.equal(calls.handlers.size, 0);
  assert.equal(shortcuts.size, 0);
  const reopened = new TrayPanelService(mainWindow, options);
  assert.equal(shortcuts.size, 0, 'disabled shortcut stays disabled after app restart');
  reopened.open({ x: -30, y: 700, width: 24, height: 24 });
  const reopenedPopup = calls.windows.at(-1);
  reopenedPopup.emit('ready-to-show');
  assert.equal(reopenedPopup.options.height, 430, 'persisted collapsed state is used when creating window on restart');
  assert.deepEqual(reads.at(-1), ['quick@example.com', 'other@example.com'], 'recent lookup order survives restart and shortcut changes');
  const reopenedSetCollapsed = calls.handlers.get(TRAY_PANEL_CHANNELS.SET_COLLAPSED);
  const reopenedEvent = { sender: reopenedPopup.webContents, senderFrame: reopenedPopup.webContents.mainFrame };
  await reopenedSetCollapsed(reopenedEvent, false);
  assert.equal(reopenedPopup.bounds.height, 664, 'expanding restores window to full work-area bounded height');
  assert.equal(JSON.parse(fs.readFileSync(preferencePath, 'utf8')).collapsed, false, 'expanded state is persisted');

  const reopenedResizeCorner = calls.handlers.get(TRAY_PANEL_CHANNELS.RESIZE_CORNER);
  const reopenedResetSize = calls.handlers.get(TRAY_PANEL_CHANNELS.RESET_SIZE);
  assert.equal(reopenedPopup.bounds.width, 408);
  assert.equal(reopenedPopup.bounds.height, 664);

  await reopenedResizeCorner(reopenedEvent, { corner: 'bottom-right', screenX: 100, screenY: 100, phase: 'start' });
  await reopenedResizeCorner(reopenedEvent, { corner: 'bottom-right', screenX: 50, screenY: 50, phase: 'move' });
  assert.ok(reopenedPopup.bounds.width < 408, 'full window shrinks diagonally');
  const expectedRatio = 408 / 664;
  const actualRatio = reopenedPopup.bounds.width / reopenedPopup.bounds.height;
  assert.ok(Math.abs(actualRatio - expectedRatio) < 0.02, 'full aspect ratio is maintained on resize');

  await reopenedResizeCorner(reopenedEvent, { corner: 'bottom-right', screenX: 50, screenY: 50, phase: 'end' });
  const fullPref = JSON.parse(fs.readFileSync(preferencePath, 'utf8'));
  assert.ok(fullPref.fullWidth && fullPref.fullHeight, 'full custom dimensions are persisted');

  await reopenedResetSize(reopenedEvent);
  assert.equal(reopenedPopup.bounds.width, 408, 'reset in full mode restores default full width');
  assert.equal(reopenedPopup.bounds.height, 664, 'reset in full mode restores work-area bounded full height');
  const resetFullPref = JSON.parse(fs.readFileSync(preferencePath, 'utf8'));
  assert.equal(resetFullPref.fullWidth, undefined);
  assert.equal(resetFullPref.fullHeight, undefined);

  reopened.dispose();
});
