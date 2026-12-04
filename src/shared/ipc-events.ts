import type { HybridControlMethod, HybridControlInput, HybridControlOutput } from './omo-hybrid-control';
import {
  ChatGPTAccount,
  AntigravityAccount,
  BankCard,
  ActivityLog,
  CardRecommendation,
  DashboardSummary,
  CreateChatGPTInput,
  CreateAntigravityInput,
  CreateCardInput,
  ChangeEmailInput,
  ConfirmLinkCardInput,
  CheckResultSaveInput,
  ExpiringAccountItem,
  OmniRouteSyncResult,
  AccountSyncReport,
  QuotaUpdatePayload,
  OmniRouteCallLog,
  OmniRouteServerLog,
  QuotaAccount,
  QuotaSnapshot,
  QuotaProvider,
  CreateQuotaAccountInput,
  UpdateQuotaAccountInput,
  BrowserPairing,
  BrowserSessionState,
  TokenUsageStatsSummary,
  OmniRouteModel,
  ClaudeLoginImportResult,
} from './types';
import type { OmoHybridSnapshot } from './omo-hybrid';
import type { CockpitControlSnapshot, CockpitRefreshResult } from './cockpit';
import type { PiWorkerConfig, PiWorkerDashboard, PiWorkerRunDetail } from './pi-workers';
import type { AncaAiCase, AncaAiCaseInput, AncaAiCaseSummary, AncaAiComparison, AncaAiConfig, AncaAiInspect, AncaAiProbeResult, AncaAiResult, AncaAiRunInput, AncaAiSaveConfigInput, AncaAiSource } from './anca-ai';
import {
  CardVaultResult,
  CardVaultStatus,
  CopyCardNumberInput,
  CopyCardNumberResult,
  CreateCardWithSecretInput,
  CreatePortableRecoveryContainerInput,
  CreatePortableRecoveryContainerResult,
  DeleteProtectedCardInput,
  RestoreVaultFromRecoveryContainerInput,
  RestoreVaultFromRecoveryContainerResult,
  RevealCardNumberInput,
  RevealCardNumberResult,
  StoreCardSecretInput,
  StoreCardSecretResult,
  VerifyPortableRecoveryContainerInput,
  VerifyPortableRecoveryContainerResult,
} from './card-vault';
import type { PhonePairingView, PhonePublicStatus, PhoneConnectionStatus, PhoneApprovalProgress, PhoneApprovalState } from './card-vault-phone';
import type { OmniRouteStartupSnapshot } from './omniroute-startup';

