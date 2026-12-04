import { BrowserWindow, session } from 'electron';
import * as path from 'path';
import type { AppDatabase } from './database';
import type { ClaudeLoginImportResult, QuotaAccount, QuotaSnapshot } from '../shared/types';
import {
  CLAUDE_COOKIE_NAME,
  claude2ApiAccountToQuotaSnapshot,
  getClaude2ApiAccounts,
  importSessionKeyToClaude2Api,
  normalizeClaudeSessionKey,
  refreshClaude2ApiAccount,
} from './claude2api-client';

const CLAUDE_LOGIN_URL = 'https://claude.ai/login';
const CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

export function isClaudeCookieDomain(domain?: string | null): boolean {
  if (!domain) return false;
  const normalized = domain.trim().replace(/^\./, '').toLowerCase();
  return normalized === 'claude.ai' || normalized.endsWith('.claude.ai');
}

export function isTrustedClaudeLoginUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'claude.ai' || host.endsWith('.claude.ai') || host === 'accounts.google.com';
  } catch {
    return false;
  }
}

export function upsertClaudeQuotaAccount(
  db: AppDatabase,
  params: {
    email: string;
    sessionKey?: string | null;
    subscriptionPlan?: string | null;
    snapshot?: QuotaSnapshot;
    preferredAccountId?: number;
  },
): { accountId: number; snapshot: QuotaSnapshot } {
  const cleanEmail = params.email.trim().toLowerCase();
  const normalizedKey = normalizeClaudeSessionKey(params.sessionKey);
  const cookieHeader = normalizedKey ? `${CLAUDE_COOKIE_NAME}=${normalizedKey}` : undefined;
  const planNote = params.subscriptionPlan ? `Gói: ${params.subscriptionPlan} (Claude2API)` : 'Đồng bộ Claude2API';

  const existingAccounts = db.getQuotaAccounts('claude');
  let target: QuotaAccount | null = null;
  if (params.preferredAccountId) {
    const byId = db.getQuotaAccountById(params.preferredAccountId);
    if (byId && byId.provider === 'claude') target = byId;
  }
  if (!target) {
    target =
      existingAccounts.find((item) => item.name.trim().toLowerCase() === cleanEmail) ??
      (normalizedKey ? existingAccounts.find((item) => normalizeClaudeSessionKey(item.cookie) === normalizedKey) : undefined) ??
      null;
  }

  const runBatch = typeof db.runInSaveBatch === 'function'
    ? db.runInSaveBatch.bind(db)
    : <T>(fn: () => T): T => fn();

  return runBatch(() => {
    const accountId = target
      ? (() => {
          const normalizedExistingNote = target.note ? target.note.replace(/\bclaude2api\b/gi, 'Claude2API') : '';
          db.updateQuotaAccount(
            target.id,
            {
              name: cleanEmail,
              ...(cookieHeader ? { cookie: cookieHeader } : {}),
              note: normalizedExistingNote || planNote,
            },
            { skipActivityLog: true },
          );
          return target.id;
        })()
      : db.createQuotaAccount({
          provider: 'claude',
          name: cleanEmail,
          ...(cookieHeader ? { cookie: cookieHeader } : {}),
          note: planNote,
        });

    const snapshot: QuotaSnapshot = params.snapshot ?? {
      checkedAt: Date.now(),
      status: 'OK',
      fiveHour: { unit: 'percent', used: 0, cap: 100, exceeded: false, resetAt: null },
      weekly: { unit: 'percent', used: 0, cap: 100, exceeded: false, resetAt: null },
    };
    db.updateQuotaResult(accountId, snapshot.status, JSON.stringify(snapshot));

    return { accountId, snapshot };
  });
}

export async function importClaudeSessionKeyAndSync(
  db: AppDatabase,
  rawSessionKey: string,
  options?: { emailHint?: string; accountId?: number; nameHint?: string },
): Promise<ClaudeLoginImportResult> {
  const sessionKey = normalizeClaudeSessionKey(rawSessionKey);
  if (!sessionKey) {
    return {
      success: false,
      error: 'Chuỗi sessionKey không hợp lệ (cần có định dạng sk-ant-sid01-... hoặc sk-ant-sid02-...).',
    };
  }

  const imported = await importSessionKeyToClaude2Api(sessionKey);
  if (!imported.success || !imported.email) {
    return {
      success: false,
      error: imported.error || 'Không thể import sessionKey vào Claude2API.',
    };
  }

  const refreshed = await refreshClaude2ApiAccount(imported.email).catch(() => imported.account ?? null);
  const c2aAccount = refreshed ?? imported.account;
  const snapshot = c2aAccount
    ? claude2ApiAccountToQuotaSnapshot(c2aAccount)
    : {
        checkedAt: Date.now(),
        status: 'OK' as const,
        fiveHour: { unit: 'percent' as const, used: 0, cap: 100, exceeded: false, resetAt: null },
        weekly: { unit: 'percent' as const, used: 0, cap: 100, exceeded: false, resetAt: null },
      };

  const { accountId } = upsertClaudeQuotaAccount(db, {
    email: imported.email,
    sessionKey,
    subscriptionPlan: c2aAccount?.subscription_plan ?? 'claude_free',
    snapshot,
    preferredAccountId: options?.accountId,
  });

  db.addLog(
    'CLAUDE2API_IMPORT',
    'SYSTEM',
    accountId,
    `Đã đẩy sessionKey Claude (${imported.email}) vào Claude2API`,
    { email: imported.email, subscriptionPlan: c2aAccount?.subscription_plan ?? 'claude_free' },
  );

  return {
    success: true,
    email: imported.email,
    subscriptionPlan: c2aAccount?.subscription_plan ?? 'claude_free',
    quotaAccountId: accountId,
    snapshot,
  };
}

