import { z } from 'zod';
import { QuotaAccount, QuotaSnapshot, QuotaWindowLimit } from '../shared/types';

export const OPENCODE_GO_ENDPOINT = 'https://opencode.ai/console/api/go/status';
export const openCodeWorkspaceSchema = z.string().regex(/^(?:org|wrk)_[A-Za-z0-9]+$/).max(128);
const microCentsSchema = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()])
  .transform(Number).refine(Number.isSafeInteger, 'Money must be a nonnegative safe integer');
const meterSchema = z.object({
  limitMicroCents: microCentsSchema,
  usedMicroCents: microCentsSchema,
  resetsAt: z.iso.datetime().nullable().optional(),
});
const goStatusSchema = z.object({ access: z.object({ meters: z.object({ fiveHour: meterSchema, week: meterSchema, month: meterSchema }) }).nullable() });

function parseOpenCodeMeter(meter: z.infer<typeof meterSchema>): QuotaWindowLimit {
  // MENTOR: Console money uses 1,000,000 micro-cents per cent, or 100,000,000 per USD.
  return { used: meter.usedMicroCents / 100000000, cap: meter.limitMicroCents / 100000000, exceeded: meter.usedMicroCents >= meter.limitMicroCents, resetAt: meter.resetsAt ? Date.parse(meter.resetsAt) : null };
}

export function parseOpenCodeGoQuota(payload: unknown, checkedAt = Date.now()): QuotaSnapshot {
  const parsed = goStatusSchema.safeParse(payload);
  if (!parsed.success) return { checkedAt, status: 'ERROR', errorMessage: 'Phản hồi quota OpenCode Go không đúng cấu trúc hoặc có số tiền không hợp lệ.' };
  if (!parsed.data.access) return { checkedAt, status: 'UNKNOWN', errorMessage: 'Workspace này chưa có quyền truy cập OpenCode Go.' };
  const meters = parsed.data.access.meters;
  const fiveHour = parseOpenCodeMeter(meters.fiveHour);
  const weekly = parseOpenCodeMeter(meters.week);
  const monthly = parseOpenCodeMeter(meters.month);
  return { checkedAt, status: [fiveHour, weekly, monthly].some((meter) => meter.exceeded) ? 'EXHAUSTED' : 'OK', fiveHour, weekly, monthly };
}

export async function checkOpenCodeGoQuota(account: QuotaAccount, request: typeof fetch = fetch): Promise<QuotaSnapshot> {
  const checkedAt = Date.now();
  const endpoint = account.endpoint?.trim() || OPENCODE_GO_ENDPOINT;
  const target = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (!target || target.origin !== 'https://opencode.ai' || target.pathname !== '/console/api/go/status' || target.username || target.password) {
    return { checkedAt, status: 'ERROR', errorMessage: 'Endpoint không hợp lệ: chỉ dùng endpoint HTTPS OpenCode Go chính thức.' };
  }
  const workspace = openCodeWorkspaceSchema.safeParse(account.workspaceId);
  if (!workspace.success) return { checkedAt, status: 'UNKNOWN', errorMessage: 'Chưa có workspace OpenCode. Kết nối extension trên tab Go của workspace cần theo dõi.' };
  const headers: Record<string, string> = { Accept: 'application/json', 'x-org-id': workspace.data };
  if (account.cookie) headers.Cookie = account.cookie.includes('=') ? account.cookie.trim() : `__Host-console_session=${account.cookie.trim()}`;
  if (account.apiKey) headers.Authorization = `Bearer ${account.apiKey.trim()}`;
  try {
    const response = await request(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (response.status === 401) return { checkedAt, status: 'ERROR', authRequired: true, errorMessage: 'Phiên OpenCode hết hạn. Extension sẽ thử làm mới; hãy hoàn tất Google login nếu được yêu cầu.' };
    if (!response.ok) return { checkedAt, status: 'ERROR', errorMessage: `OpenCode Go trả HTTP ${response.status}. Hãy kiểm tra quyền truy cập workspace.` };
    return parseOpenCodeGoQuota(await response.json(), checkedAt);
  } catch {
    return { checkedAt, status: 'ERROR', errorMessage: 'Không đọc được quota OpenCode Go. Hãy kiểm tra mạng và thử lại.' };
  }
}
