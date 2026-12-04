import { app, BrowserWindow, ipcMain, powerMonitor, nativeTheme } from 'electron';
import { startOmniRouteCallMonitor, stopOmniRouteCallMonitor, getCachedRecentCalls } from './omniroute-monitor';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { AppDatabase } from './database';
import { NotificationService, registerWindowsNotificationIdentity } from './notification';
import { TrayManager } from './tray';
import { registerIpcHandlers } from './ipc';
import { startOmniRouteOnAppLaunch } from './omniroute-service';
import { IPC_CHANNELS } from '../shared/ipc-events';
import { QuotaUpdatePayload } from '../shared/types';
import { CommandCodeSessionService, verifyBrowserSession } from './commandcode-session';
import { startBrowserSessionBridge } from './browser-session-bridge';
import { loadBrowserBindings, saveBrowserBindings } from './browser-session-storage';
import { checkAccountQuota } from './quota-checker';
import { startOmniRouteServerLogMonitor, stopOmniRouteServerLogMonitor } from './omniroute-server-logs';
import { isTrustedRendererUrl } from './trusted-renderer';
import { showStartupSplash } from './startup-splash';
import { registerMouseNavigation } from './mouse-navigation';
import { TrayPanelService } from './tray-panel';
import { createTrayPanelSnapshot } from './tray-panel-snapshot';
import { startCockpitDisplayPublisher } from './cockpit-display';
import type { CockpitDisplayPublisher } from './cockpit-display';
import { checkAllStoredQuotaAccounts, checkStoredQuotaAccount } from './quota-account-check';
import { lookupSavedChatGPTAccount } from './account-lookup';
import { QuotaPollingService } from './quota-polling';
import { CardVaultService } from './card-vault';
import { createPhonePairingCoordinator, PhonePairingCoordinator } from './card-vault-phone';
import { createPhoneApprovalService, PhoneApprovalService } from './phone-approval';
import { startPhoneBridge, PhoneBridgeInstance, loadDistPhoneAssets } from './card-vault-phone-http';
import { resolvePhoneNetwork } from './card-vault-phone-network';
import { readCockpitControlSnapshot, requestCockpitRefresh } from './cockpit-control';
import { openCockpitTools } from './cockpit-client';
import { createOmniRouteAutoHealer, type OmniRouteAutoHealer } from './omniroute-auto-heal';

let mainWindow: BrowserWindow | null = null;
let trayManager: TrayManager | null = null;
const cockpitDisplayState: { publisher: CockpitDisplayPublisher | null } = { publisher: null };
const omniAutoHealState: { healer: OmniRouteAutoHealer | null } = { healer: null };
let db: AppDatabase | null = null;
let dbInitialized = false;
let cardVaultService: CardVaultService | null = null;
let phonePairingCoordinator: PhonePairingCoordinator | null = null;
let phoneApprovalService: PhoneApprovalService | null = null;
let phoneBridgeInstance: PhoneBridgeInstance | null = null;
let phoneNetworkCached: Awaited<ReturnType<typeof resolvePhoneNetwork>> | null = null;
let notificationService: NotificationService | null = null;
let quotaPollingInterval: NodeJS.Timeout | null = null;
let quotaPollingStartupTimer: NodeJS.Timeout | null = null;
const quotaAccountPolling: { service?: QuotaPollingService } = {};
let isPollingEnabled = true;
let isPollingRunning = false;
let browserSessions: CommandCodeSessionService | undefined;
let browserBridge: Awaited<ReturnType<typeof startBrowserSessionBridge>> | undefined;
let browserBridgeError: string | undefined;
let ipcHandlersRegistered = false;
let isQuittingApp = false;
let pendingWindowCreation: Promise<BrowserWindow | null> | null = null;