export async function syncAllClaude2ApiAccountsToDatabase(
  db: AppDatabase,
): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    const accounts = await getClaude2ApiAccounts();
    const runBatch = typeof db.runInSaveBatch === 'function'
      ? db.runInSaveBatch.bind(db)
      : <T>(fn: () => T): T => fn();
    const synced = runBatch(() => {
      const counter = { value: 0 };
      for (const acc of accounts) {
        if (!acc.email) continue;
        const snapshot = claude2ApiAccountToQuotaSnapshot(acc);
        upsertClaudeQuotaAccount(db, {
          email: acc.email,
          sessionKey: acc.session_key || '',
          subscriptionPlan: acc.subscription_plan ?? 'claude_free',
          snapshot,
        });
        counter.value += 1;
      }
      return counter.value;
    });
    return { success: true, count: synced };
  } catch (err: unknown) {
    return {
      success: false,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function openClaudeLoginWindowAndImport(
  db: AppDatabase,
  options?: {
    emailHint?: string;
    accountId?: number;
    parentWindow?: BrowserWindow | null;
    onUpdated?: () => void;
  },
): Promise<ClaudeLoginImportResult> {
  const emailHint = options?.emailHint?.trim() || '';
  const partitionKey = `claude-login-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const loginSession = session.fromPartition(partitionKey);
  loginSession.setUserAgent(CHROME_USER_AGENT);

  return new Promise<ClaudeLoginImportResult>((resolve) => {
    let settled = false;
    let importing = false;
    let pollTimer: NodeJS.Timeout | null = null;

    const loginWin = new BrowserWindow({
      width: 540,
      height: 740,
      title: emailHint
        ? `Đăng nhập Claude (${emailHint}) → Tự đẩy vào Claude2API`
        : 'Đăng nhập Claude → Tự đẩy sessionKey vào Claude2API',
      icon: path.join(__dirname, '../../assets/anca.png'),
      parent: options?.parentWindow && !options.parentWindow.isDestroyed() ? options.parentWindow : undefined,
      autoHideMenuBar: true,
      backgroundColor: '#0f172a',
      webPreferences: {
        session: loginSession,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    const cleanup = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      loginSession.cookies.removeListener('changed', handleCookieChanged);
    };

    const finish = (result: ClaudeLoginImportResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!loginWin.isDestroyed()) {
        loginWin.close();
      }
      if (result.success) {
        options?.onUpdated?.();
      }
      resolve(result);
    };

    const tryProcessCandidateCookie = async (rawValue: string) => {
      if (settled || importing) return;
      const normalized = normalizeClaudeSessionKey(rawValue);
      if (!normalized) return;

      importing = true;
      try {
        if (!loginWin.isDestroyed()) {
          loginWin.setTitle('Đang đẩy sessionKey vào Claude2API...');
        }
        const res = await importClaudeSessionKeyAndSync(db, normalized, {
          accountId: options?.accountId,
          nameHint: emailHint,
        });
        if (res.success) {
          finish(res);
        } else {
          importing = false;
        }
      } catch {
        importing = false;
      }
    };

    const handleCookieChanged = (
      _event: Electron.Event,
      cookie: Electron.Cookie,
      _cause: string,
      removed: boolean,
    ) => {
      if (removed || settled) return;
      if (cookie.name === CLAUDE_COOKIE_NAME && isClaudeCookieDomain(cookie.domain)) {
        void tryProcessCandidateCookie(cookie.value);
      }
    };

    loginWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    loginWin.webContents.on('will-navigate', (event, navigationUrl) => {
      try {
        const parsed = new URL(navigationUrl);
        if (parsed.protocol !== 'https:') event.preventDefault();
      } catch {
        event.preventDefault();
      }
    });

    loginSession.cookies.on('changed', handleCookieChanged);

    pollTimer = setInterval(async () => {
      if (settled || importing || loginWin.isDestroyed()) return;
      try {
        const cookies = await loginSession.cookies.get({ name: CLAUDE_COOKIE_NAME });
        const claudeCookie = cookies.find((c) => isClaudeCookieDomain(c.domain) && normalizeClaudeSessionKey(c.value));
        if (claudeCookie) {
          await tryProcessCandidateCookie(claudeCookie.value);
        }
      } catch {
        // Ignore transient cookie query error
      }
    }, 1500);

    loginWin.webContents.on('did-finish-load', () => {
      if (!emailHint || loginWin.isDestroyed()) return;
      const currentUrl = loginWin.webContents.getURL();
      if (isTrustedClaudeLoginUrl(currentUrl)) {
        const safeEmail = JSON.stringify(emailHint);
        void loginWin.webContents
          .executeJavaScript(
            `(() => {
              const email = ${safeEmail};
              const input = document.querySelector('input[type="email"], input[name="email"], input#email');
              if (input && !input.value) {
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                if (setter) setter.call(input, email);
                else input.value = email;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
              }
            })()`,
          )
          .catch(() => {});
      }
    });

    loginWin.on('closed', () => {
      if (!settled) {
        finish({
          success: false,
          canceled: true,
          error: 'Đã đóng cửa sổ đăng nhập Claude trước khi lấy được sessionKey.',
        });
      }
    });

    const targetUrl = emailHint
      ? `${CLAUDE_LOGIN_URL}?email=${encodeURIComponent(emailHint)}`
      : CLAUDE_LOGIN_URL;
    void loginWin.loadURL(targetUrl).catch((err: unknown) => {
      finish({
        success: false,
        error: `Không tải được trang đăng nhập Claude: ${err instanceof Error ? err.message : String(err)}`,
      });
    });
  });
}
