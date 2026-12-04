import { QuotaAccount, QuotaSnapshot, QuotaWindowLimit } from '../shared/types';

export const DEFAULT_CLAUDE2API_BASE_URL = 'http://127.0.0.1:8789';
export const DEFAULT_CLAUDE2API_ADMIN_PASSWORD = 'claude2api';
export const CLAUDE_COOKIE_NAME = 'sessionKey';

export interface Claude2ApiUsageWindow {
  utilization: number;
  resets_at: number; // unix epoch seconds
  status: string;
}

export interface Claude2ApiAccount {
  email: string;
  session_key?: string;
  organization_id?: string;
  subscription_plan?: string;
  status?: string;
  usage?: {
    windows?: {
      '5h'?: Claude2ApiUsageWindow;
      '7d'?: Claude2ApiUsageWindow;
    };
    extra_usage_enabled?: boolean;
    updated_at?: number;
  };
  last_used?: number;
  created_at?: number;
}

export interface Claude2ApiImportResult {
  success: boolean;
  email: string | null;
  sessionKey?: string | null;
  imported: number;
  failed: number;
  error?: string;
  account?: Claude2ApiAccount | null;
}

export interface Claude2ApiClientOptions {
  baseUrl?: string;
  adminPassword?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function resolveBaseUrl(customBaseUrl?: string): string {
  const raw = (customBaseUrl || process.env.CLAUDE2API_BASE_URL || DEFAULT_CLAUDE2API_BASE_URL).trim();
  const cleaned = raw.replace(/\/+$/, '');
  if (!URL.canParse(cleaned)) {
    throw new Error('Endpoint Claude2API không hợp lệ.');
  }
  const parsed = new URL(cleaned);
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  if (!['http:', 'https:'].includes(parsed.protocol) || !isLoopback || parsed.username || parsed.password) {
    throw new Error('Endpoint Claude2API không hợp lệ: chỉ cho phép địa chỉ loopback local (127.0.0.1 / localhost).');
  }
  return cleaned;
}

function resolveAdminPassword(customPassword?: string): string {
  return (customPassword || process.env.CLAUDE2API_ADMIN_PASSWORD || DEFAULT_CLAUDE2API_ADMIN_PASSWORD).trim();
}

/**
 * Bóc tách giá trị sessionKey (sk-ant-sid01-... / sk-ant-sid02-...) từ chuỗi raw,
 * chuỗi header Cookie, hoặc dòng copy từ bảng Cookie trong DevTools / Netscape.
 */
export function normalizeClaudeSessionKey(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Tìm trực tiếp token sk-ant-sid... trong chuỗi (hỗ trợ cả raw, Cookie header, DevTools table row)
  const directMatch = trimmed.match(/\b(sk-ant-sid[0-9a-zA-Z_-]{16,})\b/);
  if (directMatch?.[1]) {
    return directMatch[1];
  }

  // 2. Nếu có dạng sessionKey=<value>
  const kvMatch = trimmed.match(/(?:^|[;\s])sessionKey\s*=\s*([^\s;,]+)/i);
  if (kvMatch?.[1]) {
    const val = kvMatch[1].replace(/^["']|["']$/g, '').trim();
    if (val.startsWith('sk-ant-')) return val;
  }

  // 3. Nếu là dòng tab-separated từ DevTools Application -> Cookies: sessionKey \t <value> \t ...
  if (trimmed.includes('\t')) {
    const parts = trimmed.split('\t').map((part) => part.trim()).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].toLowerCase() === 'sessionkey' && parts[i + 1]?.startsWith('sk-ant-')) {
        return parts[i + 1];
      }
      if (parts[i].startsWith('sk-ant-')) {
        return parts[i];
      }
    }
  }

  return null;
}

/**
 * Phân tích luồng SSE trả về từ POST /api/accounts/import của Claude2API
 */
export function parseClaude2ApiImportSse(sseBody: string): {
  imported: number;
  failed: number;
  email: string | null;
  error?: string;
} {
  let imported = 0;
  let failed = 0;
  let email: string | null = null;
  let lastError: string | undefined;

  const lines = sseBody.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const jsonStr = trimmed.slice(5).trim();
    if (!jsonStr) continue;
    try {
      const payload = JSON.parse(jsonStr) as Record<string, unknown>;
      if (typeof payload.imported === 'number') imported = payload.imported;
      if (typeof payload.failed === 'number') failed = payload.failed;
      if (typeof payload.email === 'string' && payload.email.trim()) {
        email = payload.email.trim().toLowerCase();
      }
      if (typeof payload.error === 'string' && payload.error.trim()) {
        lastError = payload.error.trim();
      }
    } catch {
      // Ignore malformed SSE data lines
    }
  }

  return { imported, failed, email, error: lastError };
}

