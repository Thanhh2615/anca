import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, IElectronAPI } from '../shared/ipc-events';
import type { PhoneApprovalProgress, PhoneApprovalState } from '../shared/card-vault-phone';
import {
  ChatGPTAccount,
  AntigravityAccount,
  BankCard,
  CreateChatGPTInput,
  CreateAntigravityInput,
  CreateCardInput,
  ChangeEmailInput,
  ConfirmLinkCardInput,
  QuotaUpdatePayload,
  OmniRouteServerLog,
} from '../shared/types';

const api: IElectronAPI = {
  notifyRendererReady: () => ipcRenderer.send(IPC_CHANNELS.APP_RENDERER_READY),
  onNavigateToTab: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, tab: 'quota' | 'omniroute', subSource?: string) => callback(tab, subSource);
    ipcRenderer.on(IPC_CHANNELS.APP_NAVIGATE_TAB, listener);
    return () => { ipcRenderer.removeListener(IPC_CHANNELS.APP_NAVIGATE_TAB, listener); };
  },
  // ChatGPT
  getChatGPTAccounts: (filter) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_CHATGPT_ACCOUNTS, filter),

  createChatGPTAccountsBulk: (items: CreateChatGPTInput[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_CHATGPT_BULK, items),

  updateChatGPTAccount: (id: number, data: Partial<ChatGPTAccount>) =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_CHATGPT, id, data),

  deleteChatGPTAccount: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_CHATGPT, id),

  archiveChatGPTAccount: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.ARCHIVE_CHATGPT, id),

  restoreChatGPTAccount: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.RESTORE_CHATGPT, id),

  changeChatGPTEmail: (input: ChangeEmailInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHANGE_EMAIL, input),

  checkChatGPTAuto: (id: number, email: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHECK_CHATGPT_AUTO, id, email),

  get2FAToken: (secret: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_2FA_TOKEN, secret),

  // Antigravity
  getAntigravityAccounts: (filter) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_ANTIGRAVITY_ACCOUNTS, filter),

  createAntigravityAccount: (data: CreateAntigravityInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_ANTIGRAVITY, data),

  createAntigravityAccountsBulk: (items: CreateAntigravityInput[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_ANTIGRAVITY_BULK, items),

  updateAntigravityAccount: (id: number, data: Partial<AntigravityAccount>) =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_ANTIGRAVITY, id, data),

  deleteAntigravityAccount: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_ANTIGRAVITY, id),

  archiveAntigravityAccount: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.ARCHIVE_ANTIGRAVITY, id),

  restoreAntigravityAccount: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.RESTORE_ANTIGRAVITY, id),

  openAntigravityCheck: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_ANTIGRAVITY_CHECK, id),

  checkAntigravityAuto: (id: number, google_email: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHECK_ANTIGRAVITY_AUTO, id, google_email),

  saveAntigravityCheckResult: (id: number, data) =>
    ipcRenderer.invoke(IPC_CHANNELS.SAVE_ANTIGRAVITY_CHECK_RESULT, id, data),

  // Cards
  getCards: (filter) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_CARDS, filter),

  createCard: (data: CreateCardInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_CARD, data),

  updateCard: (id: number, data: Partial<BankCard>) =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_CARD, id, data),

  deleteCard: (id: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_CARD, id),

  recommendCard: () =>
    ipcRenderer.invoke(IPC_CHANNELS.RECOMMEND_CARD),

  confirmLinkCard: (input: ConfirmLinkCardInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIRM_LINK_CARD, input),

  lookupBinOnline: (bin: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LOOKUP_BIN_ONLINE, bin),

  // Card Vault Passkey Security
  getCardVaultStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_GET_STATUS),




  storeCardNumber: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_STORE_NUMBER, input),

  createCardWithSecret: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_CREATE_WITH_SECRET, input),

  revealCardNumber: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_REVEAL_NUMBER, input),

  copyCardNumber: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_COPY_NUMBER, input),

  deleteProtectedCard: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_DELETE_PROTECTED_CARD, input),





  createPortableRecoveryContainer: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_CREATE_RECOVERY_CONTAINER, input),

  verifyPortableRecoveryContainer: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_VERIFY_RECOVERY_CONTAINER, input),


  restoreVaultFromRecoveryContainer: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_RESTORE_FROM_CONTAINER, input),

  onCardVaultLockedEvent: (callback: (reason: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, reason: string) => callback(reason);
    ipcRenderer.on(IPC_CHANNELS.CARD_VAULT_LOCKED_EVENT, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.CARD_VAULT_LOCKED_EVENT, listener);
  },

  beginPhonePairing: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_BEGIN_PHONE_PAIRING),

  getPhonePairingStatus: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_GET_PHONE_PAIRING_STATUS, sessionId),

  getPhoneConnectionStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_GET_PHONE_CONNECTION),

  confirmPhoneCandidate: (candidateId) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_CONFIRM_PHONE_CANDIDATE, candidateId),

  cancelPhonePairing: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_CANCEL_PHONE_PAIRING),

  cancelCardVaultApproval: (requestId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CARD_VAULT_CANCEL_APPROVAL, requestId),

  onCardVaultApprovalPending: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, view: PhoneApprovalProgress) => callback(view);
    ipcRenderer.on(IPC_CHANNELS.CARD_VAULT_APPROVAL_PENDING, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.CARD_VAULT_APPROVAL_PENDING, listener);
  },

  onCardVaultApprovalSettled: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, view: { requestId: string; state: PhoneApprovalState }) => callback(view);
    ipcRenderer.on(IPC_CHANNELS.CARD_VAULT_APPROVAL_SETTLED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.CARD_VAULT_APPROVAL_SETTLED, listener);
  },

  // Activity Logs
  getActivityLogs: (limit) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_ACTIVITY_LOGS, limit),
  clearActivityLogs: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CLEAR_ACTIVITY_LOGS),

  // Summary & Dashboard
  getDashboardSummary: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_DASHBOARD_SUMMARY),

  getExpiringTrialAccounts: () =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_EXPIRING_ACCOUNTS),

  // System & Backup
  exportData: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_EXPORT_DATA),

  importData: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_IMPORT_DATA),

  syncFromOmniRoute: (dbPath?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SYNC_OMNIROUTE, dbPath),

  syncAccountSources: () => ipcRenderer.invoke(IPC_CHANNELS.APP_SYNC_ACCOUNT_SOURCES),
  openCockpitTools: () => ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_COCKPIT),
  getCockpitControlSnapshot: (input) => ipcRenderer.invoke(IPC_CHANNELS.COCKPIT_GET_CONTROL_SNAPSHOT, input),
  getPiWorkerDashboard: (input) => ipcRenderer.invoke(IPC_CHANNELS.PI_WORKERS_GET_DASHBOARD, input),
  inspectAncaAi: (source) => ipcRenderer.invoke(IPC_CHANNELS.ANCA_AI_INSPECT, source),
  saveAncaAiConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.ANCA_AI_SAVE_CONFIG, input),
  probeAncaAi: (selection) => ipcRenderer.invoke(IPC_CHANNELS.ANCA_AI_PROBE, selection),
  listModelTrials: () => ipcRenderer.invoke(IPC_CHANNELS.MODEL_TRIALS_LIST),
  createModelTrial: (input) => ipcRenderer.invoke(IPC_CHANNELS.MODEL_TRIALS_CREATE, input),
  getModelTrial: (id) => ipcRenderer.invoke(IPC_CHANNELS.MODEL_TRIALS_GET, id),
  runModelTrial: (input) => ipcRenderer.invoke(IPC_CHANNELS.MODEL_TRIALS_RUN, input),
  compareModelTrial: (id) => ipcRenderer.invoke(IPC_CHANNELS.MODEL_TRIALS_COMPARE, id),
  savePiWorkerConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.PI_WORKERS_SAVE_CONFIG, input),
  getPiWorkerRun: (id) => ipcRenderer.invoke(IPC_CHANNELS.PI_WORKERS_GET_RUN, id),
  requestCockpitRefresh: () => ipcRenderer.invoke(IPC_CHANNELS.COCKPIT_REQUEST_REFRESH),
  syncCockpitExpiry: () => ipcRenderer.invoke(IPC_CHANNELS.COCKPIT_SYNC_EXPIRY),
  onCockpitChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.COCKPIT_CHANGED, listener);
    return () => { ipcRenderer.removeListener(IPC_CHANNELS.COCKPIT_CHANGED, listener); };
  },

  checkAllOmniRoute: (target?: 'all' | 'antigravity' | 'chatgpt') =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_CHECK_ALL_OMNIROUTE, target),

  minimizeToTray: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_MINIMIZE_TO_TRAY),

  getAppVersion: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_GET_VERSION),

  checkTrialNotifications: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_CHECK_NOTIFICATIONS),

  setPollingState: (enabled: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_POLLING, enabled),

  getPollingState: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_GET_POLLING_STATE),

  onQuotaUpdated: (callback: (payload: QuotaUpdatePayload) => void) => {
    const listener = (_event: unknown, payload: QuotaUpdatePayload) => callback(payload);
    ipcRenderer.on(IPC_CHANNELS.APP_QUOTA_UPDATED, listener as any);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.APP_QUOTA_UPDATED, listener as any);
  },

  onOmniRouteCallLog: (callback: (log: any) => void) => {
    const listener = (_event: unknown, log: any) => callback(log);
    ipcRenderer.on(IPC_CHANNELS.OMNIROUTE_CALL_LOG_UPDATE, listener as any);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.OMNIROUTE_CALL_LOG_UPDATE, listener as any);
  },
  getOmniRouteRecentCalls: () => ipcRenderer.invoke(IPC_CHANNELS.OMNIROUTE_GET_RECENT_CALLS),
  onOmniRouteServerLog: (callback: (log: OmniRouteServerLog) => void) => {
    const listener = (_event: unknown, log: OmniRouteServerLog) => callback(log);
    ipcRenderer.on(IPC_CHANNELS.OMNIROUTE_SERVER_LOG_UPDATE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.OMNIROUTE_SERVER_LOG_UPDATE, listener);
  },
  getOmniRouteServerLogs: () => ipcRenderer.invoke(IPC_CHANNELS.OMNIROUTE_GET_SERVER_LOGS),
  startOmniRoute: () => ipcRenderer.invoke(IPC_CHANNELS.OMNIROUTE_START),
  getOmniRouteStartupStatus: () => ipcRenderer.invoke(IPC_CHANNELS.OMNIROUTE_GET_STARTUP_STATUS),
  onOmniRouteStartupStatus: (callback) => {
    const listener = (_event: unknown, snapshot: Parameters<typeof callback>[0]) => callback(snapshot);
    ipcRenderer.on(IPC_CHANNELS.OMNIROUTE_STARTUP_STATUS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.OMNIROUTE_STARTUP_STATUS, listener);
  },
  getOmniRouteModelCatalog: () => ipcRenderer.invoke(IPC_CHANNELS.OMNIROUTE_GET_MODEL_CATALOG),
  hybridControl: (method, input) => {
    const channels = { flowTrace: IPC_CHANNELS.OMO_HYBRID_FLOW_TRACE, inspectProjectChecks: IPC_CHANNELS.OMO_HYBRID_INSPECT_PROJECT_CHECKS, startProjectChecks: IPC_CHANNELS.OMO_HYBRID_START_PROJECT_CHECKS, projectChecks: IPC_CHANNELS.OMO_HYBRID_PROJECT_CHECKS, pinOperation: IPC_CHANNELS.OMO_HYBRID_PIN_OPERATION, pruneHistory: IPC_CHANNELS.OMO_HYBRID_PRUNE_HISTORY, storageInfo: IPC_CHANNELS.OMO_HYBRID_STORAGE_INFO, reconcileOperation: IPC_CHANNELS.OMO_HYBRID_RECONCILE_OPERATION, humanDecision: IPC_CHANNELS.OMO_HYBRID_HUMAN_DECISION, controlInspect: IPC_CHANNELS.OMO_HYBRID_CONTROL_INSPECT, preview: IPC_CHANNELS.OMO_HYBRID_PREVIEW, apply: IPC_CHANNELS.OMO_HYBRID_APPLY, catalog: IPC_CHANNELS.OMO_HYBRID_CATALOG, saveSnapshot: IPC_CHANNELS.OMO_HYBRID_SAVE_SNAPSHOT, snapshots: IPC_CHANNELS.OMO_HYBRID_SNAPSHOTS, restorePatch: IPC_CHANNELS.OMO_HYBRID_RESTORE_PATCH, startProbe: IPC_CHANNELS.OMO_HYBRID_START_PROBE, startEvaluation: IPC_CHANNELS.OMO_HYBRID_START_EVALUATION, inspectOperation: IPC_CHANNELS.OMO_HYBRID_INSPECT_OPERATION, cancelOperation: IPC_CHANNELS.OMO_HYBRID_CANCEL_OPERATION, operations: IPC_CHANNELS.OMO_HYBRID_OPERATIONS, flows: IPC_CHANNELS.OMO_HYBRID_FLOWS };
    return ipcRenderer.invoke(channels[method], input);
  },
  getOmoHybridSnapshot: (input) => ipcRenderer.invoke(IPC_CHANNELS.OMO_HYBRID_GET_SNAPSHOT, input),

  getQuotaAccounts: (provider?: any) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_GET_ACCOUNTS, provider),
  createQuotaAccount: (input: any) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_CREATE_ACCOUNT, input),
  updateQuotaAccount: (id: number, input: any) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_UPDATE_ACCOUNT, { id, input }),
  deleteQuotaAccount: (id: number) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_DELETE_ACCOUNT, id),
  checkQuotaAccount: (id: number) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_CHECK_ACCOUNT, id),
  checkAllQuotaAccounts: (provider?: any) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_CHECK_ALL, provider),
  getQuotaAutoRefreshInterval: (legacyInterval) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_GET_AUTO_REFRESH, legacyInterval),
  setQuotaAutoRefreshInterval: (seconds) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_SET_AUTO_REFRESH, seconds),
  syncCodexQuotaAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_SYNC_CODEX),
  syncClaude2ApiQuotaAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_SYNC_CLAUDE2API),
  loginClaudeToClaude2Api: (options) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_LOGIN_CLAUDE, options),
  importClaudeSessionKey: (rawSessionKey, options) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_IMPORT_CLAUDE_SESSION, rawSessionKey, options),
  getQuotaTokenStats: () => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_GET_TOKEN_STATS),
  pairQuotaBrowser: (id, email) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_BROWSER_PAIR, id, email),
  getQuotaBrowserState: (id) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_BROWSER_STATE, id),
  disconnectQuotaBrowser: (id) => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_BROWSER_DISCONNECT, id),
  openQuotaExtensionFolder: () => ipcRenderer.invoke(IPC_CHANNELS.QUOTA_BROWSER_OPEN_EXTENSION),
  onQuotaBrowserUpdated: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.QUOTA_BROWSER_UPDATED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.QUOTA_BROWSER_UPDATED, listener);
  },

  // Window controls (frameless)
  minimizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
  toggleMaximizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MAXIMIZE_TOGGLE),
  closeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
  isWindowMaximized: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
  onWindowMaximizeChange: (callback: (maximized: boolean) => void) => {
    const listener = (_event: unknown, maximized: boolean) => callback(maximized);
    ipcRenderer.on(IPC_CHANNELS.WINDOW_MAXIMIZE_CHANGED, listener as any);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_MAXIMIZE_CHANGED, listener as any);
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);
