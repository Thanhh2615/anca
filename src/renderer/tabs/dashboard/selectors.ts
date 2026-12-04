import type { DashboardSummary, QuotaAccount } from '../../../shared/types';

export interface DashboardQuotaWindow {
  used: number;
  cap: number;
  unit?: 'usd' | 'percent';
  exceeded?: boolean;
  resetAt?: number | null;
}

export interface DashboardQuotaSnapshot {
  fiveHour?: DashboardQuotaWindow;
  weekly?: DashboardQuotaWindow;
  monthly?: DashboardQuotaWindow;
  credits?: { monthlyCredits?: number; monthlyCreditsGranted?: number };
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseQuotaWindow = (value: unknown): DashboardQuotaWindow | undefined => {
  if (!isRecord(value) || typeof value.used !== 'number' || typeof value.cap !== 'number') return undefined;
  if (!Number.isFinite(value.used) || !Number.isFinite(value.cap)) return undefined;
  if (value.unit !== undefined && value.unit !== 'usd' && value.unit !== 'percent') return undefined;
  const resetAt = typeof value.resetAt === 'number' && Number.isFinite(value.resetAt) ? value.resetAt : null;
  const exceeded = typeof value.exceeded === 'boolean' ? value.exceeded : value.used >= value.cap;
  return { used: value.used, cap: value.cap, unit: value.unit, resetAt, exceeded };
};

export const getQuotaSnapshot = (account: QuotaAccount): DashboardQuotaSnapshot | null => {
  if (!account.quotaData) return null;
  try {
    const payload: unknown = JSON.parse(account.quotaData);
    if (!isRecord(payload)) return null;
    const credits = isRecord(payload.credits) ? payload.credits : null;
    const monthlyCredits = typeof credits?.monthlyCredits === 'number' && Number.isFinite(credits.monthlyCredits)
      ? credits.monthlyCredits
      : undefined;
    const monthlyCreditsGranted = typeof credits?.monthlyCreditsGranted === 'number' && Number.isFinite(credits.monthlyCreditsGranted)
      ? credits.monthlyCreditsGranted
      : undefined;
    return {
      fiveHour: parseQuotaWindow(payload.fiveHour),
      weekly: parseQuotaWindow(payload.weekly),
      monthly: parseQuotaWindow(payload.monthly),
      credits: credits ? { monthlyCredits, monthlyCreditsGranted } : undefined,
    };
  } catch {
    return null;
  }
};

export const getMonthlyQuotaWindow = (snapshot: DashboardQuotaSnapshot | null): DashboardQuotaWindow | undefined => {
  if (!snapshot) return undefined;
  if (snapshot.monthly) return snapshot.monthly;
  if (snapshot.credits && typeof snapshot.credits.monthlyCredits === 'number') {
    const remaining = snapshot.credits.monthlyCredits;
    const cap = snapshot.credits.monthlyCreditsGranted && snapshot.credits.monthlyCreditsGranted > 0
      ? snapshot.credits.monthlyCreditsGranted
      : remaining;
    const used = Math.max(0, cap - remaining);
    return {
      used,
      cap,
      unit: 'usd',
      exceeded: remaining <= 0,
    };
  }
  return undefined;
};

export const formatResetCountdown = (resetAt?: number | null, nowMs = Date.now()) => {
  if (!resetAt) return null;
  const diffMs = resetAt - nowMs;
  if (diffMs <= 0) return 'Đã reset';
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `còn ${days}d ${remHours}h`;
  }
  if (hours > 0) return `còn ${hours}h ${minutes}m`;
  return `còn ${minutes}m`;
};

export interface DashboardCounts {
  accountCount: number;
  aliveAccountCount: number;
  deadAccountCount: number;
  uncheckedAccountCount: number;
  quotaOkCount: number;
  quotaExhaustedCount: number;
  quotaNeedsCheckCount: number;
  checkedQuotaAccounts: number;
  latestQuotaCheck: number;
  syncedAccountCount: number;
  manuallyAddedAccountCount: number;
}

export const getDashboardCounts = (
  summary: DashboardSummary | null,
  quotaAccounts: QuotaAccount[],
): DashboardCounts => {
  const accountCount = (summary?.chatgptTotal ?? 0) + (summary?.antigravityTotal ?? 0);
  const aliveAccountCount = summary?.accountsAlive ?? 0;
  const deadAccountCount = summary?.accountsDie ?? 0;
  const uncheckedAccountCount = Math.max(0, accountCount - aliveAccountCount - deadAccountCount);
  const checkedQuotaAccounts = quotaAccounts.filter(
    (account) => typeof account.lastCheckedAt === 'number' && account.lastCheckedAt > 0,
  ).length;
  const latestQuotaCheck = quotaAccounts.reduce(
    (latest, account) => Math.max(latest, account.lastCheckedAt ?? 0),
    0,
  );

  return {
    accountCount,
    aliveAccountCount,
    deadAccountCount,
    uncheckedAccountCount,
    quotaOkCount: quotaAccounts.filter((account) => account.lastStatus === 'OK').length,
    quotaExhaustedCount: quotaAccounts.filter((account) => account.lastStatus === 'EXHAUSTED').length,
    quotaNeedsCheckCount: quotaAccounts.filter(
      (account) => account.lastStatus === 'ERROR' || account.lastStatus === 'UNKNOWN' || !account.lastStatus,
    ).length,
    checkedQuotaAccounts,
    latestQuotaCheck,
    syncedAccountCount: (summary?.chatgptSynced ?? 0) + (summary?.antigravitySynced ?? 0),
    manuallyAddedAccountCount: (summary?.chatgptManual ?? 0) + (summary?.antigravityManual ?? 0),
  };
};

export const formatDashboardDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
};
