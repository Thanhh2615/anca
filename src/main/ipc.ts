import { ipcMain, app, BrowserWindow, dialog, shell } from 'electron';
import * as path from 'path';
import { AppDatabase } from './database';
import { NotificationService } from './notification';
import { checkAntigravityAccount } from './antigravity-checker';
import { checkAllStoredQuotaAccounts, checkStoredQuotaAccount } from './quota-account-check';
import type { QuotaPollingService } from './quota-polling';
import { IPC_CHANNELS } from '../shared/ipc-events';
import { getCachedRecentCalls } from './omniroute-monitor';
import { getTokenUsageStats } from './token-stats';
import { getRecentOmniRouteServerLogs } from './omniroute-server-logs';
import { ensureOmniRouteServer } from './omniroute-service';
import { getOmniRouteStartupSnapshot, subscribeOmniRouteStartup } from './omniroute-startup-status';
import { OmniRouteClient } from './omniroute-client';
import { createAccountSyncService, createCockpitInventorySyncService } from './account-sync';
import { DailyAccountSyncService } from './account-sync-schedule';
import { openCockpitTools, readCockpitAccounts } from './cockpit-client';
import { readCockpitControlSnapshot, requestCockpitRefresh } from './cockpit-control';
import type { CockpitRefreshResult } from '../shared/cockpit';
import { watchCockpitChanges } from './cockpit-watch';
import { getOmoHybridReadOnlySnapshot } from './omo-hybrid-service';
import { createPiWorkersService } from './pi-workers';
import { ancaAi } from './anca-ai';
import { generateTotpToken } from './totp';
import { isTrustedRendererUrl } from './trusted-renderer';
import { parseIpcArguments } from './ipc-validation';
import { CardVaultService } from './card-vault';
import type { PhoneApprovalService } from './phone-approval';
import type { CommandCodeSessionService } from './commandcode-session';
import { callHybridControl } from './omo-hybrid-control-service';
import { registerIntegrationCoreHandlers } from './ipc/integration-core-handlers';
import { registerAccountHandlers } from './ipc/account-handlers';
import { registerCardHandlers } from './ipc/card-handlers';
import { registerVaultHandlers } from './ipc/vault-handlers';
import { registerBinHandlers } from './ipc/bin-handlers';
import { registerSystemDataHandlers } from './ipc/system-data-handlers';
import { registerIntegrationToolsHandlers } from './ipc/integration-tools-handlers';
import { registerSystemAppHandlers } from './ipc/system-app-handlers';
import { registerQuotaHandlers } from './ipc/quota-handlers';
import { registerWindowHandlers } from './ipc/window-handlers';

export function registerIpcHandlers(
  db: AppDatabase,
  notificationService: NotificationService,
  mainWindow: BrowserWindow,
  pollingController?: {
    isEnabled: () => boolean;
    setEnabled: (val: boolean) => boolean;
  },
  browserSessions?: CommandCodeSessionService,
  browserBridgeError?: string,
  quotaAccountPolling?: QuotaPollingService,
  cardVaultServiceInstance?: CardVaultService,
  phoneApproval?: PhoneApprovalService,
): void {
  const cardVault = cardVaultServiceInstance ?? new CardVaultService(db);
  const piWorkers = createPiWorkersService();
  const synchronizeCockpit = createCockpitInventorySyncService(db, readCockpitAccounts);
  const synchronizeAccounts = createAccountSyncService(db, readCockpitAccounts, synchronizeCockpit, () => new OmniRouteClient().getConnections());
  const dailyAccountSync = new DailyAccountSyncService(path.join(app.getPath('userData'), 'account-sync-schedule.json'), async () => {
    const report = await synchronizeAccounts();
    if (!report.success) console.error('[AccountSync] Scheduled synchronization completed with an unavailable source.');
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.COCKPIT_CHANGED);
  }, () => console.error('[AccountSync] Scheduled synchronization failed.'));
  const disposeDailyAccountSync = () => dailyAccountSync.dispose();
  app.once('before-quit', disposeDailyAccountSync);
  mainWindow.once('closed', () => {
    disposeDailyAccountSync();
    app.removeListener('before-quit', disposeDailyAccountSync);
  });
  const cockpitRefreshState: { pending: Promise<CockpitRefreshResult> | null } = { pending: null };
  const disposeCockpitWatcher = watchCockpitChanges(() => {
    if (mainWindow.isDestroyed()) return;
    void synchronizeCockpit().then(async () => {
      await db.syncCodexQuotaAccounts?.().catch(() => null);
    }).catch(() => {
      console.error('[CockpitSync] Failed to synchronize inventory after a source change.');
    }).finally(() => {
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.COCKPIT_CHANGED);
        mainWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
      }
    });
  });
  mainWindow.once('closed', disposeCockpitWatcher);

  const handle: typeof ipcMain.handle = (channel, listener) => ipcMain.handle(channel, (event, ...args) => {
    const frame = event.senderFrame;
    if (
      event.sender !== mainWindow.webContents ||
      !frame ||
      frame !== mainWindow.webContents.mainFrame ||
      !isTrustedRendererUrl(frame.url)
    ) {
      throw new Error('IPC request rejected: untrusted renderer.');
    }
    const parsedArgs = parseIpcArguments(channel, args);
    return listener(event, ...parsedArgs);
  });

  registerIntegrationCoreHandlers(handle, {
    mainWindow,
    getCachedRecentCalls,
    getRecentOmniRouteServerLogs,
    ensureOmniRouteServer,
    getOmniRouteStartupSnapshot,
    subscribeOmniRouteStartup,
    getModelCatalog: () => new OmniRouteClient().getModelCatalog(),
    getOmoHybridReadOnlySnapshot,
    runHybridControl: (method, input) => callHybridControl(method, input, { indexRoot: path.join(app.getPath('userData'), 'omo-hybrid') }),
  });

  registerAccountHandlers(handle, db, { checkAntigravityAccount, generateTotpToken });
  registerCardHandlers(handle, db);
  registerVaultHandlers(handle, { mainWindow, cardVault, phoneApproval, dialog });
  registerBinHandlers(handle);
  registerSystemDataHandlers(handle, db, { mainWindow, dialog });
  registerIntegrationToolsHandlers(handle, db, {
    piWorkers,
    ancaAi,
    synchronizeAccounts,
    synchronizeCockpit,
    cockpitRefreshState,
    openCockpitTools,
    readCockpitControlSnapshot,
    requestCockpitRefresh,
  });
  registerSystemAppHandlers(handle, { app, mainWindow, notificationService, pollingController });
  registerQuotaHandlers(handle, db, {
    mainWindow,
    browserSessions,
    browserBridgeError,
    quotaAccountPolling,
    getTokenUsageStats,
    checkStoredQuotaAccount,
    checkAllStoredQuotaAccounts,
    openExtensionFolder: () => shell.openPath(path.join(app.getAppPath(), 'extension')),
  });
  registerWindowHandlers(handle, mainWindow);
}