export const IPC_CHANNELS = {
  APP_RENDERER_READY: 'app:renderer-ready',
  APP_NAVIGATE_TAB: 'app:navigate-tab',
  // ChatGPT
  GET_CHATGPT_ACCOUNTS: 'chatgpt:get-all',
  CREATE_CHATGPT_BULK: 'chatgpt:create-bulk',
  UPDATE_CHATGPT: 'chatgpt:update',
  DELETE_CHATGPT: 'chatgpt:delete',
  ARCHIVE_CHATGPT: 'chatgpt:archive',
  RESTORE_CHATGPT: 'chatgpt:restore',
  CHANGE_EMAIL: 'chatgpt:change-email',
  CHECK_CHATGPT_AUTO: 'chatgpt:check-auto',
  GET_2FA_TOKEN: 'chatgpt:get-2fa-token',

  // Antigravity
  GET_ANTIGRAVITY_ACCOUNTS: 'antigravity:get-all',
  CREATE_ANTIGRAVITY: 'antigravity:create',
  CREATE_ANTIGRAVITY_BULK: 'antigravity:create-bulk',
  UPDATE_ANTIGRAVITY: 'antigravity:update',
  DELETE_ANTIGRAVITY: 'antigravity:delete',
  ARCHIVE_ANTIGRAVITY: 'antigravity:archive',
  RESTORE_ANTIGRAVITY: 'antigravity:restore',
  OPEN_ANTIGRAVITY_CHECK: 'antigravity:open-check',
  CHECK_ANTIGRAVITY_AUTO: 'antigravity:check-auto',
  SAVE_ANTIGRAVITY_CHECK_RESULT: 'antigravity:save-check-result',

  // Cards
  GET_CARDS: 'cards:get-all',
  CREATE_CARD: 'cards:create',
  UPDATE_CARD: 'cards:update',
  DELETE_CARD: 'cards:delete',
  RECOMMEND_CARD: 'cards:recommend',
  CONFIRM_LINK_CARD: 'cards:confirm-link',
  LOOKUP_BIN_ONLINE: 'cards:lookup-bin-online',

  // Card Vault Passkey Security
  CARD_VAULT_GET_STATUS: 'card-vault:get-status',
  CARD_VAULT_STORE_NUMBER: 'card-vault:store-number',
  CARD_VAULT_CREATE_WITH_SECRET: 'card-vault:create-with-secret',
  CARD_VAULT_REVEAL_NUMBER: 'card-vault:reveal-number',
  CARD_VAULT_COPY_NUMBER: 'card-vault:copy-number',
  CARD_VAULT_DELETE_PROTECTED_CARD: 'card-vault:delete-protected-card',
  CARD_VAULT_CREATE_RECOVERY_CONTAINER: 'card-vault:create-recovery-container',
  CARD_VAULT_VERIFY_RECOVERY_CONTAINER: 'card-vault:verify-recovery-container',
  CARD_VAULT_RESTORE_FROM_CONTAINER: 'card-vault:restore-from-container',
  CARD_VAULT_LOCKED_EVENT: 'card-vault:locked-event',
  CARD_VAULT_BEGIN_PHONE_PAIRING: 'card-vault:begin-phone-pairing',
  CARD_VAULT_GET_PHONE_PAIRING_STATUS: 'card-vault:get-phone-pairing-status',
  CARD_VAULT_GET_PHONE_CONNECTION: 'card-vault:get-phone-connection',
  CARD_VAULT_CONFIRM_PHONE_CANDIDATE: 'card-vault:confirm-phone-candidate',
  CARD_VAULT_CANCEL_PHONE_PAIRING: 'card-vault:cancel-phone-pairing',
  CARD_VAULT_APPROVAL_PENDING: 'card-vault:approval-pending',
  CARD_VAULT_APPROVAL_SETTLED: 'card-vault:approval-settled',
  CARD_VAULT_CANCEL_APPROVAL: 'card-vault:cancel-approval',

  // Activity Logs
  GET_ACTIVITY_LOGS: 'logs:get-all',
  CLEAR_ACTIVITY_LOGS: 'logs:clear',

  // Summary & Dashboard
  GET_DASHBOARD_SUMMARY: 'dashboard:get-summary',
  GET_EXPIRING_ACCOUNTS: 'dashboard:get-expiring',

  // System & Backup
  APP_EXPORT_DATA: 'app:export-data',
  APP_IMPORT_DATA: 'app:import-data',
  APP_SYNC_OMNIROUTE: 'app:sync-omniroute',
  APP_SYNC_ACCOUNT_SOURCES: 'app:sync-account-sources',
  APP_OPEN_COCKPIT: 'app:open-cockpit',
  COCKPIT_GET_CONTROL_SNAPSHOT: 'cockpit:get-control-snapshot',
  COCKPIT_REQUEST_REFRESH: 'cockpit:request-refresh',
  COCKPIT_SYNC_EXPIRY: 'cockpit:sync-expiry',
  COCKPIT_CHANGED: 'cockpit:changed',
  PI_WORKERS_GET_DASHBOARD: 'pi-workers:get-dashboard',
  ANCA_AI_INSPECT: 'anca-ai:inspect',
  ANCA_AI_SAVE_CONFIG: 'anca-ai:save-config',
  ANCA_AI_PROBE: 'anca-ai:probe',
  MODEL_TRIALS_LIST: 'model-trials:list',
  MODEL_TRIALS_CREATE: 'model-trials:create',
  MODEL_TRIALS_GET: 'model-trials:get',
  MODEL_TRIALS_RUN: 'model-trials:run',
  MODEL_TRIALS_COMPARE: 'model-trials:compare',
  PI_WORKERS_SAVE_CONFIG: 'pi-workers:save-config',
  PI_WORKERS_GET_RUN: 'pi-workers:get-run',
  APP_CHECK_ALL_OMNIROUTE: 'app:check-all-omniroute',
  APP_MINIMIZE_TO_TRAY: 'app:minimize-to-tray',
  APP_GET_VERSION: 'app:get-version',
  APP_CHECK_NOTIFICATIONS: 'app:check-notifications',
  APP_QUOTA_UPDATED: 'app:quota-updated',
  APP_SET_POLLING: 'app:set-polling',
  APP_GET_POLLING_STATE: 'app:get-polling-state',

  OMNIROUTE_CALL_LOG_UPDATE: 'omniroute:call-log-update',
  OMNIROUTE_GET_RECENT_CALLS: 'omniroute:get-recent-calls',
  OMNIROUTE_SERVER_LOG_UPDATE: 'omniroute:server-log-update',
  OMNIROUTE_GET_SERVER_LOGS: 'omniroute:get-server-logs',
  OMNIROUTE_START: 'omniroute:start',
  OMNIROUTE_GET_STARTUP_STATUS: 'omniroute:get-startup-status',
  OMNIROUTE_STARTUP_STATUS: 'omniroute:startup-status',
  OMNIROUTE_GET_MODEL_CATALOG: 'omniroute:get-model-catalog',

  // Hybrid OmO control
  OMO_HYBRID_HUMAN_DECISION: 'omo-hybrid:humanDecision',
  OMO_HYBRID_RECONCILE_OPERATION: 'omo-hybrid:reconcileOperation',
  OMO_HYBRID_STORAGE_INFO: 'omo-hybrid:storageInfo',
  OMO_HYBRID_PRUNE_HISTORY: 'omo-hybrid:pruneHistory',
  OMO_HYBRID_PIN_OPERATION: 'omo-hybrid:pinOperation',
  OMO_HYBRID_PROJECT_CHECKS: 'omo-hybrid:projectChecks',
  OMO_HYBRID_START_PROJECT_CHECKS: 'omo-hybrid:startProjectChecks',
  OMO_HYBRID_INSPECT_PROJECT_CHECKS: 'omo-hybrid:inspectProjectChecks',
  OMO_HYBRID_FLOW_TRACE: 'omo-hybrid:flowTrace',
  OMO_HYBRID_GET_SNAPSHOT: 'omo-hybrid:get-snapshot',
  OMO_HYBRID_CONTROL_INSPECT: 'omo-hybrid:controlInspect',
  OMO_HYBRID_PREVIEW: 'omo-hybrid:preview',
  OMO_HYBRID_APPLY: 'omo-hybrid:apply',
  OMO_HYBRID_CATALOG: 'omo-hybrid:catalog',
  OMO_HYBRID_SAVE_SNAPSHOT: 'omo-hybrid:saveSnapshot',
  OMO_HYBRID_SNAPSHOTS: 'omo-hybrid:snapshots',
  OMO_HYBRID_RESTORE_PATCH: 'omo-hybrid:restorePatch',
  OMO_HYBRID_START_PROBE: 'omo-hybrid:startProbe',
  OMO_HYBRID_START_EVALUATION: 'omo-hybrid:startEvaluation',
  OMO_HYBRID_INSPECT_OPERATION: 'omo-hybrid:inspectOperation',
  OMO_HYBRID_CANCEL_OPERATION: 'omo-hybrid:cancelOperation',
  OMO_HYBRID_OPERATIONS: 'omo-hybrid:operations',
  OMO_HYBRID_FLOWS: 'omo-hybrid:flows',

  // Quota Accounts (Command Code, OpenCode)
  QUOTA_GET_ACCOUNTS: 'quota:get-accounts',
  QUOTA_CREATE_ACCOUNT: 'quota:create-account',
  QUOTA_UPDATE_ACCOUNT: 'quota:update-account',
  QUOTA_DELETE_ACCOUNT: 'quota:delete-account',
  QUOTA_CHECK_ACCOUNT: 'quota:check-account',
  QUOTA_CHECK_ALL: 'quota:check-all',
  QUOTA_GET_AUTO_REFRESH: 'quota:get-auto-refresh',
  QUOTA_SET_AUTO_REFRESH: 'quota:set-auto-refresh',
  QUOTA_SYNC_CODEX: 'quota:sync-codex',
  QUOTA_GET_TOKEN_STATS: 'quota:get-token-stats',
  QUOTA_BROWSER_PAIR: 'quota:browser-pair',
  QUOTA_BROWSER_STATE: 'quota:browser-state',
  QUOTA_BROWSER_DISCONNECT: 'quota:browser-disconnect',
  QUOTA_BROWSER_OPEN_EXTENSION: 'quota:browser-open-extension',
  QUOTA_BROWSER_UPDATED: 'quota:browser-updated',
  QUOTA_LOGIN_CLAUDE: 'quota:login-claude',
  QUOTA_IMPORT_CLAUDE_SESSION: 'quota:import-claude-session',
  QUOTA_SYNC_CLAUDE2API: 'quota:sync-claude2api',

  // Window controls (frameless)
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE_TOGGLE: 'window:maximize-toggle',
  WINDOW_CLOSE: 'window:close',
  WINDOW_IS_MAXIMIZED: 'window:is-maximized',
  WINDOW_MAXIMIZE_CHANGED: 'window:maximize-changed',
} as const;

