import { createDecipheriv } from 'crypto';
import { open } from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { cockpitPageInputSchema } from '../shared/cockpit';
import type { CockpitCodexAccount, CockpitControlSnapshot, CockpitPoolQuota, CockpitRefreshResult, CockpitQuotaWindow } from '../shared/cockpit';
import { retryCockpitFileOperation } from './cockpit-client';

const cockpitDefaultRoot = () => path.join(os.homedir(), '.cockpit_tools');
const safeId = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/);
const text = z.string().trim().max(254).nullable().optional().transform(value => value || null);
const timestamp = z.union([z.string().max(100), z.number()]).nullable().optional();
const summarySchema = z.object({ id: safeId, email: z.string().trim().toLowerCase().email().max(254), plan_type: text, subscription_active_until: timestamp });
const indexSchema = z.object({ accounts: z.array(z.unknown()).max(1000) });
const quotaSchema = z.object({
  hourly_percentage: z.number().finite().optional(), hourly_reset_time: timestamp,
  hourly_window_minutes: z.number().finite().nullable().optional(), hourly_window_present: z.boolean().nullable().optional(),
  weekly_percentage: z.number().finite().optional(), weekly_reset_time: timestamp,
  weekly_window_minutes: z.number().finite().nullable().optional(), weekly_window_present: z.boolean().nullable().optional(),
  reset_credits_available: z.number().int().min(0).nullable().optional(),
});
const detailSchema = summarySchema.extend({
  account_id: text, organization_id: text, account_name: text, usage_updated_at: timestamp,
  subscription_query_last_success_at: timestamp, subscription_query_last_error: text,
  requires_reauth: z.boolean().optional(), quota_error: z.unknown().optional().transform(value => value != null),
  quota: quotaSchema.nullable().optional(),
});
const envelopeSchema = z.object({
  version: z.literal(1), kind: z.literal('codex'), algorithm: z.literal('AES-256-GCM'),
  nonce: z.string().max(32), ciphertext: z.string().max(2 * 1024 * 1024),
});
const apiKeySchema = z.object({
  key: z.string().trim().min(1).max(2000).regex(/^[^\r\n]+$/), enabled: z.boolean().default(true),
  inheritAccountPool: z.boolean().nullable().optional(), accountIds: z.array(safeId).max(1000).default([]),
});
const poolSchema = z.object({
  enabled: z.boolean(), port: z.number().int().min(1).max(65535),
  apiKey: z.string().max(2000).optional(), apiKeys: z.array(apiKeySchema).max(1000).default([]),
  accessScope: z.enum(['localhost', 'lan']).optional(), routingStrategy: z.string().max(100).optional(),
  boundOauthAccountId: safeId.nullable().optional(), accountIds: z.array(safeId).max(1000),
  pausedAccountIds: z.array(safeId).max(1000).default([]),
});
const reportSchema = z.object({
  report_enabled: z.boolean(), report_port: z.number().int().min(1).max(65535), report_token: z.string().trim().min(1).max(2000),
});
const count = z.number().int().min(0).max(100000);
const aggregateSchema = z.object({
  version: z.literal(1), scope: z.literal('api_key_account_pool'), accountCount: count,
  availableAccountCount: count, abnormalAccountCount: count, cooldownAccountCount: count, missingAccountCount: count,
  fiveHourRemainingPercent: z.number().finite().min(0).max(100000).nullable().optional(),
  fiveHourCapacityPercent: z.number().finite().min(0).max(100000).nullable().optional(),
  weeklyRemainingPercent: z.number().finite().min(0).max(100000).nullable().optional(),
  weeklyCapacityPercent: z.number().finite().min(0).max(100000).nullable().optional(),
  updatedAt: timestamp, stale: z.boolean(),
});
type Summary = z.infer<typeof summarySchema>;
type Detail = z.infer<typeof detailSchema>;

async function readFileBytes(file: FileHandle, bytes: Buffer, offset = 0): Promise<Buffer> {
  if (offset >= bytes.length) throw new Error('Cockpit file size limit exceeded');
  const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
  return bytesRead === 0 ? bytes.subarray(0, offset) : readFileBytes(file, bytes, offset + bytesRead);
}

