import { spawn } from 'child_process';
import { createDecipheriv } from 'crypto';
import { open, stat } from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import type { CockpitInventoryAccount, QuotaSnapshot, QuotaWindowLimit } from '../shared/types';
import { selectCockpitInventoryAccounts } from '../shared/account-inventory';
import { createUnknownHealth, type OmniHealthResult } from './omniroute-health';

const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const COCKPIT_FILE_RETRY_DELAYS_MS = [20, 40];
const TRANSIENT_FS_ERROR_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

function isTransientCockpitFileError(error: unknown): boolean {
  if (error instanceof SyntaxError) return true;
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return typeof error.code === 'string' && TRANSIENT_FS_ERROR_CODES.has(error.code);
}

/** Retries transient Windows file-lock and partial-write errors briefly without masking permanent errors. */
export async function retryCockpitFileOperation<T>(operation: () => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const delayMs = COCKPIT_FILE_RETRY_DELAYS_MS[attempt];
    if (delayMs === undefined || !isTransientCockpitFileError(error)) {
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return retryCockpitFileOperation(operation, attempt + 1);
  }
}
const accountIndexSchema = z.object({ accounts: z.array(z.unknown()).max(1000) });
const accountRowSchema = z.object({
  id: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/),
  email: z.string().trim().toLowerCase().email().max(254),
  plan_type: z.string().trim().min(1).max(80).nullable().optional(),
  subscription_active_until: z.unknown().optional(),
});
const detailEnvelopeSchema = z.object({
  version: z.literal(1),
  kind: z.enum(['codex', 'antigravity']),
  algorithm: z.literal('AES-256-GCM'),
  nonce: z.string().max(32),
  ciphertext: z.string().max(2 * 1024 * 1024),
});
const detailRecordSchema = z.object({
  id: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/),
  email: z.string().trim().toLowerCase().email().max(254),
  plan_type: z.string().trim().max(80).nullable().optional(),
  usage_updated_at: z.unknown().optional(),
  subscription_query_last_success_at: z.unknown().optional(),
  requires_reauth: z.boolean().optional(),
  pending_oauth: z.boolean().optional(),
  disabled: z.boolean().optional(),
  disabled_reason: z.string().max(500).nullable().optional(),
  quota_error: z.union([
    z.string().max(1000),
    z.boolean(),
    z.object({
      code: z.string().max(200).optional(),
      message: z.string().max(1000).optional(),
      error: z.string().max(1000).optional(),
    }),
  ]).nullable().optional(),
  quota: z.object({
    hourly_percentage: z.number().finite().nullable().optional(),
    hourly_reset_time: z.unknown().optional(),
    hourly_window_present: z.boolean().nullable().optional(),
    weekly_percentage: z.number().finite().nullable().optional(),
    weekly_reset_time: z.unknown().optional(),
    weekly_window_present: z.boolean().nullable().optional(),
    subscription_tier: z.string().trim().max(120).nullable().optional(),
    tier_id: z.string().trim().max(120).nullable().optional(),
    is_forbidden: z.boolean().nullable().optional(),
    last_updated: z.unknown().optional(),
    quota_summary_updated_at: z.unknown().optional(),
    quota_summary_stale: z.boolean().nullable().optional(),
    models: z.array(z.object({
      percentage: z.number().finite().nullable().optional(),
    })).max(200).nullable().optional(),
  }).nullable().optional(),
});

export type CockpitAccount = CockpitInventoryAccount;

interface CockpitIndexResult {
  readable: boolean;
  complete: boolean;
  accounts: CockpitAccount[];
  warnings: string[];
}