export async function getClaude2ApiAccounts(options: Claude2ApiClientOptions = {}): Promise<Claude2ApiAccount[]> {
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const adminPassword = resolveAdminPassword(options.adminPassword);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15000;

  const response = await fetchImpl(`${baseUrl}/api/accounts`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${adminPassword}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Claude2Api trả HTTP ${response.status} khi đọc danh sách tài khoản.`);
  }

  const data = (await response.json()) as unknown;
  if (Array.isArray(data)) {
    return data as Claude2ApiAccount[];
  }
  if (data && typeof data === 'object' && Array.isArray((data as { accounts?: unknown }).accounts)) {
    return (data as { accounts: Claude2ApiAccount[] }).accounts;
  }
  return [];
}

export async function refreshClaude2ApiAccount(
  email: string,
  options: Claude2ApiClientOptions = {},
): Promise<Claude2ApiAccount | null> {
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const adminPassword = resolveAdminPassword(options.adminPassword);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20000;

  const response = await fetchImpl(`${baseUrl}/api/accounts/refresh`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminPassword}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ email: email.trim() }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Claude2Api trả HTTP ${response.status} khi làm mới tài khoản ${email}.`);
  }

  const body = (await response.json().catch(() => null)) as {
    account?: Claude2ApiAccount;
    removed?: number;
  } | null;
  if (body?.removed && body.removed > 0) {
    return {
      email: email.trim().toLowerCase(),
      status: 'expired',
    };
  }
  if (body?.account && typeof body.account.email === 'string') {
    return body.account;
  }

  const accounts = await getClaude2ApiAccounts(options);
  return accounts.find((acc) => acc.email.trim().toLowerCase() === email.trim().toLowerCase()) ?? null;
}

