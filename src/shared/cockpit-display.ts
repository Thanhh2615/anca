export type CockpitDisplayProvider = 'codex' | 'opencode' | 'commandcode' | 'claude';
export type CockpitDisplayStatus = 'OK' | 'EXHAUSTED' | 'ERROR' | 'UNKNOWN';
export type CockpitDisplayLimitKind = 'fiveHour' | 'weekly' | 'monthly' | 'credits';
export type CockpitDisplayLimitUnit = 'usd' | 'percent' | 'credits';
export type CockpitDisplaySpeedKind = 'gateway-output' | 'request-average';
export type CockpitDisplayCommandAction =
  | 'refresh-all'
  | 'refresh-cockpit'
  | 'check-account'
  | 'open-app'
  | 'open-quota'
  | 'open-cockpit'
  | 'open-cockpit-tools'
  | 'open-omniroute';

export interface CockpitDisplayLimit {
  kind: CockpitDisplayLimitKind;
  remaining: number;
  cap: number;
  remainingPercent: number;
  unit: CockpitDisplayLimitUnit;
  resetAt: number | null;
}

export interface CockpitDisplayAccount {
  id: number;
  name: string;
  provider: CockpitDisplayProvider;
  status: CockpitDisplayStatus;
  checkedAt: number | null;
  limits: CockpitDisplayLimit[];
}

export interface CockpitDisplayRecentCall {
  id: string;
  model: string;
  route: string;
  package: string | null;
  account: string | null;
  timestamp: string;
  status: string;
  tokens: number | null;
  durationMs: number | null;
  speed: { value: number; kind: CockpitDisplaySpeedKind } | null;
}

export interface CockpitDisplayPoolAccountWindow {
  remainingPercent: number;
  resetAt: number | null;
}

export interface CockpitDisplayPoolAccount {
  id: string;
  email: string;
  plan: string | null;
  subscriptionEndsAt: number | null;
  quotaUpdatedAt: number | null;
  fiveHour: CockpitDisplayPoolAccountWindow | null;
  weekly: CockpitDisplayPoolAccountWindow | null;
  requiresReauth: boolean;
  quotaError: boolean;
  stale: boolean;
  inPool: boolean;
  paused: boolean;
  isOAuthRepresentative: boolean;
}

export interface CockpitDisplayQuota {
  accountCount: number;
  availableAccountCount: number;
  abnormalAccountCount?: number;
  cooldownAccountCount?: number;
  missingAccountCount?: number;
  fiveHourRemainingPercent: number | null;
  fiveHourCapacityPercent: number | null;
  weeklyRemainingPercent: number | null;
  weeklyCapacityPercent: number | null;
  updatedAt: number | null;
  stale: boolean;
}

export interface CockpitDisplayCockpit {
  enabled: boolean;
  connection: string;
  routingStrategy?: string | null;
  memberCount?: number;
  pausedCount?: number;
  quota: CockpitDisplayQuota | null;
  accounts?: CockpitDisplayPoolAccount[];
}

export interface CockpitDisplaySnapshot {
  version: 1;
  updatedAt: number;
  totalAccounts: number;
  checking?: boolean;
  cockpitRefreshing?: boolean;
  accounts: CockpitDisplayAccount[];
  recentCalls: CockpitDisplayRecentCall[];
  cockpit: CockpitDisplayCockpit | null;
}

export interface CockpitDisplayCommand {
  version: 1;
  requestId: string;
  action: CockpitDisplayCommandAction;
  requestedAt: number;
  accountId?: number;
}