async function readBoundedFile(filePath: string, maxBytes = 2 * 1024 * 1024): Promise<Buffer> {
  const file = await open(filePath, 'r');
  try {
    const metadata = await file.stat();
    if (!metadata.isFile() || metadata.size > maxBytes) throw new Error('Invalid Cockpit file');
    return await readFileBytes(file, Buffer.alloc(Math.min(metadata.size + 1, maxBytes + 1)));
  } finally { await file.close(); }
}

async function readCockpitJson(filePath: string): Promise<unknown> {
  return retryCockpitFileOperation(async () => {
    const bytes = await readBoundedFile(filePath);
    try {
      return JSON.parse(bytes.toString('utf8'));
    } finally {
      bytes.fill(0);
    }
  });
}

function normalizeTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '') return null;
  const numeric = Number(raw);
  const result = Number.isFinite(numeric) ? numeric * (numeric < 100000000000 ? 1000 : 1)
    : typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(raw) ? Date.parse(raw) : NaN;
  return Number.isFinite(result) && result > 0 && result <= 8640000000000000 ? result : null;
}

function readQuotaWindow(percent: number | undefined, reset: unknown, minutes: number | null | undefined, present: boolean | null | undefined): CockpitQuotaWindow | null {
  if (present === false || percent === undefined || percent < 0 || percent > 100) return null;
  return { remainingPercent: percent, resetAt: normalizeTimestamp(reset), windowMinutes: minutes != null && minutes > 0 ? minutes : null };
}

function mapCockpitAccount(summary: Summary, detail: Detail | null, observedAt: number): CockpitCodexAccount {
  const quota = detail?.quota;
  const quotaUpdatedAt = normalizeTimestamp(detail?.usage_updated_at);
  return {
    id: summary.id, email: summary.email, accountId: detail?.account_id ?? null,
    organizationId: detail?.organization_id ?? null, accountName: detail?.account_name ?? null,
    plan: detail?.plan_type ?? summary.plan_type ?? null,
    subscriptionEndsAt: normalizeTimestamp(detail?.subscription_active_until ?? summary.subscription_active_until),
    subscriptionCheckedAt: normalizeTimestamp(detail?.subscription_query_last_success_at),
    subscriptionQueryFailed: Boolean(detail?.subscription_query_last_error), quotaUpdatedAt,
    primary: quota ? readQuotaWindow(quota.hourly_percentage, quota.hourly_reset_time, quota.hourly_window_minutes, quota.hourly_window_present) : null,
    secondary: quota ? readQuotaWindow(quota.weekly_percentage, quota.weekly_reset_time, quota.weekly_window_minutes, quota.weekly_window_present) : null,
    resetCredits: quota?.reset_credits_available ?? null, requiresReauth: detail?.requires_reauth ?? false,
    quotaError: detail?.quota_error ?? false, stale: quotaUpdatedAt === null || quotaUpdatedAt > observedAt || observedAt - quotaUpdatedAt > 900000,
    inPool: false, paused: false, isOAuthRepresentative: false, detailAvailable: detail !== null,
  };
}

async function readAccountDetail(summary: Summary, root: string, observedAt: number): Promise<CockpitCodexAccount> {
  try {
    const detail = detailSchema.parse(await readAccountSnapshot(path.join(root, 'codex_accounts', `${summary.id}.json`), root));
    if (detail.id !== summary.id || detail.email !== summary.email) throw new Error('Cockpit detail identity mismatch');
    return mapCockpitAccount(summary, detail, observedAt);
  } catch { return mapCockpitAccount(summary, null, observedAt); }
}

async function readAccountSnapshot(filePath: string, root: string): Promise<unknown> {
  const value = await readCockpitJson(filePath);
  const envelope = envelopeSchema.safeParse(value);
  if (!envelope.success) return value;
  const keyBytes = await retryCockpitFileOperation(() => readBoundedFile(path.join(root, 'secure-account-storage.key'), 256));
  const key = Buffer.from(keyBytes.toString('utf8').trim(), 'base64');
  keyBytes.fill(0);
  const nonce = Buffer.from(envelope.data.nonce, 'base64');
  const ciphertext = Buffer.from(envelope.data.ciphertext, 'base64');
  try {
    if (key.length !== 32 || nonce.length !== 12 || ciphertext.length < 16) throw new Error('Invalid Cockpit envelope');
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    decipher.setAuthTag(ciphertext.subarray(-16));
    const plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
    try { return JSON.parse(plaintext.toString('utf8')); } finally { plaintext.fill(0); }
  } finally { key.fill(0); ciphertext.fill(0); }
}