export async function importSessionKeyToClaude2Api(
  rawSessionKey: string,
  options: Claude2ApiClientOptions = {},
): Promise<Claude2ApiImportResult> {
  const sessionKey = normalizeClaudeSessionKey(rawSessionKey);
  if (!sessionKey) {
    return {
      success: false,
      email: null,
      imported: 0,
      failed: 1,
      error: 'sessionKey không hợp lệ (cần bắt đầu bằng sk-ant-sid...).',
    };
  }

  const baseUrl = resolveBaseUrl(options.baseUrl);
  const adminPassword = resolveAdminPassword(options.adminPassword);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30000;

  try {
    const response = await fetchImpl(`${baseUrl}/api/accounts/import`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminPassword}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify({ session_keys: sessionKey }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const bodyText = await response.text();
    if (!response.ok) {
      return {
        success: false,
        email: null,
        imported: 0,
        failed: 1,
        error: `Claude2Api trả HTTP ${response.status}: ${bodyText.slice(0, 200)}`,
      };
    }

    const parsed = parseClaude2ApiImportSse(bodyText);
    if (parsed.imported < 1 || !parsed.email) {
      return {
        success: false,
        email: parsed.email,
        imported: parsed.imported,
        failed: parsed.failed || 1,
        error: parsed.error || 'Claude2Api không thể xác thực sessionKey này (có thể đã hết hạn).',
      };
    }

    let matchedAccount: Claude2ApiAccount | null = null;
    try {
      const accounts = await getClaude2ApiAccounts(options);
      matchedAccount = accounts.find((acc) => acc.email.trim().toLowerCase() === parsed.email) ?? null;
    } catch {
      // Non-fatal if listing accounts fails right after import
    }

    return {
      success: true,
      email: parsed.email,
      sessionKey,
      imported: parsed.imported,
      failed: parsed.failed,
      account: matchedAccount,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      email: null,
      imported: 0,
      failed: 1,
      error: `Không kết nối được Claude2Api (${baseUrl}): ${message}`,
    };
  }
}

function toQuotaWindow(window?: Claude2ApiUsageWindow): QuotaWindowLimit | undefined {
  if (!window || typeof window.utilization !== 'number' || !Number.isFinite(window.utilization)) {
    return undefined;
  }
  const usedPercent = Math.min(100, Math.max(0, Math.round(window.utilization * 1000) / 10));
  const resetAt = typeof window.resets_at === 'number' && window.resets_at > 0
    ? window.resets_at * 1000
    : null;
  const exceeded = usedPercent >= 100 || window.status === 'exhausted' || window.status === 'exceeded';
  return {
    unit: 'percent',
    used: usedPercent,
    cap: 100,
    exceeded,
    resetAt,
  };
}

function serializeSafeClaudeAccount(account: Claude2ApiAccount): string {
  const { session_key: _omittedSessionKey, ...safeAccount } = account;
  return JSON.stringify(safeAccount);
}

export function claude2ApiAccountToQuotaSnapshot(
  account: Claude2ApiAccount,
  checkedAt = Date.now(),
): QuotaSnapshot {
  const safeRawResponse = serializeSafeClaudeAccount(account);
  const isExpired = account.status && account.status !== 'active';
  if (isExpired) {
    return {
      checkedAt,
      status: 'ERROR',
      authRequired: true,
      rawResponse: safeRawResponse,
      errorMessage: `Phiên Claude (${account.email}) ở trạng thái ${account.status}. Hãy đăng nhập lại để cập nhật sessionKey.`,
    };
  }

  const fiveHour = toQuotaWindow(account.usage?.windows?.['5h']);
  const weekly = toQuotaWindow(account.usage?.windows?.['7d']);
  const isExhausted = Boolean(fiveHour?.exceeded || weekly?.exceeded);

  return {
    checkedAt,
    status: isExhausted ? 'EXHAUSTED' : 'OK',
    rawResponse: safeRawResponse,
    fiveHour: fiveHour ?? { unit: 'percent', used: 0, cap: 100, exceeded: false, resetAt: null },
    weekly: weekly ?? { unit: 'percent', used: 0, cap: 100, exceeded: false, resetAt: null },
  };
}

function resolveAccountBaseUrl(endpoint?: string | null, fallback?: string): string | undefined {
  if (fallback) return fallback;
  const trimmed = endpoint?.trim();
  if (!trimmed) return undefined;
  return trimmed.replace(/\/api\/accounts(?:\/.*)?$/i, '').replace(/\/+$/, '');
}

export async function checkClaudeQuota(
  account: QuotaAccount,
  options: Claude2ApiClientOptions = {},
): Promise<QuotaSnapshot> {
  const checkedAt = Date.now();
  const effectiveOptions: Claude2ApiClientOptions = {
    ...options,
    baseUrl: resolveAccountBaseUrl(account.endpoint, options.baseUrl),
    adminPassword: options.adminPassword || account.apiKey?.trim() || undefined,
  };
  try {
    // Nếu có cookie (sessionKey), đảm bảo đã đẩy sang Claude2Api hoặc làm mới từ Claude2Api
    const normalizedKey = normalizeClaudeSessionKey(account.cookie);
    const targetEmail = account.name.includes('@') ? account.name.trim().toLowerCase() : null;

    let accounts = await getClaude2ApiAccounts(effectiveOptions);
    let matched = accounts.find((item) => {
      if (normalizedKey && item.session_key === normalizedKey) return true;
      if (targetEmail && item.email.trim().toLowerCase() === targetEmail) return true;
      return false;
    });

    if (normalizedKey && (!matched || matched.session_key !== normalizedKey)) {
      const imported = await importSessionKeyToClaude2Api(normalizedKey, effectiveOptions);
      if (!imported.success) {
        return {
          checkedAt,
          status: 'ERROR',
          authRequired: true,
          errorMessage: imported.error || 'Không thể import sessionKey vào Claude2Api.',
        };
      }
      matched = imported.account ?? matched;
      if (!matched && imported.email) {
        accounts = await getClaude2ApiAccounts(effectiveOptions);
        matched = accounts.find((item) => item.email.trim().toLowerCase() === imported.email) ?? undefined;
      }
    }

    if (!matched) {
      return {
        checkedAt,
        status: 'ERROR',
        authRequired: true,
        errorMessage: 'Chưa có tài khoản trong Claude2Api. Hãy đăng nhập Claude từ tab Antigravity Google hoặc dán sessionKey.',
      };
    }

    // Gọi refresh trên Claude2Api để lấy usage 5h/7d mới nhất
    const refreshed = await refreshClaude2ApiAccount(matched.email, effectiveOptions).catch(() => matched ?? null);
    return claude2ApiAccountToQuotaSnapshot(refreshed ?? matched, checkedAt);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      checkedAt,
      status: 'ERROR',
      errorMessage: message,
    };
  }
}