export interface IElectronAPI {
  getChatGPTAccounts: (filter?: { search?: string; status?: string; isEmailChanged?: boolean; archived?: boolean }) => Promise<ChatGPTAccount[]>;
  createChatGPTAccountsBulk: (items: CreateChatGPTInput[]) => Promise<{ count: number; ids: number[] }>;
  updateChatGPTAccount: (id: number, data: Partial<ChatGPTAccount>) => Promise<boolean>;
  deleteChatGPTAccount: (id: number) => Promise<boolean>;
  archiveChatGPTAccount: (id: number) => Promise<boolean>;
  restoreChatGPTAccount: (id: number) => Promise<boolean>;
  changeChatGPTEmail: (input: ChangeEmailInput) => Promise<boolean>;
  checkChatGPTAuto: (id: number, email: string) => Promise<{ success: boolean; status: 'ALIVE' | 'DIE' | 'UNKNOWN'; plan?: string; error?: string }>;
  get2FAToken: (secret: string) => Promise<{ success: boolean; token?: string; expiresInSeconds?: number; error?: string }>;

  getAntigravityAccounts: (filter?: { search?: string; verificationStatus?: string; archived?: boolean }) => Promise<AntigravityAccount[]>;
  createAntigravityAccount: (data: CreateAntigravityInput) => Promise<number>;
  createAntigravityAccountsBulk: (items: CreateAntigravityInput[]) => Promise<{ count: number; ids: number[] }>;
  updateAntigravityAccount: (id: number, data: Partial<AntigravityAccount>) => Promise<boolean>;
  deleteAntigravityAccount: (id: number) => Promise<boolean>;
  archiveAntigravityAccount: (id: number) => Promise<boolean>;
  restoreAntigravityAccount: (id: number) => Promise<boolean>;
  openAntigravityCheck: (id: number) => Promise<{ success: boolean; status?: 'ALIVE' | 'DIE' | 'UNKNOWN'; quota_plan?: string | null; error?: string }>;
  checkAntigravityAuto: (id: number, google_email: string) => Promise<{ success: boolean; status: 'ALIVE' | 'DIE' | 'UNKNOWN'; quota_plan?: string; error?: string }>;
  saveAntigravityCheckResult: (id: number, data: CheckResultSaveInput) => Promise<AntigravityAccount | null>;