function parseSubscriptionEndDate(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = typeof value === 'string' ? value.trim() : value;
  if (typeof raw === 'string' && z.iso.date().safeParse(raw).success) return raw;
  const numeric = typeof raw === 'number' || /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  const timestamp = Number.isFinite(numeric) ? numeric * (numeric < 100000000000 ? 1000 : 1)
    : typeof raw === 'string' && z.iso.datetime({ offset: true }).safeParse(raw).success ? Date.parse(raw) : NaN;
  if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > 8640000000000000) return null;
  const date = new Date(timestamp);
  // Match Cockpit's local display date instead of truncating a UTC timestamp.
  const result = `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return z.iso.date().safeParse(result).success ? result : null;
}

async function readIndexBytes(file: FileHandle, buffer: Buffer, offset = 0): Promise<Buffer> {
  if (offset >= buffer.length) throw new Error('Index exceeds size limit');
  const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
  if (bytesRead === 0) return buffer.subarray(0, offset);
  return readIndexBytes(file, buffer, offset + bytesRead);
}

async function readBoundedIndex(filePath: string): Promise<unknown[]> {
  return retryCockpitFileOperation(async () => {
    const file = await open(filePath, 'r');
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || metadata.size > MAX_INDEX_BYTES) throw new Error('Invalid index file');
      // Read at most limit + 1 bytes even if another process grows the file after stat.
      const bytes = await readIndexBytes(file, Buffer.alloc(MAX_INDEX_BYTES + 1));
      return accountIndexSchema.parse(JSON.parse(bytes.toString('utf8'))).accounts;
    } finally {
      await file.close();
    }
  });
}

async function readCockpitIndex(root: string, provider: CockpitAccount['provider']): Promise<CockpitIndexResult> {
  const fileName = provider === 'codex' ? 'codex_accounts.json' : 'accounts.json';
  try {
    const rows = await readBoundedIndex(path.join(root, fileName));
    const parsedRows = rows.map((row, index) => ({ parsed: accountRowSchema.safeParse(row), index }));
    const accounts = parsedRows.flatMap(({ parsed }) => parsed.success ? [{
      provider, id: parsed.data.id, email: parsed.data.email,
      plan: provider === 'codex' ? parsed.data.plan_type ?? null : null,
      ...(provider === 'codex' && parsed.data.subscription_active_until != null
        ? { subscriptionEndDate: parseSubscriptionEndDate(parsed.data.subscription_active_until) } : {}),
    }] : []);
    const warnings = parsedRows.filter(({ parsed }) => !parsed.success)
      .map(({ index }) => `Cockpit: bỏ qua mục ${index + 1} không hợp lệ trong ${fileName}.`);
    return { readable: true, complete: warnings.length === 0, accounts, warnings };
  } catch {
    return { readable: false, complete: false, accounts: [], warnings: [`Cockpit: không đọc được chỉ mục ${fileName}.`] };
  }
}

export async function readCockpitAccounts(root = path.join(os.homedir(), '.cockpit_tools')):
Promise<{ accounts: CockpitAccount[]; warnings: string[]; codexReadable: boolean; inventoryComplete?: boolean }> {
  const indexes = await Promise.all([
    readCockpitIndex(root, 'antigravity'), readCockpitIndex(root, 'codex'),
  ]);
  if (!indexes.some((index) => index.readable)) throw new Error('Không đọc được danh sách tài khoản Cockpit.');
  const candidates = indexes.flatMap((index) => index.accounts);
  const selection = selectCockpitInventoryAccounts(candidates);
  const accounts = selection.accounts;
  const ambiguousEmails = accounts.filter((account, index) => accounts.findIndex((candidate) =>
    candidate.provider === account.provider && candidate.email === account.email) !== index);
  const warnings = indexes.flatMap((index) => index.warnings);
  if (accounts.length < candidates.length) warnings.push('Cockpit: đã bỏ qua ID tài khoản trùng lặp trong chỉ mục.');
  if (selection.conflicts > 0) warnings.push('Cockpit: đã bỏ qua ID có thông tin mâu thuẫn trong chỉ mục; kiểm tra dữ liệu tại Cockpit.');
  if (ambiguousEmails.length > 0) warnings.push('Cockpit: có nhiều ID dùng cùng email; Anca chỉ hợp nhất danh sách, không gắn phiên đăng nhập hoặc workspace.');
  return { accounts: accounts.map((account) => ({ ...account, plan: accounts.some((candidate) =>
    candidate.provider === account.provider && candidate.email === account.email && candidate.plan !== account.plan)
    ? null : account.plan })), warnings, codexReadable: indexes[1].readable,
    inventoryComplete: indexes.every(index => index.complete) && selection.conflicts === 0 };
}

async function isCockpitExecutable(filePath: string): Promise<boolean> {
  if (!path.isAbsolute(filePath)) return false;
  try { return (await stat(filePath)).isFile(); } catch { return false; }
}

export async function openCockpitTools(): Promise<{ success: boolean; error?: string }> {
  const candidates = [
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Cockpit Tools', 'cockpit-tools.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Cockpit Tools', 'cockpit-tools.exe'),
  ].filter((candidate): candidate is string => typeof candidate === 'string');
  const available = await Promise.all(candidates.map(isCockpitExecutable));
  const executable = candidates.find((_, index) => available[index]);
  if (!executable) return { success: false, error: 'Không tìm thấy Cockpit Tools tại vị trí cài đặt hỗ trợ.' };
  return new Promise((resolve) => {
    try {
      const child = spawn(executable, [], { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
      child.once('error', () => resolve({ success: false, error: 'Không mở được Cockpit Tools.' }));
      child.once('spawn', () => { child.unref(); resolve({ success: true }); });
    } catch { resolve({ success: false, error: 'Không mở được Cockpit Tools.' }); }
  });
}

function normalizeTimestampMs(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '') return null;
  const numeric = typeof raw === 'number' || /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  const epochMs = Number.isFinite(numeric)
    ? numeric * (numeric < 100000000000 ? 1000 : 1)
    : typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(raw) ? Date.parse(raw) : NaN;
  if (!Number.isFinite(epochMs) || epochMs <= 0 || epochMs > 8640000000000000) return null;
  return Math.round(epochMs);
}

function parseTimestampIso(value: unknown): string | null {
  const epochMs = normalizeTimestampMs(value);
  return epochMs === null ? null : new Date(epochMs).toISOString();
}

export function normalizeCockpitPlan(provider: 'codex' | 'antigravity', rawPlan?: string | null): string | undefined {
  if (!rawPlan || typeof rawPlan !== 'string') return undefined;
  const trimmed = rawPlan.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (provider === 'antigravity') {
    if (lower.includes('enterprise')) return 'ENTERPRISE';
    if (lower.includes('pro')) return 'PRO';
    if (lower.includes('free') || lower.includes('standard')) return 'FREE';
    return undefined;
  }
  if (lower === 'plus' || lower.includes('plus')) return 'Plus';
  if (lower === 'pro' || lower.includes('pro')) return 'Pro';
  if (lower === 'team' || lower.includes('team')) return 'Team';
  if (lower === 'enterprise' || lower.includes('enterprise')) return 'Enterprise';
  if (lower === 'k12' || lower.includes('k12')) return 'K12';
  if (lower === 'free' || lower.includes('free')) return 'Free';
  return trimmed;
}

async function readBoundedDetailBytes(filePath: string, maxBytes = MAX_INDEX_BYTES): Promise<Buffer> {
  const file = await open(filePath, 'r');
  try {
    const metadata = await file.stat();
    if (!metadata.isFile() || metadata.size > maxBytes) throw new Error('Invalid Cockpit detail file');
    return await readIndexBytes(file, Buffer.alloc(Math.min(metadata.size + 1, maxBytes + 1)));
  } finally {
    await file.close();
  }
}

async function decryptCockpitEnvelope(
  root: string,
  provider: 'codex' | 'antigravity',
  envelope: z.infer<typeof detailEnvelopeSchema>,
): Promise<unknown> {
  if (envelope.kind !== provider) return null;
  const keyBytes = await retryCockpitFileOperation(() => readBoundedDetailBytes(path.join(root, 'secure-account-storage.key'), 256));
  const key = Buffer.from(keyBytes.toString('utf8').trim(), 'base64');
  keyBytes.fill(0);
  const nonce = Buffer.from(envelope.nonce, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  try {
    if (key.length !== 32 || nonce.length !== 12 || ciphertext.length < 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    decipher.setAuthTag(ciphertext.subarray(-16));
    const plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
    try { return JSON.parse(plaintext.toString('utf8')); } finally { plaintext.fill(0); }
  } finally {
    key.fill(0);
    ciphertext.fill(0);
  }
}

async function readCockpitDetailRecord(
  root: string,
  provider: 'codex' | 'antigravity',
  id: string,
  expectedEmail: string,
): Promise<z.infer<typeof detailRecordSchema> | null> {
  const folder = provider === 'codex' ? 'codex_accounts' : 'accounts';
  const filePath = path.join(root, folder, `${id}.json`);
  try {
    const parsedJson: unknown = await retryCockpitFileOperation(async () => {
      const rawBytes = await readBoundedDetailBytes(filePath);
      try {
        return JSON.parse(rawBytes.toString('utf8')) as unknown;
      } finally {
        rawBytes.fill(0);
      }
    });
    const envelope = detailEnvelopeSchema.safeParse(parsedJson);
    const payload = envelope.success
      ? await decryptCockpitEnvelope(root, provider, envelope.data)
      : parsedJson;
    const detail = detailRecordSchema.safeParse(payload);
    if (!detail.success) return null;
    if (detail.data.id !== id || detail.data.email !== expectedEmail) return null;
    return detail.data;
  } catch {
    return null;
  }
}

function extractQuotaErrorText(
  quotaError: z.infer<typeof detailRecordSchema>['quota_error'],
  disabledReason?: string | null,
): { code: string; message: string } {
  const reasonText = disabledReason?.trim() ?? '';
  if (!quotaError || typeof quotaError === 'boolean') return { code: '', message: reasonText };
  if (typeof quotaError === 'string') return { code: '', message: `${quotaError} ${reasonText}`.trim() };
  const code = quotaError.code ?? '';
  const msg = quotaError.message ?? quotaError.error ?? '';
  return { code, message: `${msg} ${reasonText}`.trim() };
}

async function resolveCockpitSummaryAccounts(
  root: string,
  provider: 'codex' | 'antigravity',
  preloadedAccounts?: CockpitAccount[],
): Promise<CockpitAccount[] | null> {
  if (preloadedAccounts) return preloadedAccounts;
  const indexResult = await readCockpitIndex(root, provider);
  if (!indexResult.readable) return null;
  return selectCockpitInventoryAccounts(indexResult.accounts).accounts;
}

type CockpitDetailRecord = z.infer<typeof detailRecordSchema>;

function isCockpitDeactivated(detail: CockpitDetailRecord, code: string, message: string): boolean {
  return (
    detail.quota?.is_forbidden === true ||
    /^(account_deactivated|account_banned|account_terminated|user_banned)$/i.test(code) ||
    /\b(?:account (?:has been |is )?(?:deactivated|banned|terminated)|user has been banned)\b/i.test(message)
  );
}

function isCockpitAuthRequired(detail: CockpitDetailRecord, message: string): boolean {
  return (
    detail.requires_reauth === true ||
    detail.pending_oauth === true ||
    /token expired|invalid_grant|re-authenticate|reauthenticate|invalid token|refresh token.*(?:expired|invalid|revoked)/i.test(message)
  );
}

function toCockpitQuotaWindow(
  percentage: number | null | undefined,
  windowPresent: boolean | null | undefined,
  resetTime: unknown,
): QuotaWindowLimit | undefined {
  if (windowPresent === false || typeof percentage !== 'number' || !Number.isFinite(percentage)) {
    return undefined;
  }
  const remaining = Math.max(0, Math.min(100, percentage));
  const used = Number((100 - remaining).toFixed(2));
  return {
    unit: 'percent',
    used,
    cap: 100,
    exceeded: remaining <= 0,
    resetAt: normalizeTimestampMs(resetTime),
  };
}

export interface CockpitCodexQuotaResult {
  readable: boolean;
  matched: boolean;
  plan?: string;
  snapshot: QuotaSnapshot;
}

/** Reads Codex quota windows and plan metadata directly from local Cockpit storage. */
export async function readCockpitCodexQuotaSnapshot(
  email: string,
  root = path.join(os.homedir(), '.cockpit_tools'),
  preloadedAccounts?: CockpitAccount[],
): Promise<CockpitCodexQuotaResult> {
  const checkedAtFallback = Date.now();
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) {
    return {
      readable: true,
      matched: false,
      snapshot: { checkedAt: checkedAtFallback, status: 'UNKNOWN', errorMessage: 'Không tìm thấy tài khoản.' },
    };
  }
  try {
    const accounts = await resolveCockpitSummaryAccounts(root, 'codex', preloadedAccounts);
    if (!accounts) {
      return {
        readable: false,
        matched: false,
        snapshot: { checkedAt: checkedAtFallback, status: 'UNKNOWN', errorMessage: 'Không đọc được dữ liệu Cockpit local.' },
      };
    }
    const matches = accounts.filter((acc) => acc.provider === 'codex' && acc.email === normalizedEmail);
    if (matches.length === 0) {
      return {
        readable: true,
        matched: false,
        snapshot: { checkedAt: checkedAtFallback, status: 'UNKNOWN', errorMessage: 'Không tìm thấy tài khoản tương ứng trong Cockpit.' },
      };
    }
    if (matches.length > 1) {
      return {
        readable: true,
        matched: false,
        snapshot: { checkedAt: checkedAtFallback, status: 'UNKNOWN', errorMessage: 'Có nhiều tài khoản hoặc workspace dùng chung email trong Cockpit.' },
      };
    }
    const summary = matches[0];
    const detail = await readCockpitDetailRecord(root, 'codex', summary.id, normalizedEmail);
    const plan = normalizeCockpitPlan('codex', detail?.plan_type ?? summary.plan);
    const checkedAt = normalizeTimestampMs(
      detail?.usage_updated_at ??
      detail?.quota?.last_updated ??
      detail?.quota?.quota_summary_updated_at ??
      detail?.subscription_query_last_success_at,
    ) ?? checkedAtFallback;

    if (!detail) {
      return {
        readable: true,
        matched: true,
        plan,
        snapshot: { checkedAt, status: 'UNKNOWN', errorMessage: 'Chưa có dữ liệu chi tiết cho tài khoản này trong Cockpit.' },
      };
    }

    const { code, message } = extractQuotaErrorText(detail.quota_error, detail.disabled_reason);
    if (isCockpitDeactivated(detail, code, message)) {
      return {
        readable: true,
        matched: true,
        plan,
        snapshot: { checkedAt, status: 'ERROR', authRequired: true, errorMessage: 'Cockpit xác nhận tài khoản bị vô hiệu hóa hoặc bị khóa.' },
      };
    }
    if (detail.disabled === true) {
      return {
        readable: true,
        matched: true,
        plan,
        snapshot: { checkedAt, status: 'UNKNOWN', errorMessage: 'Tài khoản đang bị tắt trong Cockpit.' },
      };
    }
    if (isCockpitAuthRequired(detail, message)) {
      return {
        readable: true,
        matched: true,
        plan,
        snapshot: { checkedAt, status: 'ERROR', authRequired: true, errorMessage: 'Phiên xác thực cần đăng nhập lại trong Cockpit.' },
      };
    }
    if (detail.quota_error != null && detail.quota_error !== false) {
      return {
        readable: true,
        matched: true,
        plan,
        snapshot: { checkedAt, status: 'ERROR', errorMessage: message || 'Cockpit báo lỗi khi kiểm tra quota.' },
      };
    }

    const fiveHour = toCockpitQuotaWindow(detail.quota?.hourly_percentage, detail.quota?.hourly_window_present, detail.quota?.hourly_reset_time);
    const weekly = toCockpitQuotaWindow(detail.quota?.weekly_percentage, detail.quota?.weekly_window_present, detail.quota?.weekly_reset_time);
    if (!fiveHour && !weekly) {
      return {
        readable: true,
        matched: true,
        plan,
        snapshot: { checkedAt, status: 'UNKNOWN', errorMessage: 'Chưa có dữ liệu kiểm tra quota trong Cockpit.' },
      };
    }

    const exhausted = Boolean(fiveHour?.exceeded || weekly?.exceeded);
    const snapshot: QuotaSnapshot = {
      checkedAt,
      status: exhausted ? 'EXHAUSTED' : 'OK',
      ...(fiveHour ? { fiveHour } : {}),
      ...(weekly ? { weekly } : {}),
    };
    return { readable: true, matched: true, plan, snapshot };
  } catch {
    return {
      readable: false,
      matched: false,
      snapshot: { checkedAt: checkedAtFallback, status: 'UNKNOWN', errorMessage: 'Không đọc được dữ liệu Cockpit local.' },
    };
  }
}

export async function probeCockpitAccount(
  provider: 'codex' | 'antigravity',
  email: string,
  root = path.join(os.homedir(), '.cockpit_tools'),
  preloadedAccounts?: CockpitAccount[],
): Promise<OmniHealthResult> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return createUnknownHealth('Không tìm thấy tài khoản.', 'MISSING');
  try {
    const accounts = await resolveCockpitSummaryAccounts(root, provider, preloadedAccounts);
    if (!accounts) {
      return createUnknownHealth('Không đọc được dữ liệu Cockpit local.', 'UNAVAILABLE');
    }
    const matches = accounts.filter(acc => acc.provider === provider && acc.email === normalizedEmail);
    if (matches.length === 0) {
      return createUnknownHealth('Không tìm thấy tài khoản tương ứng trong Cockpit.', 'MISSING');
    }
    if (matches.length > 1) {
      return createUnknownHealth('Có nhiều tài khoản hoặc workspace dùng chung email trong Cockpit.', 'AMBIGUOUS');
    }
    const summary = matches[0];
    const detail = await readCockpitDetailRecord(root, provider, summary.id, normalizedEmail);
    const rawPlan = provider === 'codex'
      ? (detail?.plan_type ?? summary.plan)
      : (detail?.quota?.subscription_tier ?? detail?.quota?.tier_id ?? summary.plan);
    const plan = normalizeCockpitPlan(provider, rawPlan);
    const checkedAt = parseTimestampIso(
      detail?.usage_updated_at ??
      detail?.quota?.last_updated ??
      detail?.quota?.quota_summary_updated_at ??
      detail?.subscription_query_last_success_at
    ) ?? '';

    if (!detail) {
      return {
        ...createUnknownHealth('Chưa có dữ liệu chi tiết cho tài khoản này trong Cockpit.', 'UNKNOWN'),
        checkedAt,
        plan,
      };
    }

    const { code, message } = extractQuotaErrorText(detail.quota_error, detail.disabled_reason);
    if (isCockpitDeactivated(detail, code, message)) {
      return {
        success: true,
        status: 'DIE',
        health: 'BLOCKED',
        reason: 'Cockpit xác nhận tài khoản bị vô hiệu hóa hoặc bị khóa.',
        checkedAt,
        plan,
      };
    }

    if (detail.disabled === true) {
      return {
        success: false,
        status: 'UNKNOWN',
        health: 'DISABLED',
        reason: 'Tài khoản đang bị tắt trong Cockpit. Không kết luận tài khoản chết.',
        checkedAt,
        plan,
      };
    }

    if (isCockpitAuthRequired(detail, message)) {
      return {
        success: false,
        status: 'UNKNOWN',
        health: 'AUTH_REQUIRED',
        reason: 'Phiên xác thực cần đăng nhập lại trong Cockpit; chưa có bằng chứng tài khoản chết.',
        checkedAt,
        plan,
      };
    }

    if (detail.quota_error != null && detail.quota_error !== false) {
      return {
        success: false,
        status: 'UNKNOWN',
        health: 'UNAVAILABLE',
        reason: 'Cockpit báo lỗi khi kiểm tra quota; chưa xác minh được trạng thái.',
        checkedAt,
        plan,
      };
    }

    const quota = detail.quota;
    if (provider === 'codex') {
      const hasHourly = quota?.hourly_window_present !== false && typeof quota?.hourly_percentage === 'number';
      const hasWeekly = quota?.weekly_window_present !== false && typeof quota?.weekly_percentage === 'number';
      if (!hasHourly && !hasWeekly && !detail.usage_updated_at) {
        return {
          success: false,
          status: 'UNKNOWN',
          health: 'UNKNOWN',
          reason: 'Chưa có dữ liệu kiểm tra quota trong Cockpit.',
          checkedAt,
          plan,
        };
      }
      const exhausted =
        (hasHourly && (quota?.hourly_percentage ?? 100) <= 0) ||
        (hasWeekly && (quota?.weekly_percentage ?? 100) <= 0);
      return {
        success: true,
        status: 'ALIVE',
        health: exhausted ? 'QUOTA_LIMITED' : 'VERIFIED',
        reason: exhausted
          ? 'Đã xác minh qua Cockpit; hạn mức đang hết nhưng tài khoản vẫn hoạt động.'
          : 'Đã đọc trạng thái và gói từ dữ liệu Cockpit.',
        checkedAt,
        plan,
      };
    }

    // Antigravity
    const models = quota?.models ?? [];
    if (!quota && !detail.usage_updated_at) {
      return {
        success: false,
        status: 'UNKNOWN',
        health: 'UNKNOWN',
        reason: 'Chưa có dữ liệu kiểm tra quota trong Cockpit.',
        checkedAt,
        plan,
      };
    }
    const exhausted = models.length > 0 && models.every(model => typeof model.percentage === 'number' && model.percentage <= 0);
    return {
      success: true,
      status: 'ALIVE',
      health: exhausted ? 'QUOTA_LIMITED' : 'VERIFIED',
      reason: exhausted
        ? 'Đã xác minh qua Cockpit; hạn mức đang hết nhưng tài khoản vẫn hoạt động.'
        : 'Đã đọc trạng thái và gói từ dữ liệu Cockpit.',
      checkedAt,
      plan,
    };
  } catch {
    return createUnknownHealth('Không đọc được dữ liệu Cockpit local.', 'UNAVAILABLE');
  }
}

export async function enrichCockpitAccountsWithHealth(
  accounts: CockpitAccount[],
  root = path.join(os.homedir(), '.cockpit_tools'),
): Promise<Array<{ provider: 'codex' | 'antigravity'; email: string; healthResult: OmniHealthResult }>> {
  const uniqueIdentities = [...new Map(accounts.map(acc => [`${acc.provider}:${acc.email}`, acc])).values()];
  return Promise.all(
    uniqueIdentities.map(async (acc) => ({
      provider: acc.provider,
      email: acc.email,
      healthResult: await probeCockpitAccount(acc.provider, acc.email, root, accounts),
    }))
  );
}
