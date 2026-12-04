import type { BrowserWindow } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { AppDatabase } from '../database';
import type { CommandCodeSessionService } from '../commandcode-session';
import type { QuotaPollingService } from '../quota-polling';
import type {
  checkAllStoredQuotaAccounts as CheckAllStoredQuotaAccounts,
  checkStoredQuotaAccount as CheckStoredQuotaAccount,
} from '../quota-account-check';
import type { GuardedHandle } from './types';
import type { CreateQuotaAccountInput, QuotaProvider, UpdateQuotaAccountInput } from '../../shared/types';
import {
  importClaudeSessionKeyAndSync,
  openClaudeLoginWindowAndImport,
  syncAllClaude2ApiAccountsToDatabase,
} from '../claude-login-window';
import { importSessionKeyToClaude2Api, normalizeClaudeSessionKey } from '../claude2api-client';

export interface QuotaHandlerDeps {
  mainWindow?: BrowserWindow;
  browserSessions?: CommandCodeSessionService;
  browserBridgeError?: string;
  quotaAccountPolling?: QuotaPollingService;
  getTokenUsageStats: () => unknown;
  checkStoredQuotaAccount: typeof CheckStoredQuotaAccount;
  checkAllStoredQuotaAccounts: typeof CheckAllStoredQuotaAccounts;
  openExtensionFolder: () => Promise<string>;
}

