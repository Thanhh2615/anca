import https from 'https';
import http from 'http';
import { URL } from 'url';
import { QuotaAccount, QuotaSnapshot } from '../shared/types';
import { checkOpenCodeGoQuota as checkOpenCodeQuota } from './opencode-quota';
import { checkClaudeQuota } from './claude2api-client';
export { checkOpenCodeQuota, checkClaudeQuota };

const COMMANDCODE_DEFAULT_ENDPOINT = 'https://api.commandcode.ai/internal/billing/credits?';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

interface HttpResponse {
  statusCode: number;
  body: string;
}

interface CommandCodeWindowRaw {
  used?: unknown;
  cap?: unknown;
  exceeded?: unknown;
  resetAt?: unknown;
}

interface CommandCodeCreditsRaw {
  monthlyCredits?: unknown;
  monthlyCreditsGranted?: unknown;
  purchasedCredits?: unknown;
  premiumMonthlyCredits?: unknown;
  opensourceMonthlyCredits?: unknown;
  belowThreshold?: unknown;
  creditThreshold?: unknown;
}

interface CommandCodePayloadRaw {
  windowLimits?: {
    fiveHour?: CommandCodeWindowRaw;
    weekly?: CommandCodeWindowRaw;
  };
  credits?: CommandCodeCreditsRaw;
}

