import fs from 'fs';
import path from 'path';
import os from 'os';
import { z } from 'zod';
import { BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc-events';
import { OmniRouteCallLog } from '../shared/types';
import { isOmniRouteActivityCall } from '../shared/omniroute-calls';
import { invalidateTokenStatsCache } from './token-stats';

let callLogWatcher: fs.FSWatcher | null = null;
let recentCallsCache: OmniRouteCallLog[] = [];
const MAX_CACHE_SIZE = 50;

const outputTimingSchema = z.object({
  version: z.literal(1),
  source: z.literal('gateway_sse_output'),
  boundary: z.literal('first_to_last_output'),
  generationMs: z.number().finite().positive(),
  outputEvents: z.number().int().min(2),
  complete: z.literal(true),
  usageSource: z.literal('reported'),
  tokenScope: z.literal('observed_output'),
}).strict();

/**
 * Đường dẫn thư mục call_logs của OmniRoute trên máy tính người dùng
 * Thông thường ở: %USERPROFILE%/.omniroute/call_logs hoặc ~/.omniroute/call_logs
 */
export function getOmniRouteCallLogsDir(): string {
  const home = os.homedir();
  return path.join(home, '.omniroute', 'call_logs');
}

/**
 * Tính toán số tokens an toàn từ object hoặc number
 */
function extractTokenCount(tokensVal: any): number | undefined {
  if (typeof tokensVal === 'number' && !isNaN(tokensVal)) {
    return tokensVal;
  }
  if (tokensVal && typeof tokensVal === 'object') {
    const inTokens = typeof tokensVal.in === 'number' && !isNaN(tokensVal.in) ? tokensVal.in : 0;
    const outTokens = typeof tokensVal.out === 'number' && !isNaN(tokensVal.out) ? tokensVal.out : 0;
    const sum = inTokens + outTokens;
    if (sum > 0 || tokensVal.in !== undefined || tokensVal.out !== undefined) {
      return sum;
    }
  }
  return undefined;
}

/**
 * Đọc file log gần nhất hoặc parse log entry
 */
export function parseCallLogFile(filePath: string): OmniRouteCallLog | null {
  try {
    if (fs.statSync(filePath).size > 2_000_000) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(raw);
    const summary = data?.summary || {};

    // Chuẩn hóa format log của OmniRoute (ưu tiên data.summary, fallback sang top-level fields)
    const id = summary.id || data.id || path.basename(filePath, path.extname(filePath));
    const timestamp = summary.timestamp || data.timestamp || data.createdAt || data.time || new Date().toISOString();
    const model = summary.model || summary.requestedModel || data.model || data.requestedModel || data.modelName || data.body?.model || 'Không rõ';
    const combo = summary.comboName || data.combo || data.comboName || data.package || data.packageName || '';
    const status = String(summary.status ?? data.status ?? (data.error ? '500' : '200'));
    const hasExplicitStatus = summary.status !== undefined || data.status !== undefined;
    const successfulStatus = hasExplicitStatus && /^2\d{2}$/.test(status);
    const duration_ms = summary.duration ?? data.duration_ms ?? data.latency ?? data.duration ?? undefined;

    // Tính tokens an toàn: cộng in + out nếu là object, lấy trực tiếp nếu là number
    let tokens = extractTokenCount(summary.tokens);
    if (tokens === undefined) {
      tokens = extractTokenCount(data.tokens);
    }
    if (tokens === undefined && (typeof data.totalTokens === 'number' || typeof data.usage?.total_tokens === 'number')) {
      tokens = data.totalTokens ?? data.usage?.total_tokens;
    }

    const rawOutputTokens = typeof summary.tokens?.out === 'number' ? summary.tokens.out
      : typeof data.tokens?.out === 'number' ? data.tokens.out
      : typeof data.usage?.output_tokens === 'number' ? data.usage.output_tokens
      : typeof data.usage?.completion_tokens === 'number' ? data.usage.completion_tokens : undefined;
    const outputUsage = summary.tokens?.out ?? data.tokens?.out ?? data.usage?.output_tokens ?? data.usage?.completion_tokens;
    const rawUsage = summary.usage ?? data.usage;
    const usageEstimated = rawUsage?.estimated === true
      || rawUsage?._omniroute?.usageEstimated === true
      || data.responseBody?._omniroute?.usageEstimated === true;
    const hasOutputUsage = typeof outputUsage === 'number' && Number.isFinite(outputUsage) && Number.isInteger(outputUsage) && outputUsage > 0;
    const usageProvenance = successfulStatus
      ? usageEstimated ? 'estimated' as const : hasOutputUsage ? 'log-derived' as const : 'absent' as const
      : undefined;
    const output_tokens = successfulStatus && !usageEstimated && hasOutputUsage
      && typeof rawOutputTokens === 'number' && Number.isFinite(rawOutputTokens)
      && Number.isInteger(rawOutputTokens) && rawOutputTokens > 0 ? rawOutputTokens : undefined;
    const rawDuration = summary.duration;
    const parsedDuration = successfulStatus && typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;
    const parsedTiming = successfulStatus ? outputTimingSchema.safeParse(summary.outputTiming) : null;

    return {
      id,
      model,
      requestedModel: summary.requestedModel || data.requestedModel,
      provider: summary.provider || data.provider,
      account: summary.account || data.account,
      combo: combo || undefined,
      package: combo || undefined,
      timestamp,
      status,
      tokens,
      duration_ms,
      request_duration_ms: parsedDuration,
      output_tokens,
      output_timing: parsedTiming?.success ? parsedTiming.data : undefined,
      usage_provenance: usageProvenance,
    };
  } catch {
    return null;
  }
}

/**
 * Quét tất cả file *.json trong một thư mục (và thư mục con bên trong nếu có)
 */
function collectJsonFilesInDir(dir: string, fileList: { file: string; mtime: number }[] = []): { file: string; mtime: number }[] {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        collectJsonFilesInDir(fullPath, fileList);
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        try {
          fileList.push({ file: fullPath, mtime: fs.statSync(fullPath).mtimeMs });
        } catch {}
      }
    }
  } catch (err) {
    console.warn('[OmniRoute Call Monitor] Lỗi khi duyệt thư mục:', dir, err);
  }
  return fileList;
}