  getCards: (filter?: { search?: string; status?: string }) => Promise<BankCard[]>;
  createCard: (data: CreateCardInput) => Promise<number>;
  updateCard: (id: number, data: Partial<BankCard>) => Promise<boolean>;
  deleteCard: (id: number) => Promise<boolean>;
  recommendCard: () => Promise<CardRecommendation | null>;
  confirmLinkCard: (input: ConfirmLinkCardInput) => Promise<boolean>;
  lookupBinOnline: (bin: string) => Promise<{
    success: boolean;
    bankName: string;
    cardType: 'VISA' | 'MASTERCARD' | 'JCB' | 'AMEX' | 'NAPAS' | 'OTHER';
    source: 'online' | 'offline';
    rawIssuer?: string;
    error?: string;
  }>;

  // Card Vault Passkey Security
  getCardVaultStatus: () => Promise<CardVaultStatus>;
  storeCardNumber: (input: StoreCardSecretInput) => Promise<CardVaultResult<StoreCardSecretResult>>;
  createCardWithSecret: (input: CreateCardWithSecretInput) => Promise<CardVaultResult<{ cardId: number; cardUid: string; hasFullNumber: boolean }>>;
  revealCardNumber: (input: RevealCardNumberInput) => Promise<CardVaultResult<RevealCardNumberResult>>;
  copyCardNumber: (input: CopyCardNumberInput) => Promise<CardVaultResult<CopyCardNumberResult>>;
  deleteProtectedCard: (input: DeleteProtectedCardInput) => Promise<CardVaultResult<{ deleted: true }>>;
  createPortableRecoveryContainer: (input: CreatePortableRecoveryContainerInput) => Promise<CardVaultResult<CreatePortableRecoveryContainerResult>>;
  verifyPortableRecoveryContainer: (input: VerifyPortableRecoveryContainerInput) => Promise<CardVaultResult<VerifyPortableRecoveryContainerResult>>;
  restoreVaultFromRecoveryContainer: (input: RestoreVaultFromRecoveryContainerInput) => Promise<CardVaultResult<RestoreVaultFromRecoveryContainerResult>>;
  onCardVaultLockedEvent: (callback: (reason: string) => void) => () => void;
  beginPhonePairing: () => Promise<PhonePairingView>;
  getPhonePairingStatus: (sessionId?: string) => Promise<{ status: PhonePublicStatus; comparisonCode?: string; candidateId?: string }>;
  getPhoneConnectionStatus: () => Promise<PhoneConnectionStatus>;
  confirmPhoneCandidate: (candidateId: string) => Promise<boolean>;
  cancelPhonePairing: () => Promise<boolean>;
  cancelCardVaultApproval: (requestId: string) => Promise<boolean>;
  onCardVaultApprovalPending: (callback: (view: PhoneApprovalProgress) => void) => () => void;
  onCardVaultApprovalSettled: (callback: (view: { requestId: string; state: PhoneApprovalState }) => void) => () => void;