function requestHttp(targetUrl: string, headers: Record<string, string>, timeoutMs = 15000): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const client = parsed.protocol === 'http:' ? http : https;

    const req = client.request(
      targetUrl,
      {
        method: 'GET',
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let settled = false;
        res.on('data', (chunk: Buffer | string) => {
          if (settled) return;
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
          totalBytes += buf.byteLength;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            settled = true;
            req.destroy();
            reject(new Error('Phản hồi từ server vượt quá giới hạn 2 MB'));
            return;
          }
          chunks.push(buf);
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            statusCode: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Timeout sau ${timeoutMs}ms`));
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.end();
  });
}

/**
 * Kiểm tra quota cho Command Code
 * Auth ưu tiên: Cookie (__Secure-commandcode_prod_.session_token=...)
 * Fallback: Authorization: Bearer <apiKey>
 */
export async function checkCommandCodeQuota(account: QuotaAccount): Promise<QuotaSnapshot> {
  const endpoint = account.endpoint?.trim() || COMMANDCODE_DEFAULT_ENDPOINT;
  const parsedEndpoint = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (!parsedEndpoint || parsedEndpoint.origin !== 'https://api.commandcode.ai' || parsedEndpoint.username || parsedEndpoint.password || !['/', '/internal/billing/credits'].includes(parsedEndpoint.pathname)) {
    return { checkedAt: Date.now(), status: 'ERROR', errorMessage: 'Endpoint không hợp lệ: chỉ dùng endpoint HTTPS credits chính thức của Command Code.' };
  }
  const creditsEndpoint = parsedEndpoint.pathname === '/' ? COMMANDCODE_DEFAULT_ENDPOINT : endpoint;

  const headers: Record<string, string> = {
    'Origin': 'https://commandcode.ai',
    'Referer': 'https://commandcode.ai/',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
    'Accept': 'application/json, text/plain, */*',
  };

  // Nếu có cookie, xử lý format: nếu user chỉ paste token thuần, tự bọc tiền tố cookie
  if (account.cookie && account.cookie.trim().length > 0) {
    let cookieVal = account.cookie.trim();
    if (!cookieVal.includes('=')) {
      cookieVal = `__Secure-commandcode_prod_.session_token=${cookieVal}`;
    }
    headers['Cookie'] = cookieVal;
  }

  // Nếu có API key (user_token) và chưa có cookie, hoặc gửi kèm
  if (account.apiKey && account.apiKey.trim().length > 0) {
    headers['Authorization'] = `Bearer ${account.apiKey.trim()}`;
  }

  const now = Date.now();

  try {
    const res = await requestHttp(creditsEndpoint, headers);

    if (res.statusCode === 401) {
      return {
        checkedAt: now,
        status: 'ERROR',
        rawResponse: res.body,
        authRequired: true,
        errorMessage: 'Phiên Command Code hết hạn. Extension sẽ thử làm mới phiên; hãy hoàn tất đăng nhập nếu trình duyệt yêu cầu.',
      };
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      return {
        checkedAt: now,
        status: 'ERROR',
        rawResponse: res.body,
        errorMessage: `HTTP ${res.statusCode}: ${res.body.slice(0, 300)}`,
      };
    }

    let parsed: CommandCodePayloadRaw | null = null;
    try {
      const rawJson: unknown = JSON.parse(res.body);
      if (rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)) {
        parsed = rawJson as CommandCodePayloadRaw;
      }
    } catch {
      return {
        checkedAt: now,
        status: 'ERROR',
        rawResponse: res.body,
        errorMessage: 'Phản hồi từ server không phải JSON hợp lệ',
      };
    }

    const fiveHourRaw = parsed?.windowLimits?.fiveHour;
    const weeklyRaw = parsed?.windowLimits?.weekly;
    const creditsRaw = parsed?.credits;

    const fiveHour = fiveHourRaw
      ? {
          used: Number(fiveHourRaw.used || 0),
          cap: Number(fiveHourRaw.cap || 0),
          exceeded: Boolean(fiveHourRaw.exceeded),
          resetAt: fiveHourRaw.resetAt ? Number(fiveHourRaw.resetAt) : null,
        }
      : undefined;

    const weekly = weeklyRaw
      ? {
          used: Number(weeklyRaw.used || 0),
          cap: Number(weeklyRaw.cap || 0),
          exceeded: Boolean(weeklyRaw.exceeded),
          resetAt: weeklyRaw.resetAt ? Number(weeklyRaw.resetAt) : null,
        }
      : undefined;

    const credits = creditsRaw
      ? {
          monthlyCredits: Number(creditsRaw.monthlyCredits ?? 0),
          monthlyCreditsGranted: Number(creditsRaw.monthlyCreditsGranted ?? 0),
          purchasedCredits: Number(creditsRaw.purchasedCredits ?? 0),
          premiumMonthlyCredits: Number(creditsRaw.premiumMonthlyCredits ?? 0),
          opensourceMonthlyCredits: Number(creditsRaw.opensourceMonthlyCredits ?? 0),
          belowThreshold: Boolean(creditsRaw.belowThreshold),
          creditThreshold: Number(creditsRaw.creditThreshold ?? 0),
        }
      : undefined;

    // Nếu cả 3 trường đều không có dữ liệu, coi là lỗi không lấy được quota
    if (!fiveHour && !weekly && !credits) {
      return {
        checkedAt: now,
        status: 'ERROR',
        rawResponse: res.body,
        errorMessage: 'Server không trả về thông tin hạn mức (windowLimits/credits). Cần bổ sung Cookie session (__Secure-commandcode_prod_.session_token).',
      };
    }

    const isExhausted =
      fiveHour?.exceeded === true ||
      weekly?.exceeded === true ||
      (fiveHour && fiveHour.cap > 0 && fiveHour.used >= fiveHour.cap) ||
      (weekly && weekly.cap > 0 && weekly.used >= weekly.cap);

    return {
      checkedAt: now,
      status: isExhausted ? 'EXHAUSTED' : 'OK',
      rawResponse: res.body,
      credits,
      fiveHour,
      weekly,
    };
  } catch (err: unknown) {
    return {
      checkedAt: now,
      status: 'ERROR',
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Điều hướng check quota theo provider
 */
export async function checkAccountQuota(account: QuotaAccount): Promise<QuotaSnapshot> {
  if (account.provider === 'commandcode') {
    return checkCommandCodeQuota(account);
  } else if (account.provider === 'opencode') {
    return checkOpenCodeQuota(account);
  } else if (account.provider === 'claude') {
    return checkClaudeQuota(account);
  }
  return {
    checkedAt: Date.now(),
    status: 'UNKNOWN',
    errorMessage: `Provider không xác định: ${account.provider}`,
  };
}
