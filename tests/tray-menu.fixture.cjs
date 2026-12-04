const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const timeout = setTimeout(() => { console.error('Tray menu fixture timed out'); app.exit(1); }, 22000);
const waitFor = async predicate => {
  const deadline = Date.now() + 5000;
  while (!await predicate()) {
    if (Date.now() > deadline) throw new Error('Tray menu did not reach expected state');
    await new Promise(resolve => setTimeout(resolve, 30));
  }
};

app.whenReady().then(async () => {
  const { TrayManager } = require('../.test-build/main/tray.js');
  const mainWindow = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  await mainWindow.loadURL('data:text/html,<main>Fixture</main>');
  await mainWindow.webContents.executeJavaScript(`window.navigationEvents = []; void require('electron').ipcRenderer.on('app:navigate-tab', (_event, ...args) => window.navigationEvents.push(args));`);
  const loginEntries = new Map();
  const disabledEntries = new Set();
  const launchKey = options => JSON.stringify([options?.path, options?.args]);
  const legacyLaunch = { path: 'wscript.exe', args: [path.join(app.getAppPath(), 'scripts', 'startup.vbs')] };
  loginEntries.set(launchKey(legacyLaunch), true);
  app.getLoginItemSettings = options => ({
    openAtLogin: loginEntries.get(launchKey(options)) ?? false,
    executableWillLaunchAtLogin: true,
    launchItems: [{ ...options, enabled: !disabledEntries.has(launchKey(options)) }],
  });
  const writes = [];
  const ignoreWrite = { value: false };
  app.setLoginItemSettings = options => {
    writes.push(options);
    if (!ignoreWrite.value) loginEntries.set(launchKey(options), options.openAtLogin);
  };
  const calls = [];
  const quotaWork = {};
  const manager = new TrayManager(mainWindow, {
    checkExpiringTrials: () => { calls.push('scan'); return { total: 3, notified: 0, supported: true }; },
  }, { open: () => calls.push('panel'), dispose: () => {}, checkQuotas: () => {
    calls.push('quota');
    return new Promise(resolve => { quotaWork.complete = resolve; });
  } });
  manager.init();
  const area = screen.getPrimaryDisplay().workArea;
  const anchor = { x: area.x + area.width - 20, y: area.y + area.height, width: 16, height: 16 };
  const openMenu = async (bounds = anchor) => {
    manager.tray.emit('right-click', {}, bounds);
    await waitFor(() => manager.menuWindow.isVisible());
    await waitFor(() => manager.menuWindow.webContents.executeJavaScript('document.querySelectorAll("button").length === 9 && !document.querySelector("button:disabled")'));
    return manager.menuWindow;
  };
  const menu = await openMenu();
  menu.webContents.on('console-message', (_event, level, message) => { if (level >= 3) console.error(message); });
  const run = script => menu.webContents.executeJavaScript(script);
  const click = async selector => {
    const point = await run(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); element.scrollIntoView({block:'nearest'}); const r = element.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
    menu.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
    menu.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
  };
  const assertLayout = async () => {
    await waitFor(() => run('document.querySelector("#root").firstElementChild.scrollHeight <= innerHeight'));
    const bounds = menu.getBounds();
    assert.ok(bounds.x >= area.x && bounds.y >= area.y);
    assert.ok(bounds.x + bounds.width <= area.x + area.width);
    assert.ok(bounds.y + bounds.height <= area.y + area.height);
    assert.ok(await run('[...document.querySelectorAll("button")].every(button => { const r=button.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })'), 'all menu actions fit without clipping');
  };
  assert.equal(await run('typeof window.trayMenuAPI'), 'object');
  await waitFor(() => run('document.querySelector("[role=switch]").getAttribute("aria-checked") === "true"'));
  assert.equal(await run('document.querySelector("[role=switch]").getAttribute("aria-checked")'), 'true', 'legacy Anca startup remains visible until changed');
  await click('[role=switch]');
  await waitFor(() => run('document.querySelector("[role=switch]").getAttribute("aria-checked") === "false"'));
  assert.equal(loginEntries.get(launchKey(legacyLaunch)), false);
  await click('[role=switch]');
  await waitFor(() => run('document.querySelector("[role=switch]").getAttribute("aria-checked") === "true"'));
  assert.equal(writes.at(-1).path, process.execPath);
  assert.deepEqual(writes.at(-1).args, [`"${app.getAppPath()}"`]);
  const currentLaunch = { path: process.execPath, args: [`"${app.getAppPath()}"`] };
  disabledEntries.add(launchKey(currentLaunch));
  await openMenu();
  await waitFor(() => run('document.querySelector("[role=switch]").getAttribute("aria-checked") === "false"'));
  disabledEntries.clear();
  await openMenu();
  await waitFor(() => run('document.querySelector("[role=switch]").getAttribute("aria-checked") === "true"'));
  ignoreWrite.value = true;
  await click('[role=switch]');
  await waitFor(() => run('!!document.querySelector("[role=alert]") && !document.querySelector("button:disabled")'));
  assert.equal(await run('document.querySelector("[role=switch]").getAttribute("aria-checked")'), 'true', 'failed Windows write cannot fake a changed toggle');
  await click('[data-action=scan]');
  await waitFor(() => calls.includes('scan'));
  await waitFor(() => run('document.body.textContent.includes("3") && document.body.textContent.includes("thông báo")'));
  assert.equal(menu.isVisible(), true, 'scan feedback stays visible');
  await assertLayout();
  if (process.env.ANCA_TRAY_SCREENSHOT) {
    fs.writeFileSync(process.env.ANCA_TRAY_SCREENSHOT, (await menu.webContents.capturePage()).toPNG());
  }
  for (const action of ['open-app', 'open-quota', 'open-cockpit', 'open-omniroute']) {
    await openMenu();
    await click(`[data-action=${action}]`);
    await waitFor(() => mainWindow.isVisible() && !menu.isVisible());
    if (action !== 'open-app') {
      const events = await mainWindow.webContents.executeJavaScript('window.navigationEvents');
      assert.deepEqual(events.at(-1), [action === 'open-omniroute' ? 'omniroute' : 'quota', action === 'open-cockpit' ? 'cockpit' : 'existing']);
    }
    mainWindow.hide();
  }
  await openMenu();
  await click('[data-action=open-panel]');
  await waitFor(() => calls.includes('panel'));
  await openMenu();
  await click('[data-action=check-quota]');
  await waitFor(() => calls.includes('quota'));
  await openMenu();
  assert.equal(await run('document.querySelector("[data-action=quit]").disabled'), false, 'a slow quota batch cannot lock the reopened menu');
  quotaWork.complete();
  const rejected = await mainWindow.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke('tray-menu:action', 'quit').then(() => false, () => true)`);
  assert.equal(rejected, true, 'other windows cannot invoke privileged menu actions');
  await openMenu({ x: area.x, y: area.y, width: 16, height: 16 });
  await assertLayout();
  const quitEvents = [];
  app.on('before-quit', event => { event.preventDefault(); quitEvents.push('quit'); });
  await click('[data-action=quit]');
  await waitFor(() => quitEvents.length === 1);
  assert.equal(manager.isQuitting, true);
  console.log('PASS: real mouse clicks, preload, navigation, scan feedback, startup verification, protected IPC, content sizing, display edges and quit');
  manager.setQuitting(true);
  manager.tray.destroy();
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
