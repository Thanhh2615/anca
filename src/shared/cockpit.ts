import { z } from 'zod';

export const cockpitPageInputSchema = z.object({
  offset: z.number().int().min(0).max(1000).default(0),
  limit: z.number().int().min(1).max(50).default(20),
  search: z.string().trim().max(254).default(''),
}).strict();

export interface CockpitQuotaWindow {
  remainingPercent: number;
  resetAt: number | null;
  windowMinutes: number | null;
}

export interface CockpitCodexAccount {
  id: string;
  email: string;
  accountId: string | null;
  organizationId: string | null;
  accountName: string | null;
  plan: string | null;
  subscriptionEndsAt: number | null;
  subscriptionCheckedAt: number | null;
  subscriptionQueryFailed: boolean;
  quotaUpdatedAt: number | null;
  primary: CockpitQuotaWindow | null;
  secondary: CockpitQuotaWindow | null;
  resetCredits: number | null;
  requiresReauth: boolean;
  quotaError: boolean;
  stale: boolean;
  inPool: boolean;
  paused: boolean;
  isOAuthRepresentative: boolean;
  detailAvailable: boolean;
}

export interface CockpitPoolQuota {
  accountCount: number;
  availableAccountCount: number;
  abnormalAccountCount: number;
  cooldownAccountCount: number;
  missingAccountCount: number;
  fiveHourRemainingPercent: number | null;
  fiveHourCapacityPercent: number | null;
  weeklyRemainingPercent: number | null;
  weeklyCapacityPercent: number | null;
  updatedAt: number | null;
  stale: boolean;
}

export interface CockpitControlSnapshot {
  observedAt: number;
  total: number;
  offset: number;
  limit: number;
  accounts: CockpitCodexAccount[];
  pool: {
    configured: boolean;
    enabled: boolean;
    endpoint: string | null;
    accessScope: string | null;
    routingStrategy: string | null;
    memberCount: number;
    pausedCount: number;
    oauthRepresentativeId: string | null;
    oauthRepresentativeEmail: string | null;
    quota: CockpitPoolQuota | null;
    connection: 'ONLINE' | 'OFFLINE' | 'DISABLED' | 'UNAVAILABLE';
  };
  capabilities: { requestRefresh: boolean; editPool: false; bindOAuth: false };
  warnings: string[];
}

export interface CockpitRefreshResult {
  success: boolean;
  message: string;
}