  getActivityLogs: (limit?: number) => Promise<ActivityLog[]>;
  clearActivityLogs: () => Promise<void>;
  getDashboardSummary: () => Promise<DashboardSummary>;
  getExpiringTrialAccounts: () => Promise<ExpiringAccountItem[]>;
  exportData: () => Promise<{ success: boolean; filePath?: string; canceled?: boolean; error?: string }>;
  importData: () => Promise<{ success: boolean; restoredCount?: number; canceled?: boolean; error?: string }>;
  syncFromOmniRoute: (dbPath?: string) => Promise<OmniRouteSyncResult>;
  syncAccountSources: () => Promise<AccountSyncReport>;
  openCockpitTools: () => Promise<{ success: boolean; error?: string }>;
  getCockpitControlSnapshot: (input?: { offset?: number; limit?: number; search?: string }) => Promise<CockpitControlSnapshot>;
  getPiWorkerDashboard: (input?: { limit?: number }) => Promise<PiWorkerDashboard>;
  inspectAncaAi: (source?: AncaAiSource) => Promise<AncaAiInspect>;
  saveAncaAiConfig: (input: AncaAiSaveConfigInput) => Promise<AncaAiConfig>;
  probeAncaAi: (selection?: Pick<AncaAiConfig, 'source' | 'model' | 'thinking'>) => Promise<AncaAiProbeResult>;
  listModelTrials: () => Promise<AncaAiCaseSummary[]>;
  createModelTrial: (input: AncaAiCaseInput) => Promise<AncaAiCase>;
  getModelTrial: (id: string) => Promise<AncaAiCase>;
  runModelTrial: (input: AncaAiRunInput) => Promise<AncaAiResult>;
  compareModelTrial: (id: string) => Promise<AncaAiComparison>;
  savePiWorkerConfig: (input: PiWorkerConfig) => Promise<PiWorkerConfig>;
  getPiWorkerRun: (id: string) => Promise<PiWorkerRunDetail | null>;
  requestCockpitRefresh: () => Promise<CockpitRefreshResult>;
  syncCockpitExpiry: () => Promise<OmniRouteSyncResult & { warnings: string[] }>;
  onCockpitChanged: (callback: () => void) => () => void;
  checkAllOmniRoute: (target?: 'all' | 'antigravity' | 'chatgpt') => Promise<{ success: boolean; antigravityChecked: number; chatgptChecked: number; converted?: number; unknownCount?: number; error?: string }>;
  minimizeToTray: () => Promise<void>;
  getAppVersion: () => Promise<string>;
  notifyRendererReady: () => void;
  onNavigateToTab: (callback: (tab: 'quota' | 'omniroute', subSource?: string) => void) => () => void;
  checkTrialNotifications: () => Promise<void>;