export function registerQuotaHandlers(handle: GuardedHandle, db: AppDatabase, deps: QuotaHandlerDeps): void {
  const {
    mainWindow,
    browserSessions,
    browserBridgeError,
    quotaAccountPolling,
    getTokenUsageStats,
    checkStoredQuotaAccount,
    checkAllStoredQuotaAccounts,
  } = deps;
  const emitBrowserUpdated = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.QUOTA_BROWSER_UPDATED);
    }
  };

  // Quota Accounts
  handle(IPC_CHANNELS.QUOTA_GET_AUTO_REFRESH, (_, legacyInterval?: number) => {
    if (!quotaAccountPolling) throw new Error('Lịch tự kiểm tra hạn mức chưa sẵn sàng.');
    return quotaAccountPolling.getInterval(legacyInterval);
  });
  handle(IPC_CHANNELS.QUOTA_SET_AUTO_REFRESH, (_, seconds: number) => {
    if (!quotaAccountPolling) throw new Error('Lịch tự kiểm tra hạn mức chưa sẵn sàng.');
    return quotaAccountPolling.setInterval(seconds);
  });
  handle(IPC_CHANNELS.QUOTA_SYNC_CODEX, () => db.syncCodexQuotaAccounts());
  handle(IPC_CHANNELS.QUOTA_SYNC_CLAUDE2API, async () => {
    return syncAllClaude2ApiAccountsToDatabase(db);
  });
  handle(IPC_CHANNELS.QUOTA_LOGIN_CLAUDE, async (_, options?: { emailHint?: string; accountId?: number }) => {
    return openClaudeLoginWindowAndImport(db, {
      ...options,
      parentWindow: mainWindow,
      onUpdated: emitBrowserUpdated,
    });
  });
  handle(
    IPC_CHANNELS.QUOTA_IMPORT_CLAUDE_SESSION,
    async (_, rawSessionKey: string, options?: { emailHint?: string; accountId?: number; nameHint?: string }) => {
      const result = await importClaudeSessionKeyAndSync(db, rawSessionKey, options);
      emitBrowserUpdated();
      return result;
    },
  );
  handle(IPC_CHANNELS.QUOTA_GET_TOKEN_STATS, () => getTokenUsageStats());
  const quotaAccountIdSchema = z.number().int().positive();
  handle(IPC_CHANNELS.QUOTA_BROWSER_PAIR, (_, id: unknown, email: unknown) => {
    if (!browserSessions || browserBridgeError) throw new Error(browserBridgeError || 'Kết nối trình duyệt chưa sẵn sàng.');
    return browserSessions.createPairing(quotaAccountIdSchema.parse(id), z.email().max(254).parse(email));
  });
  handle(IPC_CHANNELS.QUOTA_BROWSER_STATE, (_, id: unknown) => {
    const accountId = quotaAccountIdSchema.parse(id);
    return browserSessions?.getStatus(accountId) ?? { accountId, connected: false, email: null, syncedAt: null, needsLogin: false };
  });
  handle(IPC_CHANNELS.QUOTA_BROWSER_DISCONNECT, (_, id: unknown) => browserSessions?.disconnect(quotaAccountIdSchema.parse(id)));
  handle(IPC_CHANNELS.QUOTA_BROWSER_OPEN_EXTENSION, async () => {
    const result = await deps.openExtensionFolder();
    if (result) throw new Error('Không mở được thư mục extension.');
  });
  handle(IPC_CHANNELS.QUOTA_GET_ACCOUNTS, async (_, provider?: QuotaProvider) => {
    return db.getQuotaAccounts(provider);
  });

  handle(IPC_CHANNELS.QUOTA_CREATE_ACCOUNT, async (_, input: CreateQuotaAccountInput) => {
    if (input.provider === 'claude' && input.cookie?.trim()) {
      const normalizedKey = normalizeClaudeSessionKey(input.cookie);
      if (!normalizedKey) {
        throw new Error('Chuỗi sessionKey Claude không hợp lệ (cần bắt đầu bằng sk-ant-sid...).');
      }
      const imported = await importSessionKeyToClaude2Api(normalizedKey, {
        baseUrl: input.endpoint?.trim() || undefined,
        adminPassword: input.apiKey?.trim() || undefined,
      });
      if (!imported.success) {
        throw new Error(imported.error || 'Không thể import sessionKey vào Claude2Api.');
      }
      const planNote = imported.account?.subscription_plan
        ? `Gói: ${imported.account.subscription_plan} (Claude2Api)`
        : undefined;
      const createdId = db.createQuotaAccount({
        ...input,
        name: imported.email || input.name,
        cookie: `sessionKey=${normalizedKey}`,
        note: input.note?.trim() || planNote,
      });
      const createdAccount = db.getQuotaAccountById(createdId);
      if (createdAccount) {
        await checkStoredQuotaAccount(createdAccount, db, (accountId) => browserSessions?.markAuthenticationRequired(accountId));
      }
      return createdId;
    }
    return db.createQuotaAccount(input);
  });

  handle(IPC_CHANNELS.QUOTA_UPDATE_ACCOUNT, async (_, { id, input }: { id: number; input: UpdateQuotaAccountInput }) => {
    const existing = db.getQuotaAccountById(id);
    const effectiveProvider = input.provider ?? existing?.provider;
    if (effectiveProvider === 'claude' && input.cookie?.trim()) {
      const normalizedKey = normalizeClaudeSessionKey(input.cookie);
      if (!normalizedKey) {
        throw new Error('Chuỗi sessionKey Claude không hợp lệ (cần bắt đầu bằng sk-ant-sid...).');
      }
      const imported = await importSessionKeyToClaude2Api(normalizedKey, {
        baseUrl: (input.endpoint !== undefined ? input.endpoint : existing?.endpoint)?.trim() || undefined,
        adminPassword: (input.apiKey !== undefined ? input.apiKey : existing?.apiKey)?.trim() || undefined,
      });
      if (!imported.success) {
        throw new Error(imported.error || 'Không thể import sessionKey vào Claude2Api.');
      }
      const planNote = imported.account?.subscription_plan
        ? `Gói: ${imported.account.subscription_plan} (Claude2Api)`
        : undefined;
      const rawNote = input.note !== undefined ? input.note : existing?.note;
      const normalizedNote = rawNote ? rawNote.replace(/\bclaude2api\b/gi, 'Claude2Api') : undefined;
      const updated = db.updateQuotaAccount(id, {
        ...input,
        ...(imported.email ? { name: imported.email } : {}),
        cookie: `sessionKey=${normalizedKey}`,
        ...(normalizedNote ? { note: normalizedNote } : planNote ? { note: planNote } : {}),
      });
      const refreshedAccount = db.getQuotaAccountById(id);
      if (refreshedAccount) {
        await checkStoredQuotaAccount(refreshedAccount, db, (accountId) => browserSessions?.markAuthenticationRequired(accountId));
      }
      return updated;
    }
    return db.updateQuotaAccount(id, input);
  });

  handle(IPC_CHANNELS.QUOTA_DELETE_ACCOUNT, async (_, id: number) => {
    browserSessions?.disconnect(id);
    return db.deleteQuotaAccount(id);
  });

  handle(IPC_CHANNELS.QUOTA_CHECK_ACCOUNT, async (_, id: number) => {
    const account = db.getQuotaAccountById(id);
    if (!account) {
      return {
        checkedAt: Date.now(),
        status: 'ERROR',
        errorMessage: 'Không tìm thấy tài khoản',
      };
    }
    return checkStoredQuotaAccount(account, db, (accountId) => browserSessions?.markAuthenticationRequired(accountId));
  });

  handle(IPC_CHANNELS.QUOTA_CHECK_ALL, async (_, provider?: QuotaProvider) => {
    return checkAllStoredQuotaAccounts(db, (accountId) => browserSessions?.markAuthenticationRequired(accountId), provider);
  });
}
