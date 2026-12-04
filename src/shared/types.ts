export type AccountStatus = 'ACTIVE' | 'HOLD' | 'EXPIRED' | 'DIE_SUB';

export type CardStatus = 'ACTIVE' | 'BLOCKED' | 'EXPIRED';

export type AntigravityVerificationStatus = 'VERIFIED' | 'UNVERIFIED' | 'PHONE_PENDING' | 'GOOGLE_CHECKPOINT';

export interface OmniRouteOutputTiming {
  version: 1;
  source: 'gateway_sse_output';
  boundary: 'first_to_last_output';
  generationMs: number;
  outputEvents: number;
  complete: true;
  usageSource: 'reported';
  tokenScope: 'observed_output';
}

export interface OmniRouteCallLog {
  id?: string;
  model?: string;
  requestedModel?: string;
  provider?: string;
  account?: string;
  combo?: string;
  package?: string;
  timestamp: string;
  status?: string;
  tokens?: number;
  duration_ms?: number;
  /** Validated OmniRoute summary duration (milliseconds), safe for request-rate fallback. */
  request_duration_ms?: number;
  output_tokens?: number;
  output_timing?: OmniRouteOutputTiming;
  /** Localized call-log provenance; not proof of upstream metering. */
  usage_provenance?: 'reported' | 'estimated' | 'absent' | 'log-derived';
  raw?: any;
}

export interface OmniRouteServerLog {
  id: string;
  timestamp: string;
  level: string;
  component: string;
  message: string;
}

export type AntigravityQuotaPlan = 'FREE' | 'PRO' | 'ENTERPRISE';

export type AntigravityCheckStatus = 'ALIVE' | 'DIE' | 'UNKNOWN';

export type AccountSource = 'MANUAL' | 'OMNIROUTE' | 'COCKPIT' | 'OMNIROUTE_COCKPIT';

export interface CockpitInventoryAccount {
  provider: 'antigravity' | 'codex';
  id: string;
  email: string;
  plan: string | null;
  subscriptionEndDate?: string | null; // YYYY-MM-DD in the local calendar, from Cockpit.
}

export interface AccountSyncReport {
  success: boolean;
  checkedAt: string;
  omniRoute: OmniRouteSyncResult;
  cockpit: OmniRouteSyncResult;
  omniRouteLogin: import('./account-inventory').AccountLoginPlan;
  cockpitLogin: import('./account-inventory').AccountLoginPlan;
  warnings: string[];
}

export interface ChatGPTAccount {
  id: number;
  original_email: string;
  current_email: string;
  password?: string | null;
  two_factor_secret?: string | null;
  is_email_changed: number; // 0 hoặc 1
  no_phone_update?: number; // 0 hoặc 1
  trial_start_date?: string | null; // YYYY-MM-DD
  trial_end_date?: string | null; // YYYY-MM-DD
  status: AccountStatus;
  plan?: string | null;
  check_status?: AntigravityCheckStatus;
  check_health?: string | null;
  check_reason?: string | null;
  last_checked_at?: string | null;
  source: AccountSource;
  synced_at?: string | null;
  linked_card_id?: number | null;
  card_last4?: string | null;
  card_alias?: string | null;
  bank_name?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  is_archived?: number;
  deleted_at?: string | null;
}

export interface AntigravityAccount {
  id: number;
  google_email: string;
  phone_masked?: string | null;
  password?: string | null;
  two_factor_secret?: string | null;
  verification_status: string;
  quota_plan: string;
  trial_end_date?: string | null; // YYYY-MM-DD
  check_status?: AntigravityCheckStatus;
  check_health?: string | null;
  check_reason?: string | null;
  last_checked_at?: string | null;
  source: AccountSource;
  synced_at?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  is_archived?: number;
  deleted_at?: string | null;
  is_used_for_chatgpt?: number;
}

export const CARD_FUNDING_TYPES = ['CREDIT', 'DEBIT', 'HYBRID'] as const;
export type CardFundingType = typeof CARD_FUNDING_TYPES[number];
export const CARD_FUNDING_LABELS: Record<CardFundingType, string> = { CREDIT: 'Credit', DEBIT: 'Debit', HYBRID: 'Hybrid' };

export function isCardFundingType(value: unknown): value is CardFundingType {
  return value === 'CREDIT' || value === 'DEBIT' || value === 'HYBRID';
}

export interface BankCard {
  id: number;
  card_uid?: string;
  alias: string;
  bin_6: string;
  card_last4: string;
  bank_name?: string | null;
  card_type?: string | null; // VISA, MASTERCARD, JCB, v.v.
  funding_type?: CardFundingType | null;
  expiry_month_year?: string | null; // MM/YY
  usage_count: number;
  last_used_at?: string | null;
  status: CardStatus;
  notes?: string | null;
  has_full_number?: boolean;
  has_secret_note?: boolean;
  created_at: string;
  updated_at: string;
  active_linked_accounts_count?: number;
}

export interface ActivityLog {
  id: number;
  action_type: string;
  entity_type: 'CHATGPT' | 'ANTIGRAVITY' | 'CARD' | 'SYSTEM';
  entity_id?: number | null;
  description: string;
  details_json?: string | null;
  created_at: string;
}

export interface CardRecommendation {
  card: BankCard;
  reason: string;
  activeLinksCount: number;
  daysSinceLastUse: number | null;
}

export interface CreateChatGPTInput {
  original_email: string;
  password?: string;
  two_factor_secret?: string;
  trial_start_date?: string;
  trial_end_date?: string | null;
  plan?: string;
  notes?: string;
}

export interface ChangeEmailInput {
  accountId: number;
  newEmail: string;
  notes?: string;
}