  setPollingState: (enabled: boolean) => Promise<boolean>;
  getPollingState: () => Promise<boolean>;
  onQuotaUpdated: (callback: (payload: QuotaUpdatePayload) => void) => () => void;

  onOmniRouteCallLog: (callback: (log: OmniRouteCallLog) => void) => () => void;
  getOmniRouteRecentCalls: () => Promise<OmniRouteCallLog[]>;
  onOmniRouteServerLog: (callback: (log: OmniRouteServerLog) => void) => () => void;
  getOmniRouteServerLogs: () => Promise<OmniRouteServerLog[]>;
  startOmniRoute: () => Promise<{ success: true } | { success: false; error: string }>;
  getOmniRouteStartupStatus: () => Promise<OmniRouteStartupSnapshot>;
  onOmniRouteStartupStatus: (callback: (snapshot: OmniRouteStartupSnapshot) => void) => () => void;
  getOmniRouteModelCatalog: () => Promise<OmniRouteModel[]>;
  hybridControl<M extends HybridControlMethod>(method: M, input: HybridControlInput<M>): Promise<HybridControlOutput<M>>;
  getOmoHybridSnapshot: (input?: { projectId?: string; sessionId?: string }) => Promise<OmoHybridSnapshot>;

  getQuotaAccounts: (provider?: QuotaProvider) => Promise<QuotaAccount[]>;
  createQuotaAccount: (input: CreateQuotaAccountInput) => Promise<number>;
  updateQuotaAccount: (id: number, input: UpdateQuotaAccountInput) => Promise<boolean>;
  deleteQuotaAccount: (id: number) => Promise<boolean>;
  checkQuotaAccount: (id: number) => Promise<QuotaSnapshot>;
  checkAllQuotaAccounts: (provider?: QuotaProvider) => Promise<{ success: number; failed: number }>;
  getQuotaAutoRefreshInterval: (legacyInterval?: number) => Promise<number>;
  setQuotaAutoRefreshInterval: (seconds: number) => Promise<number>;
  syncCodexQuotaAccounts: () => Promise<{ success: boolean; count: number; error?: string }>;
  getQuotaTokenStats: () => Promise<TokenUsageStatsSummary>;
  pairQuotaBrowser: (id: number, email: string) => Promise<BrowserPairing>;
  getQuotaBrowserState: (id: number) => Promise<BrowserSessionState>;
  disconnectQuotaBrowser: (id: number) => Promise<void>;
  openQuotaExtensionFolder: () => Promise<void>;
  onQuotaBrowserUpdated: (callback: () => void) => () => void;
  loginClaudeToClaude2Api: (options?: { emailHint?: string; accountId?: number }) => Promise<ClaudeLoginImportResult>;
  importClaudeSessionKey: (rawSessionKey: string, options?: { emailHint?: string; accountId?: number; nameHint?: string }) => Promise<ClaudeLoginImportResult>;
  syncClaude2ApiQuotaAccounts: () => Promise<{ success: boolean; count: number; error?: string }>;

  minimizeWindow: () => Promise<void>;
  toggleMaximizeWindow: () => Promise<boolean>;
  closeWindow: () => Promise<void>;
  isWindowMaximized: () => Promise<boolean>;
  onWindowMaximizeChange: (callback: (maximized: boolean) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI: IElectronAPI;
  }
}
