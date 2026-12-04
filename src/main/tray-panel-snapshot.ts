import { z } from 'zod';
import type { OmniRouteCallLog, QuotaAccount } from '../shared/types';
import type { TrayPanelSnapshot, TrayQuotaAccount, TrayQuotaLimit } from '../shared/tray-panel';
import { isOmniRouteActivityCall, formatOmniRoutePackage, formatOmniRouteRoute } from '../shared/omniroute-calls';

const quotaNumber = z.union([z.number(), z.string().trim().min(1)]).transform(Number).pipe(z.number().finite().nonnegative());
const quotaWindow = z.object({
  used: quotaNumber, cap: quotaNumber,
  unit: z.enum(['usd', 'percent']).optional(),
  resetAt: quotaNumber.nullable().optional(),
}).optional().catch(undefined);
const quotaSnapshot = z.object({
  fiveHour: quotaWindow, weekly: quotaWindow, monthly: quotaWindow,
  credits: z.object({ monthlyCredits: quotaNumber, monthlyCreditsGranted: quotaNumber }).optional().catch(undefined),
});

function createTrayQuotaAccount(account: QuotaAccount): TrayQuotaAccount {
  const result: TrayQuotaAccount = {
    id: account.id, name: account.name, provider: account.provider,
    status: account.lastStatus ?? 'UNKNOWN', checkedAt: account.lastCheckedAt ?? null, limits: [],
  };
  if (!account.quotaData) return result;
  try {
    const snapshot = quotaSnapshot.parse(JSON.parse(account.quotaData));
    const windows = [
      { label: '5 giờ', value: snapshot.fiveHour },
      { label: 'Tuần', value: snapshot.weekly },
      { label: 'Tháng', value: snapshot.monthly },
    ];
    result.limits = windows.flatMap(({ label, value }): TrayQuotaLimit[] => {
      if (!value) return [];
      const remaining = Math.max(0, value.cap - value.used);
      return [{
        label, remaining, cap: value.cap, resetAt: value.resetAt ?? null,
        remainingPercent: value.cap > 0 ? Math.min(100, remaining / value.cap * 100) : 0,
        unit: account.provider === 'opencode' ? 'percent' : value.unit ?? 'usd',
      }];
    });
    if (snapshot.credits && !snapshot.monthly) {
      const { monthlyCredits: remaining, monthlyCreditsGranted: cap } = snapshot.credits;
      result.limits.push({ label: 'Credit', remaining, cap, remainingPercent: cap > 0 ? Math.min(100, remaining / cap * 100) : 0, unit: 'credits', resetAt: null });
    }
  } catch { /* A corrupt saved snapshot must not hide the account or recent activity. */ }
  return result;
}

export function createTrayPanelSnapshot(accounts: QuotaAccount[], calls: OmniRouteCallLog[], totalAccounts: number): TrayPanelSnapshot {
  return {
    accounts: accounts.slice(0, 50).map(createTrayQuotaAccount), totalAccounts,
    checking: false, checkResult: null,
    recentCalls: calls.filter(isOmniRouteActivityCall)
      .sort((left, right) => (Date.parse(right.timestamp) || 0) - (Date.parse(left.timestamp) || 0))
      .slice(0, 50).map((call, index) => ({
        id: call.id ?? `${call.timestamp}-${index}`, model: call.model ?? 'Không rõ',
        route: formatOmniRouteRoute(call),
        package: formatOmniRoutePackage(call.combo || call.package),
        account: call.account,
        timestamp: call.timestamp, status: call.status ?? '—', tokens: call.tokens, durationMs: call.duration_ms,
        output_tokens: call.output_tokens, output_timing: call.output_timing,
        request_duration_ms: call.request_duration_ms, usage_provenance: call.usage_provenance,
      })),
  };
}