// --- Chống lỗi EPIPE (broken pipe) làm crash main process khi chạy qua npm/concurrently ---
function safeLog(...args: unknown[]): void {
  try {
    if (process.stdout && process.stdout.writable) {
      console.log(...args);
    }
  } catch {
    /* bỏ qua lỗi ghi stdout */
  }
}
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err && err.code === 'EPIPE') return;
});
process.stderr.on('error', (err: NodeJS.ErrnoException) => {
  if (err && err.code === 'EPIPE') return;
});
process.on('uncaughtException', (err: NodeJS.ErrnoException) => {
  if (err && err.code === 'EPIPE') return; // nuốt lỗi EPIPE, không hiện dialog crash
  safeLog('UNCAUGHT EXCEPTION:', err);
});
process.on('unhandledRejection', (reason) => {
  safeLog('UNHANDLED REJECTION:', reason);
});

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
const isDevServer = process.env.NODE_ENV === 'development';

app.setName('Anca');
if (process.platform === 'win32') app.setAppUserModelId('Anca');

// One-time migration: giữ lại dữ liệu cũ khi đổi tên app (userData đổi sang 'Anca')
try {
  const appDataDir = app.getPath('appData');
  const newDir = path.join(appDataDir, 'Anca');
  const legacyDirs = [
    path.join(appDataDir, 'anca'),
    path.join(appDataDir, 'account-management'),
  ];
  const legacyDir = legacyDirs.find((dir) => fs.existsSync(dir));
  if (!fs.existsSync(newDir) && legacyDir) {
    fs.cpSync(legacyDir, newDir, { recursive: true });
  }
} catch (err) {
  console.error('Không thể migrate dữ liệu userData:', err);
}

/** Ensures a non-destroyed main BrowserWindow exists, reusing in-flight startup if pending. */
async function ensureMainWindow(): Promise<BrowserWindow | null> {
  if (isQuittingApp) return null;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  if (pendingWindowCreation) return pendingWindowCreation;
  const creation = createWindow().finally(() => {
    if (pendingWindowCreation === creation) pendingWindowCreation = null;
  });
  pendingWindowCreation = creation;
  return creation;
}

/** Brings the main window forward, recreating or reloading if destroyed or crashed. */
async function focusOrRecreateMainWindow(): Promise<BrowserWindow | null> {
  const target = await ensureMainWindow();
  if (!target || target.isDestroyed()) return null;
  if (target.webContents.isCrashed?.()) {
    target.webContents.reload?.();
  }
  if (target.isMinimized?.()) target.restore();
  if (!target.isVisible()) target.show();
  target.focus?.();
  return target;
}

/** Runs the startup Codex quota sweep inside a single shared DB save/connection batch. */
async function runStartupCodexQuotaSweep(currentDb: AppDatabase): Promise<void> {
  const sweepCodex = async (): Promise<void> => {
    for (let offset = 0; ; offset += 50) {
      const accounts = currentDb.getQuotaAccounts('codex', { limit: 50, offset });
      await Promise.all(
        accounts.map((account) =>
          checkStoredQuotaAccount(account, currentDb, (id) => browserSessions?.markAuthenticationRequired(id), undefined, true)
        )
      );
      if (accounts.length < 50) return;
    }
  };
  await (typeof currentDb.runQuotaSweep === 'function' ? currentDb.runQuotaSweep(sweepCodex) : sweepCodex());
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
  }
}