const DATE_DIR_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function orderCallLogSubdirectories(logsDir: string, dirNames: string[]): string[] {
  const dated = dirNames.filter((name) => DATE_DIR_PATTERN.test(name)).sort((a, b) => b.localeCompare(a));
  const undated = dirNames
    .filter((name) => !DATE_DIR_PATTERN.test(name))
    .map((name) => {
      try {
        return { name, mtime: fs.statSync(path.join(logsDir, name)).mtimeMs };
      } catch {
        return { name, mtime: 0 };
      }
    })
    .sort((a, b) => b.mtime - a.mtime)
    .map((item) => item.name);
  return [...dated, ...undated];
}

function appendValidCalls(candidates: { file: string; mtime: number }[], target: OmniRouteCallLog[]): boolean {
  candidates.sort((a, b) => b.mtime - a.mtime);
  for (const item of candidates) {
    const parsed = parseCallLogFile(item.file);
    if (!parsed || !isOmniRouteActivityCall(parsed)) continue;
    target.push(parsed);
    if (target.length >= MAX_CACHE_SIZE) return true;
  }
  return false;
}

/**
 * Load ban đầu các log gần nhất khi khởi động (ưu tiên thư mục ngày mới nhất và dừng sớm khi đủ MAX_CACHE_SIZE)
 */
export function loadRecentCallLogs(): OmniRouteCallLog[] {
  const logsDir = getOmniRouteCallLogsDir();
  if (!fs.existsSync(logsDir)) {
    return [];
  }

  try {
    const entries = fs.readdirSync(logsDir, { withFileTypes: true });
    const rootFiles: { file: string; mtime: number }[] = [];
    const dirNames: string[] = [];

    for (const entry of entries) {
      if (entry.isDirectory()) {
        dirNames.push(entry.name);
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        try {
          const fullPath = path.join(logsDir, entry.name);
          rootFiles.push({ file: fullPath, mtime: fs.statSync(fullPath).mtimeMs });
        } catch {}
      }
    }

    const logs: OmniRouteCallLog[] = [];
    const orderedDirs = orderCallLogSubdirectories(logsDir, dirNames);
    for (const dirName of orderedDirs) {
      const files = collectJsonFilesInDir(path.join(logsDir, dirName));
      if (appendValidCalls(files, logs)) {
        recentCallsCache = logs;
        return logs;
      }
    }

    if (rootFiles.length > 0) {
      appendValidCalls(rootFiles, logs);
    }
    recentCallsCache = logs;
    return logs;
  } catch (err) {
    console.warn('[OmniRoute Call Monitor] Không thể đọc danh sách file log:', err);
    return [];
  }
}

export function getCachedRecentCalls(): OmniRouteCallLog[] {
  return recentCallsCache;
}

/**
 * Bắt đầu theo dõi thư mục log bằng fs.watch (recursive) và bắn IPC về UI
 */
export function startOmniRouteCallMonitor(
  mainWindow: BrowserWindow,
  onCallActivity?: (call: OmniRouteCallLog) => void,
): void {
  const logsDir = getOmniRouteCallLogsDir();

  // Load cache ban đầu
  loadRecentCallLogs();

  if (!fs.existsSync(logsDir)) {
    try {
      fs.mkdirSync(logsDir, { recursive: true });
    } catch {}
  }

  if (!fs.existsSync(logsDir)) {
    return;
  }

  try {
    let debounceTimer: NodeJS.Timeout | null = null;
    callLogWatcher = fs.watch(logsDir, { recursive: true }, (eventType, filename) => {
      if (!filename || !filename.endsWith('.json')) return;

      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        // Chuẩn hóa đường dẫn tương đối (xử lý cả \ và / trên Windows)
        const normalizedRel = filename.replace(/\\/g, '/');
        const filePath = path.join(logsDir, ...normalizedRel.split('/'));

        const tryParseAndEmit = (retryCount = 0) => {
          if (!fs.existsSync(filePath)) return;
          const parsed = parseCallLogFile(filePath);
          if (parsed) {
            if (!isOmniRouteActivityCall(parsed)) return;
            // Cập nhật cache
            recentCallsCache = [parsed, ...recentCallsCache.filter((c) => c.id !== parsed.id)].slice(0, MAX_CACHE_SIZE);
            invalidateTokenStatsCache();
            onCallActivity?.(parsed);

            // Bắn IPC push đến MainWindow nếu cửa sổ còn mở
            if (!mainWindow.isDestroyed()) {
              mainWindow.webContents.send(IPC_CHANNELS.OMNIROUTE_CALL_LOG_UPDATE, parsed);
            }
          } else if (retryCount < 2) {
            // File có thể đang được OmniRoute ghi (incomplete write), retry sau 100ms
            setTimeout(() => tryParseAndEmit(retryCount + 1), 100);
          }
        };

        tryParseAndEmit();
      }, 150);
    });
  } catch (err) {
    console.warn('[OmniRoute Call Monitor] Không thể khởi tạo fs.watch:', err);
  }
}

export function stopOmniRouteCallMonitor(): void {
  if (callLogWatcher) {
    try {
      callLogWatcher.close();
    } catch {}
    callLogWatcher = null;
  }
}
