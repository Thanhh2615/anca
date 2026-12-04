import { z } from 'zod';
import { AntigravityCheckStatus, QuotaSnapshot, QuotaWindowLimit } from '../shared/types';
import { OmniConnection, OmniUsageResponse } from './omniroute-client';

export type OmniHealthKind = 'VERIFIED' | 'QUOTA_LIMITED' | 'AUTH_REQUIRED' | 'UNAVAILABLE' | 'DISABLED' | 'BLOCKED' | 'MISSING' | 'AMBIGUOUS' | 'UNKNOWN';
export interface OmniHealthResult {
  success: boolean;
  status: AntigravityCheckStatus;
  health: OmniHealthKind;
  reason: string;
  checkedAt: string;
  plan?: string;
  quota?: QuotaSnapshot;
}
const quotaSchema = z.object({
  used: z.number().finite().nonnegative(), total: z.number().finite().positive(),
  resetAt: z.string().nullable().optional(), unlimited: z.boolean().optional(), windowSeconds: z.number().nullable().optional(),
  fractionReported: z.boolean().optional(), quotaSource: z.string().optional(),
});
const usageSchema = z.object({
  plan: z.string().optional(), message: z.string().nullable().optional(), error: z.union([z.string(), z.object({ code: z.string().optional(), message: z.string().optional() })]).optional(),
  code: z.string().optional(), _stale: z.boolean().optional(), _staleReason: z.string().optional(),
  limitReached: z.boolean().optional(), quotas: z.record(z.string(), z.unknown()).optional(),
});

export const isCodexConnection = (provider: string): boolean => provider.trim().toLowerCase() === 'codex';
export const isAntigravityConnection = (provider: string): boolean => ['antigravity', 'agy'].includes(provider.trim().toLowerCase());

export function selectOmniConnections(rows: OmniConnection[], provider: 'codex' | 'antigravity', email: string): OmniConnection[] {
  const expected = email.trim().toLowerCase();
  return rows.filter((connection) => {
    if (!(provider === 'codex' ? isCodexConnection(connection.provider) : isAntigravityConnection(connection.provider))) return false;
    const identity = connection.email?.trim() || connection.name?.trim() || '';
    return Boolean(expected) && identity.toLowerCase() === expected;
  });
}

export function createUnknownHealth(reason: string, health: OmniHealthKind = 'UNKNOWN'): OmniHealthResult {
  return { success: false, status: 'UNKNOWN', health, reason, checkedAt: new Date().toISOString() };
}

function toQuotaWindow(quota: z.infer<typeof quotaSchema>): QuotaWindowLimit {
  const resetAt = quota.resetAt ? Date.parse(quota.resetAt) : NaN;
  return { used: quota.used, cap: quota.total, exceeded: !quota.unlimited && quota.used >= quota.total, resetAt: Number.isFinite(resetAt) ? resetAt : null, unit: 'percent' };
}

export function classifyOmniUsage(provider: 'codex' | 'antigravity', response: OmniUsageResponse): OmniHealthResult {
  const parsed = usageSchema.safeParse(response.body);
  if (!parsed.success) return createUnknownHealth('OmniRoute trả dữ liệu không hợp lệ.', 'UNAVAILABLE');
  const usage = parsed.data;
  const error = typeof usage.error === 'string' ? usage.error : usage.error?.message;
  const message = usage.message || error || '';
  const code = usage.code || (typeof usage.error === 'object' ? usage.error.code : '') || '';
  if (usage._stale) return createUnknownHealth('OmniRoute đang trả quota lưu cũ do lần kiểm tra mới thất bại.', 'UNAVAILABLE');
  if (/^(account_deactivated|account_banned|account_terminated|user_banned)$/.test(code) || /\b(?:account (?:has been |is )?(?:deactivated|banned|terminated)|user has been banned)\b/i.test(message)) {
    return { success: true, status: 'DIE', health: 'BLOCKED', reason: 'Upstream xác nhận tài khoản bị vô hiệu hóa hoặc bị khóa.', checkedAt: response.fetchedAt };
  }
  if (response.httpStatus === 401 || /token expired|invalid_grant|re-authenticate|reauthenticate|invalid token|refresh token.*(?:expired|invalid|revoked)/i.test(message)) {
    return createUnknownHealth('Phiên xác thực cần đăng nhập lại trên OmniRoute; chưa có bằng chứng tài khoản chết.', 'AUTH_REQUIRED');
  }
  if (response.httpStatus !== 200 || message) return createUnknownHealth('Chưa xác minh được upstream: lỗi mạng, giới hạn hoặc quyền truy cập. Không kết luận Die.', 'UNAVAILABLE');
  const quotas = Object.entries(usage.quotas ?? {}).flatMap(([name, value]) => {
    if (provider === 'codex' && !['session', 'weekly', 'monthly'].includes(name)) return [];
    const quota = quotaSchema.safeParse(value);
    if (!quota.success || quota.data.quotaSource === 'localUsageHistory' || quota.data.fractionReported === false) return [];
    return [{ name, ...quota.data }];
  });
  if (!quotas.length) return createUnknownHealth('Không có quota upstream đủ thông tin để xác minh phiên.', 'UNKNOWN');
  const exhausted = usage.limitReached === true || (provider === 'codex' ? quotas.some((quota) => !quota.unlimited && quota.used >= quota.total) : quotas.every((quota) => !quota.unlimited && quota.used >= quota.total));
  const snapshot: QuotaSnapshot = { checkedAt: Date.parse(response.fetchedAt), status: exhausted ? 'EXHAUSTED' : 'OK' };
  if (provider === 'codex') {
    for (const quota of quotas) {
      if (quota.windowSeconds === 18000 || quota.name === 'session' && !quota.windowSeconds) snapshot.fiveHour = toQuotaWindow(quota);
      if (quota.windowSeconds === 604800 || quota.name === 'weekly' && !quota.windowSeconds) snapshot.weekly = toQuotaWindow(quota);
      if (quota.windowSeconds && quota.windowSeconds >= 20 * 86400 || quota.name === 'monthly') snapshot.monthly = toQuotaWindow(quota);
    }
  }
  return { success: true, status: 'ALIVE', health: exhausted ? 'QUOTA_LIMITED' : 'VERIFIED', reason: exhausted ? 'Phiên đã xác minh; hạn mức đang hết. Tài khoản vẫn hoạt động.' : 'Đã đọc quota upstream qua OmniRoute bằng phiên hiện tại.', checkedAt: response.fetchedAt, plan: usage.plan === 'unknown' ? undefined : usage.plan, quota: snapshot };
}