async function createWindow(): Promise<BrowserWindow | null> {
  const startupAt = performance.now();
  const elapsed = () => `${Math.round(performance.now() - startupAt)}ms`;
  registerWindowsNotificationIdentity();
  const iconPath = path.join(__dirname, '../../assets/anca.png');
  const iconData = fs.readFileSync(iconPath).toString('base64');
  const startupWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 700,
    title: 'Anca - Account & Bank Card',
    icon: process.platform === 'win32' ? path.join(__dirname, '../../assets/anca.ico') : iconPath,
    backgroundColor: '#0a0d14',
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      webviewTag: true,
    },
    autoHideMenuBar: true,
  });
  mainWindow = startupWindow;
  let windowPanel: TrayPanelService | null = null;
  let windowDisplayPublisher: CockpitDisplayPublisher | null = null;
  let crashReloadTimer: NodeJS.Timeout | null = null;
  startupWindow.on('closed', () => {
    if (crashReloadTimer) {
      clearTimeout(crashReloadTimer);
      crashReloadTimer = null;
    }
    cardVaultService?.handleSecurityLifecycleEvent('window_closed');
    windowPanel?.dispose();
    if (windowDisplayPublisher) {
      void windowDisplayPublisher.dispose();
      if (cockpitDisplayState.publisher === windowDisplayPublisher) {
        cockpitDisplayState.publisher = null;
      }
    }
    if (mainWindow === startupWindow) {
      mainWindow = null;
    }
  });
  if (process.platform === 'win32') startupWindow.setAppDetails({
    appId: 'Anca', appIconPath: path.join(__dirname, '../../assets/anca.ico'), appIconIndex: 0,
    relaunchDisplayName: 'Anca',
    relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${app.getAppPath()}"`,
  });
  registerMouseNavigation(startupWindow);

  const splashHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;background:#0a0d14;color:#94a3b8;font:500 13px 'Segoe UI',sans-serif}
    body{display:grid;place-items:center;-webkit-app-region:drag}.content{display:grid;place-items:center}
    .logo-wrap{position:relative;width:160px;height:160px;display:grid;place-items:center}
    .logo-wrap:before,.logo-wrap:after{content:'';position:absolute;inset:0;border:1px solid #38bdf866;border-radius:50%;animation:ripple 2.4s ease-out infinite}
    .logo-wrap:after{animation-delay:1.2s}
    .logo{position:relative;width:116px;height:116px;object-fit:cover;border-radius:50%;box-shadow:0 0 28px #38bdf855;animation:float 2s ease-in-out infinite}
    @keyframes float{50%{transform:scale(1.04)}}@keyframes ripple{0%{transform:scale(.62);opacity:.8}100%{transform:scale(1.35);opacity:0}}
    @media(prefers-reduced-motion:reduce){*,*:before,*:after{animation-duration:4s!important}}
  </style></head><body><main class="content"><div class="logo-wrap"><img class="logo" src="data:image/png;base64,${iconData}" alt="Anca"></div></main></body></html>`;

  try {
    await showStartupSplash(startupWindow, splashHtml);
    if (!startupWindow.isDestroyed()) startupWindow.show();
    safeLog(`[Startup] Splash visible at +${elapsed()}`);
  } catch (error) {
    safeLog('[Startup] Splash screen failed to load.', error);
    if (!startupWindow.isDestroyed()) startupWindow.show();
  }
  if (startupWindow.isDestroyed()) return null;

  startupWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url)) event.preventDefault();
  });
  startupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // The visible shell only needs the database and IPC. The slower optional services are started
  // now and awaited before the handlers that depend on them are registered, so the renderer is
  // never held behind phone discovery or the browser bridge.
  const database = db ?? new AppDatabase();
  db = database;
  const dbReady = dbInitialized
    ? Promise.resolve()
    : database.init().then(() => {
      dbInitialized = true;
    });
  const phoneNetworkRequest = phoneNetworkCached
    ? Promise.resolve(phoneNetworkCached)
    : resolvePhoneNetwork({ configuredOrigin: process.env.ANCA_PHONE_ORIGIN });
  const browserBridgeRequest = browserSessions
    ? Promise.resolve()
    : (async () => {
      try {
        const sessionDb = database;
        const bindingsFile = path.join(app.getPath('userData'), 'browser-sessions.enc');
        browserSessions = new CommandCodeSessionService({
          getAccount: (id) => sessionDb.getQuotaAccountById(id),
          saveCookie: (id, cookie, workspaceId) => { sessionDb.updateQuotaAccount(id, { cookie, workspaceId }); },
          saveQuota: (id, snapshot) => { sessionDb.updateQuotaResult(id, snapshot.status, JSON.stringify(snapshot)); },
          verifySession: verifyBrowserSession,
          checkQuota: checkAccountQuota,
          loadBindings: () => loadBrowserBindings(bindingsFile),
          saveBindings: (bindings) => saveBrowserBindings(bindingsFile, bindings),
          onUpdated: () => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
          },
        });
        browserBridge = await startBrowserSessionBridge(browserSessions);
      } catch {
        browserBridgeError = 'Không mở được kết nối trình duyệt. Hãy thoát các phiên Anca khác rồi mở lại app.';
        safeLog('[BrowserSessionService] Local bridge startup failed.');
      }
    })();

  await dbReady.catch((error) => {
    if (!startupWindow.isDestroyed()) {
      startupWindow.destroy?.();
      if (mainWindow === startupWindow) mainWindow = null;
    }
    throw error;
  });
  safeLog(`[Startup] Database ready at +${elapsed()}`);
  if (startupWindow.isDestroyed()) return null;

  if (!notificationService) {
    notificationService = new NotificationService(db, path.join(app.getPath('userData'), 'quota-notifications.json'));
    notificationService.start();
  }

  // Đảm bảo cửa sổ app luôn ở 100% (không bị ảnh hưởng bởi zoom của webview OmniRoute)
  startupWindow.webContents.setZoomFactor(1);
  startupWindow.webContents.on('did-finish-load', () => {
    if (!startupWindow.isDestroyed()) {
      startupWindow.webContents.setZoomFactor(1);
    }
  });

  startupWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    // Never expose Node/preload into embedded web content and restrict initial webview target.
    delete (webPreferences as { preload?: unknown }).preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    const rawSrc = typeof params?.src === 'string' ? params.src.trim() : '';
    if (rawSrc && rawSrc !== 'about:blank') {
      try {
        if (new URL(rawSrc).origin !== 'http://127.0.0.1:20130') {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    }
  });

  startupWindow.webContents.on('did-fail-load', (_, errorCode, errorDescription, validatedURL) => {
    console.error('LỖI LOAD:', errorCode, errorDescription, validatedURL);
  });
  startupWindow.webContents.on('render-process-gone', (_, details) => {
    safeLog(`[MainWindow] Renderer exited (${details.reason})`);
    if (details.reason === 'clean-exit' || startupWindow.isDestroyed()) return;
    if (crashReloadTimer) clearTimeout(crashReloadTimer);
    crashReloadTimer = setTimeout(() => {
      crashReloadTimer = null;
      if (!startupWindow.isDestroyed() && startupWindow.webContents.isCrashed?.()) {
        startupWindow.webContents.reload?.();
      }
    }, 100);
  });
  startupWindow.webContents.on('console-message', (_, level, message, line, sourceId) => {
    safeLog(`[Renderer Console L${level}]: ${message} (${sourceId}:${line})`);
  });

  const pollingController = {
    isEnabled: () => isPollingEnabled,
    setEnabled: (val: boolean) => {
      isPollingEnabled = val;
      return isPollingEnabled;
    },
  };

  await browserBridgeRequest;
  if (startupWindow.isDestroyed()) return null;
  const quotaAccountDb = db;
  if (!quotaAccountPolling.service) {
    quotaAccountPolling.service = new QuotaPollingService(
      path.join(app.getPath('userData'), 'quota-polling.json'),
      async () => {
        const results = await Promise.allSettled([
          checkAllStoredQuotaAccounts(quotaAccountDb, (accountId) => browserSessions?.markAuthenticationRequired(accountId), undefined, true)
            .finally(() => {
              if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
            }),
          requestCockpitRefresh().then(result => {
            if (!result.success) safeLog('[CockpitQuota] Automatic refresh unavailable.');
          }).finally(() => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.COCKPIT_CHANGED);
          }),
        ]);
        const failures = results.filter(result => result.status === 'rejected');
        if (failures.length > 0) throw new AggregateError(failures.map(result => result.reason), 'Automatic quota checks failed.');
      },
      (error) => safeLog('[QuotaPollingService] Automatic quota check failed.', error),
    );
  }
  const phoneNetwork = await phoneNetworkRequest;
  phoneNetworkCached = phoneNetwork;
  if (startupWindow.isDestroyed()) return null;
  const phoneOrigin = phoneNetwork.origin;
  safeLog(`[PhoneBridge] Network state: ${phoneNetwork.state}${phoneOrigin ? ` | Origin: ${phoneOrigin}` : ''}`);
  if (!phonePairingCoordinator) {
    phonePairingCoordinator = createPhonePairingCoordinator({
      expectedOrigin: phoneOrigin,
      rpId: phoneOrigin ? new URL(phoneOrigin).hostname : '',
    });
  }
  if (!phoneApprovalService) {
    phoneApprovalService = createPhoneApprovalService({
      db,
      phoneOrigin,
      networkState: phoneNetwork.state,
      isBridgeAvailable: () => phoneBridgeInstance !== null,
      coordinator: phonePairingCoordinator,
      onPcApprovalPending: (view) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.CARD_VAULT_APPROVAL_PENDING, view);
        }
      },
      onPcApprovalSettled: (view) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.CARD_VAULT_APPROVAL_SETTLED, view);
        }
      },
    });
  }

  // The phone HTTPS bridge is only needed once a phone actually connects; starting it must not
  // delay the renderer.
  const startPhoneBridgeWhenReady = async () => {
    if (phoneBridgeInstance || !phoneOrigin || !phonePairingCoordinator || !phoneApprovalService) return;
    try {
      const distPhoneDir = path.join(app.getAppPath(), 'dist-phone');
      const staticAssetBytes = loadDistPhoneAssets(distPhoneDir);
      phoneBridgeInstance = await startPhoneBridge({
        coordinator: phonePairingCoordinator,
        approval: phoneApprovalService,
        expectedOrigin: phoneOrigin,
        port: 51890,
        staticAssetBytes,
      });
      safeLog(`[PhoneBridge] Listening on port ${phoneBridgeInstance.port} at +${elapsed()}`);
    } catch (bridgeErr) {
      safeLog('[PhoneBridge] Initialization error:', bridgeErr);
    }
  };

  if (!cardVaultService) {
    const vault = new CardVaultService(db, undefined, undefined, {
      phoneApproval: phoneApprovalService,
    });
    cardVaultService = vault;
    phoneApprovalService.setPairingCompletionHandler((params) => vault.completePhoneSetup(params));
  }
  if (ipcHandlersRegistered && ipcMain?.removeHandler) {
    for (const channel of Object.values(IPC_CHANNELS)) {
      ipcMain.removeHandler(channel);
    }
  }
  registerIpcHandlers(
    db,
    notificationService,
    startupWindow,
    pollingController,
    browserSessions,
    browserBridgeError,
    quotaAccountPolling.service,
    cardVaultService,
    phoneApprovalService,
  );
  ipcHandlersRegistered = true;

  const triggerCardVaultLock = (reason: string) => {
    const result = cardVaultService?.handleSecurityLifecycleEvent(reason);
    const eventReason = reason === 'window_blur' && result?.keptActiveCeremony
      ? 'window_blur_keep_ceremony'
      : reason;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.CARD_VAULT_LOCKED_EVENT, eventReason);
    }
  };

  startupWindow.on('blur', () => triggerCardVaultLock('window_blur'));
  startupWindow.on('minimize', () => triggerCardVaultLock('window_minimize'));
  startupWindow.on('hide', () => triggerCardVaultLock('window_hide'));
  if (!powerMonitor?.listenerCount?.('lock-screen')) {
    powerMonitor?.on?.('lock-screen', () => triggerCardVaultLock('os_lock_screen'));
    powerMonitor?.on?.('suspend', () => triggerCardVaultLock('os_suspend'));
  }

  // Giám sát realtime file log cuộc gọi của OmniRoute (fs.watch + IPC push)
  omniAutoHealState.healer?.stop();
  const autoHealer = createOmniRouteAutoHealer(undefined, {
    onLog: (message) => safeLog(message),
  });
  omniAutoHealState.healer = autoHealer;
  void autoHealer.runNow();
  stopOmniRouteCallMonitor();
  stopOmniRouteServerLogMonitor();
  startOmniRouteCallMonitor(startupWindow, () => autoHealer.notifyActivity());
  startOmniRouteServerLogMonitor((log) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.OMNIROUTE_SERVER_LOG_UPDATE, log);
    }
  });

  // Quota Poller Loop (mỗi 60s khi app mở/hiển thị)
  const runQuotaPoll = async () => {
    if (!isPollingEnabled || isPollingRunning || !mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    // Chỉ poll khi window đang hiển thị để tiết kiệm tài nguyên
    if (!mainWindow.isVisible()) {
      return;
    }

    try {
      isPollingRunning = true;
      if (db) {
        // Kiểm tra toàn bộ ưu tiên dữ liệu Cockpit
        const checkResult = await db.checkAllViaOmni('all', undefined, true, path.join(os.homedir(), '.cockpit_tools'));
        const summary = db.getDashboardSummary();

        const nowIso = new Date().toISOString();
        const payload: QuotaUpdatePayload = {
          success: checkResult.success,
          unknownCount: checkResult.unknownCount,
          error: 'error' in checkResult ? checkResult.error : undefined,
          antigravityChecked: checkResult.antigravityChecked,
          chatgptChecked: checkResult.chatgptChecked,
          at: nowIso,
          summary,
          timestamp: nowIso,
        };

        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.APP_QUOTA_UPDATED, payload);
        }
      }
    } catch (err) {
      safeLog('Lỗi trong chu kỳ polling quota:', err);
    } finally {
      isPollingRunning = false;
    }
  };

  if (quotaPollingStartupTimer) {
    clearTimeout(quotaPollingStartupTimer);
    quotaPollingStartupTimer = null;
  }
  if (quotaPollingInterval) {
    clearInterval(quotaPollingInterval);
    quotaPollingInterval = null;
  }
  // Khởi động poller mỗi 60s (bắt đầu sau 10s đầu tiên)
  quotaPollingStartupTimer = setTimeout(() => {
    quotaPollingStartupTimer = null;
    void runQuotaPoll();
  }, 10000);
  quotaPollingStartupTimer?.unref?.();

  quotaPollingInterval = setInterval(() => {
    void runQuotaPoll();
  }, 60000);
  quotaPollingInterval?.unref?.();

  if (process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    // mainWindow.webContents.openDevTools();
  } else {
    const prodPath = path.join(__dirname, '../../dist/index.html');
    await mainWindow.loadFile(prodPath);
  }
  safeLog(`[Startup] Renderer content loaded at +${elapsed()}`);
  // The splash shares this window; it must never be a mouse Back destination.
  mainWindow.webContents.navigationHistory.clear();
  void startPhoneBridgeWhenReady();
  if (startupWindow.isDestroyed()) return null;
  // The tray is native UI only; building it must not delay the renderer request.
  const quotaDb = db;
  const panel = new TrayPanelService(startupWindow, {
    shortcutPreferencePath: path.join(app.getPath('userData'), 'tray-panel.json'),
    lookupAccount: (email) => lookupSavedChatGPTAccount(email, (address) => quotaDb.getChatGPTLoginByEmail(address)),
    readSnapshot: (recentEmails) => createTrayPanelSnapshot(quotaDb.getQuotaAccounts(undefined, { limit: 50, recentEmails }), getCachedRecentCalls(), quotaDb.getQuotaAccountCount()),
    readCockpitSnapshot: async () => readCockpitControlSnapshot({ offset: 0, limit: 50, search: '' }),
    requestCockpitRefresh: async () => requestCockpitRefresh(),
    openCockpit: async () => openCockpitTools(),
    ensureMainWindow,
    checkQuotas: async () => {
      await quotaDb.syncCodexQuotaAccounts().catch(() => null);
      const result = await checkAllStoredQuotaAccounts(quotaDb, (accountId) => browserSessions?.markAuthenticationRequired(accountId));
      if (!startupWindow.isDestroyed()) startupWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
      return result;
    },
    checkQuotaAccount: async (accountId) => {
      const account = quotaDb.getQuotaAccountById(accountId);
      if (!account) throw new Error('Quota account no longer exists.');
      await checkStoredQuotaAccount(account, quotaDb, (id) => browserSessions?.markAuthenticationRequired(id));
      if (!startupWindow.isDestroyed()) startupWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
    },
  });
  windowPanel = panel;
  await cockpitDisplayState.publisher?.dispose();
  if (startupWindow.isDestroyed()) {
    panel.dispose();
    return null;
  }
  const displayPublisher = startCockpitDisplayPublisher({
    displayPath: path.join(app.getPath('appData'), 'Anca', 'integrations', 'cockpit-display.json'),
    readSnapshot: () => panel.readDisplaySnapshot(),
    onRefreshAll: async () => {
      await Promise.allSettled([panel.checkQuotas(), panel.refreshCockpit()]);
    },
    onRefreshCockpit: () => panel.refreshCockpit(),
    onCheckAccount: async (accountId) => {
      const acc = quotaDb.getQuotaAccountById(accountId);
      if (!acc) return;
      await checkStoredQuotaAccount(acc, quotaDb, (id) => browserSessions?.markAuthenticationRequired(id));
      const targetWindow = mainWindow && !mainWindow.isDestroyed() ? mainWindow : startupWindow;
      if (!targetWindow.isDestroyed()) targetWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
    },
    onOpenApp: () => {
      void focusOrRecreateMainWindow();
    },
    onOpenCockpitTools: () => {
      void openCockpitTools();
    },
    onNavigateTab: async (tab, subSource) => {
      const win = await focusOrRecreateMainWindow();
      if (!win || win.isDestroyed()) return;
      if (win.webContents.isLoadingMainFrame?.()) {
        win.webContents.once('did-finish-load', () => {
          if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.APP_NAVIGATE_TAB, tab, subSource);
        });
        return;
      }
      win.webContents.send(IPC_CHANNELS.APP_NAVIGATE_TAB, tab, subSource);
    },
    onError: (error) => safeLog('[CockpitDisplay] Publish failed:', error instanceof Error ? error.message : String(error)),
  });
  windowDisplayPublisher = displayPublisher;
  cockpitDisplayState.publisher = displayPublisher;
  if (trayManager) {
    trayManager.setMainWindow(startupWindow, panel);
  } else {
    trayManager = new TrayManager(startupWindow, notificationService, panel, { ensureMainWindow });
    trayManager.init();
  }
  void db.syncCodexQuotaAccounts().then(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
    const currentDb = db;
    if (!currentDb) return;
    return runStartupCodexQuotaSweep(currentDb);
  }).catch(() => safeLog('[OmniRouteService] Initial quota refresh failed.'));
  return startupWindow;
}

// Giới hạn single instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    void focusOrRecreateMainWindow();
  });

  void app.whenReady().then(async () => {
    try {
      nativeTheme.themeSource = 'dark';
      // Warm OmniRoute in the background: the tab must not depend on a manual reload to start it.
      startOmniRouteOnAppLaunch((message) => safeLog(`[OmniRouteStartup] ${message}`));
      return await ensureMainWindow();
    } catch (error) {
      safeLog('[Startup] Failed to create main window:', error);
      if (!trayManager && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.destroy?.();
        mainWindow = null;
      }
      if (!trayManager && (!mainWindow || mainWindow.isDestroyed())) {
        app.quit?.();
      }
      return null;
    }
  })?.catch((error: unknown) => {
    safeLog('[Startup] Ready promise failed:', error);
  });

  app.on('before-quit', () => {
    isQuittingApp = true;
    void cockpitDisplayState.publisher?.dispose();
    cockpitDisplayState.publisher = null;
    phoneApprovalService?.dispose();
    phoneApprovalService = null;
    phonePairingCoordinator = null;
    if (phoneBridgeInstance) {
      phoneBridgeInstance.close().catch(() => {});
      phoneBridgeInstance = null;
    }
    cardVaultService?.handleSecurityLifecycleEvent('before_quit');
    quotaAccountPolling.service?.dispose();
    browserBridge?.close();
    omniAutoHealState.healer?.stop();
    omniAutoHealState.healer = null;
    stopOmniRouteCallMonitor();
    stopOmniRouteServerLogMonitor();
    if (quotaPollingStartupTimer) {
      clearTimeout(quotaPollingStartupTimer);
      quotaPollingStartupTimer = null;
    }
    if (quotaPollingInterval) {
      clearInterval(quotaPollingInterval);
      quotaPollingInterval = null;
    }
    if (trayManager) {
      trayManager.setQuitting(true);
    }
    if (notificationService) {
      notificationService.stop();
    }
  });

  app.on('window-all-closed', () => {
    if (isDevServer || !trayManager) {
      app.quit();
      return;
    }
    // Trên Windows giữ chạy nền ở khay hệ thống nếu chưa bấm thoát hoàn toàn
  });

  app.on('activate', () => {
    void focusOrRecreateMainWindow();
  });
}
