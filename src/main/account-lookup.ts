import { z } from 'zod';
import type { TrayAccountLookupResult } from '../shared/tray-panel';
import { generateTotpToken } from './totp';

export interface StoredChatGPTLogin {
  email: string;
  originalEmail: string;
  password: string | null;
  secret: string | null;
}

export type SavedChatGPTLookupResult = TrayAccountLookupResult & { matchedEmails?: string[] };

function createLookupTotp(secret: string | null, nowMs: number): { totp: { token: string; expiresAt: number } | null; totpError?: string } {
  if (!secret?.trim()) return { totp: null, totpError: 'Tài khoản chưa lưu secret 2FA. Hãy thêm trong Anca.' };
  try {
    const { token } = generateTotpToken(secret, nowMs);
    return { totp: { token, expiresAt: (Math.floor(nowMs / 30000) + 1) * 30000 } };
  } catch { return { totp: null, totpError: 'Secret 2FA không hợp lệ. Hãy kiểm tra lại trong Anca.' }; }
}

export function lookupSavedChatGPTAccount(
  email: string,
  findAccount: (email: string) => { account: StoredChatGPTLogin | null; error?: string },
  nowMs = Date.now(),
): SavedChatGPTLookupResult {
  const parsed = z.email().max(254).safeParse(email.trim().toLowerCase());
  if (!parsed.success) return { success: false, error: 'Vui lòng nhập địa chỉ email hợp lệ.' };
  try {
    const { account, error } = findAccount(parsed.data);
    if (!account) return { success: false, error: error ?? 'Không tìm thấy tài khoản ChatGPT Codex đã lưu.' };
    return {
      success: true, email: account.email, password: account.password,
      matchedEmails: [...new Set([account.email, account.originalEmail].map(value => value.trim().toLowerCase()))],
      ...createLookupTotp(account.secret, nowMs),
    };
  } catch { return { success: false, error: 'Không đọc được tài khoản. Vui lòng thử lại.' }; }
}