async function readResponseText(response: Response, maxBytes = 2 * 1024 * 1024): Promise<string> {
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Cockpit request failed');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  const state = { length: 0 };
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) return Buffer.concat(chunks).toString('utf8');
      state.length += next.value.length;
      if (state.length > maxBytes) throw new Error('Cockpit response too large');
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
}

async function readPoolQuota(pool: z.infer<typeof poolSchema>): Promise<CockpitPoolQuota | null> {
  if (!pool.enabled) return null;
  // A limited API key cannot represent the full configured pool.
  const bearer = pool.apiKeys.length === 0 ? pool.apiKey : pool.apiKeys.find(key => key.enabled &&
    (key.inheritAccountPool === true || (key.inheritAccountPool == null && key.accountIds.length === 0)))?.key;
  if (!bearer || /[\r\n]/.test(bearer)) return null;
  const response = await fetch(`http://127.0.0.1:${pool.port}/v1/cockpit/quota`, {
    headers: { Authorization: `Bearer ${bearer}`, Connection: 'close' }, redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  const value = aggregateSchema.parse(JSON.parse(await readResponseText(response)));
  return {
    accountCount: value.accountCount, availableAccountCount: value.availableAccountCount,
    abnormalAccountCount: value.abnormalAccountCount, cooldownAccountCount: value.cooldownAccountCount,
    missingAccountCount: value.missingAccountCount, fiveHourRemainingPercent: value.fiveHourRemainingPercent ?? null,
    fiveHourCapacityPercent: value.fiveHourCapacityPercent ?? null, weeklyRemainingPercent: value.weeklyRemainingPercent ?? null,
    weeklyCapacityPercent: value.weeklyCapacityPercent ?? null, updatedAt: normalizeTimestamp(value.updatedAt), stale: value.stale,
  };
}

async function readPoolSnapshot(pool: z.infer<typeof poolSchema> | null, rows: Summary[]): Promise<CockpitControlSnapshot['pool']> {
  const empty: CockpitControlSnapshot['pool'] = { configured: false, enabled: false, endpoint: null,
    accessScope: null, routingStrategy: null, memberCount: 0, pausedCount: 0, oauthRepresentativeId: null,
    oauthRepresentativeEmail: null, quota: null, connection: 'UNAVAILABLE' };
  if (!pool) return empty;
  try {
    const quota = await readPoolQuota(pool).catch(() => null);
    return { configured: true, enabled: pool.enabled, endpoint: `http://127.0.0.1:${pool.port}/v1`,
      accessScope: pool.accessScope ?? null, routingStrategy: pool.routingStrategy ?? null,
      memberCount: new Set(pool.accountIds).size, pausedCount: new Set(pool.pausedAccountIds.filter(id => pool.accountIds.includes(id))).size,
      oauthRepresentativeId: pool.boundOauthAccountId ?? null,
      oauthRepresentativeEmail: rows.find(row => row.id === pool.boundOauthAccountId)?.email ?? null,
      quota, connection: !pool.enabled ? 'DISABLED' : quota ? 'ONLINE' : 'UNAVAILABLE' };
  } catch { return empty; }
}

async function readReportConfiguration(root: string) {
  try { return reportSchema.parse(await readCockpitJson(path.join(root, 'config.json'))); }
  catch { return null; }
}

async function readAccountPage(rows: Summary[], root: string, observedAt: number, offset = 0): Promise<CockpitCodexAccount[]> {
  if (offset >= rows.length) return [];
  const accounts = await Promise.all(rows.slice(offset, offset + 4).map(row => readAccountDetail(row, root, observedAt)));
  return accounts.concat(await readAccountPage(rows, root, observedAt, offset + 4));
}

async function readAccountIndex(root: string): Promise<{ rows: Summary[]; warnings: string[] }> {
  try {
    const input = indexSchema.parse(await readCockpitJson(path.join(root, 'codex_accounts.json')));
    const parsed = input.accounts.map(row => summarySchema.safeParse(row));
    const rows = parsed.flatMap(row => row.success ? [row.data] : []);
    const unique = rows.filter((row, index) => rows.findIndex(candidate => candidate.id === row.id) === index);
    return { rows: unique, warnings: parsed.some(row => !row.success) || unique.length !== rows.length ? ['Cockpit: một số mục chỉ mục không hợp lệ hoặc trùng ID đã bị bỏ qua.'] : [] };
  } catch { return { rows: [], warnings: ['Không đọc được chỉ mục Codex của Cockpit.'] }; }
}

export async function readCockpitControlSnapshot(input: z.infer<typeof cockpitPageInputSchema>, root = cockpitDefaultRoot()): Promise<CockpitControlSnapshot> {
  const query = cockpitPageInputSchema.parse(input);
  const observedAt = Date.now();
  const index = await readAccountIndex(root);
  const rows = index.rows.filter(row => row.email.includes(query.search.toLowerCase()) || row.id.toLowerCase().includes(query.search.toLowerCase()))
    .sort((left, right) => left.email.localeCompare(right.email) || left.id.localeCompare(right.id));
  const accounts = await readAccountPage(rows.slice(query.offset, query.offset + query.limit), root, observedAt);
  const warnings = [...index.warnings];
  if (accounts.some(account => !account.detailAvailable)) warnings.push('Một số chi tiết tài khoản Cockpit chưa đọc được; quota chưa được xác minh.');
  const [report, collection] = await Promise.all([
    readReportConfiguration(root),
    readCockpitJson(path.join(root, 'codex_local_access.json')).then(value => poolSchema.safeParse(value)).catch(() => null),
  ]);
  const membership = collection?.success ? collection.data : null;
  const pool = await readPoolSnapshot(membership, index.rows);
  if (!pool.configured) warnings.push('Chưa đọc được cấu hình API pool Cockpit; thông tin thành viên và OAuth đại diện chưa được xác minh.');
  if (pool.enabled && pool.quota === null) warnings.push('Chưa xác minh được quota API pool qua Cockpit; dịch vụ có thể thiếu key đủ quyền, không hỗ trợ endpoint hoặc chưa kết nối được. Cấu hình nhóm bên dưới là dữ liệu đã lưu.');
  return { observedAt, total: rows.length, offset: query.offset, limit: query.limit,
    accounts: accounts.map(account => ({ ...account, inPool: membership?.accountIds.includes(account.id) ?? false,
      paused: membership?.pausedAccountIds.includes(account.id) ?? false, isOAuthRepresentative: pool.oauthRepresentativeId === account.id })),
    pool, capabilities: { requestRefresh: report?.report_enabled === true, editPool: false, bindOAuth: false }, warnings };
}

const cockpitRefreshRequests = new Map<string, Promise<CockpitRefreshResult>>();

export function requestCockpitRefresh(root = cockpitDefaultRoot()): Promise<CockpitRefreshResult> {
  const pending = cockpitRefreshRequests.get(root);
  if (pending) return pending;
  const request = refreshCockpitQuota(root).finally(() => { cockpitRefreshRequests.delete(root); });
  cockpitRefreshRequests.set(root, request);
  return request;
}

async function refreshCockpitQuota(root: string): Promise<CockpitRefreshResult> {
  const report = await readReportConfiguration(root);
  if (!report?.report_enabled) return { success: false, message: 'Chưa bật dịch vụ báo cáo Cockpit. Bật Web Report trong Cockpit hoặc kiểm tra trực tiếp tại đó.' };
  try {
    const url = `http://127.0.0.1:${report.report_port}/report?token=${encodeURIComponent(report.report_token)}&format=yaml`;
    const response = await fetch(url, { headers: { Connection: 'close' }, redirect: 'error', signal: AbortSignal.timeout(45000) });
    await readResponseText(response);
    return { success: true, message: 'Cockpit đã tiếp nhận yêu cầu theo lịch kiểm tra của nó. Dữ liệu có thể vẫn là bản lưu; xem thời điểm cập nhật từng nick.' };
  } catch { return { success: false, message: 'Chưa xác nhận được yêu cầu Cockpit. Hãy đọc lại dữ liệu; không tự gửi lại khi lần trước có thể còn chạy.' }; }
}
