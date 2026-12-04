import * as os from 'os';
import * as path from 'path';
import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { AppDatabase } from '../database';
import type { GuardedHandle } from './types';
import type {
  AntigravityAccount,
  ChangeEmailInput,
  CheckResultSaveInput,
  ChatGPTAccount,
  CreateAntigravityInput,
  CreateChatGPTInput,
} from '../../shared/types';

const defaultCockpitRoot = () => path.join(os.homedir(), '.cockpit_tools');

export interface AccountDeps {
  checkAntigravityAccount: (id: number, email: string, db: AppDatabase) => unknown;
  generateTotpToken: (secret: string) => { token: string; expiresInSeconds: number };
}

export function registerAccountHandlers(handle: GuardedHandle, db: AppDatabase, deps: AccountDeps): void {
  const { checkAntigravityAccount, generateTotpToken } = deps;

  // ChatGPT
  handle(
    IPC_CHANNELS.GET_CHATGPT_ACCOUNTS,
    async (_, filter?: { search?: string; status?: string; isEmailChanged?: boolean; archived?: boolean }) => {
      return db.getChatGPTAccounts(filter);
    }
  );

  handle(
    IPC_CHANNELS.CREATE_CHATGPT_BULK,
    async (_, items: CreateChatGPTInput[]) => {
      return db.createChatGPTAccountsBulk(items);
    }
  );

  handle(
    IPC_CHANNELS.UPDATE_CHATGPT,
    async (_, id: number, data: Partial<ChatGPTAccount>) => {
      return db.updateChatGPTAccount(id, data);
    }
  );

  handle(IPC_CHANNELS.DELETE_CHATGPT, async (_, id: number) => {
    return db.deleteChatGPTAccount(id);
  });

  handle(IPC_CHANNELS.ARCHIVE_CHATGPT, async (_, id: number) => {
    return db.archiveChatGPTAccount(id);
  });

  handle(IPC_CHANNELS.RESTORE_CHATGPT, async (_, id: number) => {
    return db.restoreChatGPTAccount(id);
  });

  handle(
    IPC_CHANNELS.CHANGE_EMAIL,
    async (_, input: ChangeEmailInput) => {
      return db.changeChatGPTEmail(input);
    }
  );

  // Generate the time-based code locally so the long-lived seed never leaves the device.
  handle(IPC_CHANNELS.GET_2FA_TOKEN, async (_, secret: string) => {
    try {
      if (!secret || typeof secret !== 'string' || !secret.trim()) {
        return { success: false, error: 'Chưa có mã 2FA (secret) cho tài khoản này' };
      }
      return { success: true, ...generateTotpToken(secret) };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Secret 2FA không hợp lệ.';
      return { success: false, error: message };
    }
  });

  // Antigravity
  handle(
    IPC_CHANNELS.GET_ANTIGRAVITY_ACCOUNTS,
    async (_, filter?: { search?: string; verificationStatus?: string; archived?: boolean }) => {
      return db.getAntigravityAccounts(filter);
    }
  );

  handle(
    IPC_CHANNELS.CREATE_ANTIGRAVITY,
    async (_, data: CreateAntigravityInput) => {
      return db.createAntigravityAccount(data);
    }
  );

  handle(
    IPC_CHANNELS.CREATE_ANTIGRAVITY_BULK,
    async (_, items: CreateAntigravityInput[]) => {
      return db.createAntigravityAccountsBulk(items);
    }
  );

  handle(
    IPC_CHANNELS.UPDATE_ANTIGRAVITY,
    async (_, id: number, data: Partial<AntigravityAccount>) => {
      return db.updateAntigravityAccount(id, data);
    }
  );

  handle(IPC_CHANNELS.DELETE_ANTIGRAVITY, async (_, id: number) => {
    return db.deleteAntigravityAccount(id);
  });

  handle(IPC_CHANNELS.ARCHIVE_ANTIGRAVITY, async (_, id: number) => {
    return db.archiveAntigravityAccount(id);
  });

  handle(IPC_CHANNELS.RESTORE_ANTIGRAVITY, async (_, id: number) => {
    return db.restoreAntigravityAccount(id);
  });

  // Kiểm tra Antigravity qua Google OAuth Loopback (mở trình duyệt mặc định) hoặc OmniRoute DB (auto)
  handle(
    IPC_CHANNELS.OPEN_ANTIGRAVITY_CHECK,
    async (_, payload: number | { id: number; google_email?: string; auto?: boolean }) => {
      const id = typeof payload === 'number' ? payload : payload.id;
      const isAuto = typeof payload === 'object' && payload.auto === true;
      const payloadEmail = typeof payload === 'object' ? payload.google_email : undefined;

      if (isAuto) {
        return db.checkAntigravityViaOmni(id, payloadEmail, undefined, defaultCockpitRoot());
      }

      const acc = db.getAntigravityAccountById(id);
      const email = payloadEmail || acc?.google_email || '';
      return checkAntigravityAccount(id, email, db);
    }
  );

  // Tự động kiểm tra sống/chết qua Cockpit / OmniRoute (không mở trình duyệt)
  handle(
    IPC_CHANNELS.CHECK_ANTIGRAVITY_AUTO,
    async (_, id: number, google_email: string) => {
      return db.checkAntigravityViaOmni(id, google_email, undefined, defaultCockpitRoot());
    }
  );

  // Kiểm tra sống/chết tài khoản ChatGPT qua Cockpit / OmniRoute
  handle(
    IPC_CHANNELS.CHECK_CHATGPT_AUTO,
    async (_, id: number, email: string) => {
      return db.checkChatGPTViaOmni(id, email, undefined, defaultCockpitRoot());
    }
  );

  handle(
    IPC_CHANNELS.SAVE_ANTIGRAVITY_CHECK_RESULT,
    async (_, id: number, data: CheckResultSaveInput) => {
      return db.saveAntigravityCheckResult(id, data);
    }
  );

}