export interface ConfirmLinkCardInput {
  accountId: number;
  cardId: number;
}

export interface CreateAntigravityInput {
  google_email: string;
  phone_masked?: string;
  password?: string;
  two_factor_secret?: string;
  verification_status: string;
  quota_plan: string;
  trial_end_date?: string | null;
  notes?: string;
}

export interface CreateCardInput {
  alias: string;
  bin_6: string;
  card_last4: string;
  bank_name?: string;
  card_type?: string;
  funding_type?: CardFundingType;
  expiry_month_year?: string;
  notes?: string;
}

export interface DashboardSummary {
  chatgptTotal: number;
  chatgptActive: number;
  chatgptExpiringSoon: number; // Trong 3 ngày tới
  chatgptExpired: number;
  chatgptEmailChanged: number;
  antigravityTotal: number;
  cardsTotal: number;
  cardsActive: number;
  mostRecentCard?: {
    alias: string;
    bank_name: string | null;
    card_last4: string;
    last_used_at: string;
    daysAgo: number;
    daysAgoText?: string;
  } | null;
  chatgptSynced?: number;
  chatgptManual?: number;
  antigravitySynced?: number;
  antigravityManual?: number;
  chatgptPlans?: {
    FREE: number;
    PLUS: number;
    TEAM: number;
    PRO: number;
    ENTERPRISE: number;
    OTHER: number;
  };
  accountsAlive?: number;
  accountsDie?: number;
  chatgptAlive?: number;
  chatgptDie?: number;
  antigravityAlive?: number;
  antigravityDie?: number;
}

export interface CheckResultSaveInput {
  checkStatus: AntigravityCheckStatus;
  verificationStatus?: string;
  quotaPlan?: string;
  notes?: string;
}

export interface ExpiringAccountItem {
  id: number;
  email: string;
  daysLeft: number;
  trial_end_date: string;
  plan?: string | null;
  type: 'chatgpt' | 'antigravity';
}

export interface OmniRouteSyncResult {
  success: boolean;
  antigravityCount: number;
  codexCount: number;
  totalAntigravityFound: number;
  totalCodexFound: number;
  antigravityInserted?: number;
  antigravityUpdated?: number;
  codexInserted?: number;
  codexUpdated?: number;
  converted?: number;
  error?: string;
}

export interface OmniRouteModel {
  provider: string;
  model: string;
  fullModel: string;
  name: string;
  alias: string | null;
  available: boolean;
  supportsVision: boolean;
}

export interface QuotaUpdatePayload {
  success: boolean;
  unknownCount?: number;
  antigravityChecked: number;
  chatgptChecked: number;
  at: string;
  summary?: DashboardSummary;
  timestamp?: string;
  error?: string;
}

export type QuotaProvider = 'commandcode' | 'opencode' | 'codex' | 'claude';

export interface ClaudeLoginImportResult {
  success: boolean;
  email?: string;
  subscriptionPlan?: string;
  quotaAccountId?: number;
  snapshot?: QuotaSnapshot;
  canceled?: boolean;
  error?: string;
}

export interface QuotaWindowLimit {
  unit?: 'usd' | 'percent';
  used: number;
  cap: number;
  exceeded?: boolean;
  resetAt?: number | null; // epoch milliseconds
}

export interface QuotaCredits {
  monthlyCredits?: number;
  monthlyCreditsGranted?: number;
  purchasedCredits?: number;
  premiumMonthlyCredits?: number;
  opensourceMonthlyCredits?: number;
  belowThreshold?: boolean;
  creditThreshold?: number;
}

export interface QuotaSnapshot {
  checkedAt: number;
  status: 'OK' | 'EXHAUSTED' | 'ERROR' | 'UNKNOWN';
  rawResponse?: string;
  errorMessage?: string;
  authRequired?: boolean;
  credits?: QuotaCredits;
  fiveHour?: QuotaWindowLimit;
  weekly?: QuotaWindowLimit;
  monthly?: QuotaWindowLimit;
}

export interface BrowserSessionState {
  accountId: number;
  connected: boolean;
  email: string | null;
  syncedAt: number | null;
  needsLogin: boolean;
}

export interface BrowserPairing {
  code: string;
  expiresAt: number;
  port: number;
}

export interface QuotaAccount {
  id: number;
  provider: QuotaProvider;
  name: string;
  apiKey?: string | null;
  cookie?: string | null;
  endpoint?: string | null;
  workspaceId?: string | null;
  omniConnectionId?: string | null;
  note?: string | null;
  lastCheckedAt?: number | null;
  lastStatus?: 'OK' | 'EXHAUSTED' | 'ERROR' | 'UNKNOWN';
  quotaData?: string | null; // serialized QuotaSnapshot JSON
  createdAt: number;
  updatedAt: number;
}

export interface CreateQuotaAccountInput {
  provider: QuotaProvider;
  name: string;
  apiKey?: string;
  cookie?: string;
  endpoint?: string;
  workspaceId?: string;
  note?: string;
}

export interface UpdateQuotaAccountInput {
  provider?: QuotaProvider;
  name?: string;
  apiKey?: string | null;
  cookie?: string | null;
  endpoint?: string | null;
  workspaceId?: string | null;
  note?: string | null;
}

export interface TokenPeriodStats {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  callsCount: number;
  periodLabel: string;
}

export interface TokenUsageStatsSummary {
  today: TokenPeriodStats;
}

export type ActiveTab = 'dashboard' | 'chatgpt' | 'antigravity' | 'cards' | 'logs' | 'omniroute' | 'quota' | 'omo-hybrid' | 'cockpit';
