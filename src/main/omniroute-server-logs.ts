import { FSWatcher, watch, statSync, openSync, readSync, closeSync } from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { OmniRouteServerLog } from '../shared/types';

const MAX_RECENT_LOGS = 200;
const MAX_READ_BYTES = 256_000;
const LOG_FILE_NAME = 'app.log';
const LOG_DIRECTORY = path.join(os.homedir(), '.omniroute', 'logs', 'application');
const LOG_FILE_PATH = path.join(LOG_DIRECTORY, LOG_FILE_NAME);
const logEntrySchema = z.object({
  timestamp: z.string().optional(),
  level: z.string().optional(),
  component: z.string().optional(),
  message: z.string(),
});

let recentLogs: OmniRouteServerLog[] = [];
let logOffset = 0;
let pendingLine = '';
let nextLogId = 0;
let fileWatcher: FSWatcher | null = null;
let pollInterval: NodeJS.Timeout | null = null;
let isReading = false;
const listeners = new Set<(log: OmniRouteServerLog) => void>();

export function parseOmniRouteServerLog(line: string): OmniRouteServerLog | null {
  try {
    const result = logEntrySchema.safeParse(JSON.parse(line));
    if (!result.success) return null;
    const entry = result.data;

    const timestamp = entry.timestamp ?? new Date().toISOString();
    return {
      id: `${timestamp}-${nextLogId++}`,
      timestamp,
      level: entry.level ?? 'info',
      component: entry.component ?? 'OmniRoute',
      message: redactOmniRouteLogMessage(entry.message).slice(0, 8192),
    };
  } catch {
    return null;
  }
}

export function redactOmniRouteLogMessage(message: string): string {
  return message
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/((?:authorization|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|cookie)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[REDACTED]');
}

export function getRecentOmniRouteServerLogs(): OmniRouteServerLog[] {
  if (recentLogs.length === 0) loadRecentLogs();
  return [...recentLogs];
}

export function startOmniRouteServerLogMonitor(onLog: (log: OmniRouteServerLog) => void): void {
  listeners.add(onLog);
  if (fileWatcher) return;

  loadRecentLogs();
  try {
    fileWatcher = watch(LOG_DIRECTORY, (_event, filename) => {
      if (filename?.toString() === LOG_FILE_NAME) readNewLogs();
    });
  } catch {
    fileWatcher = null;
  }
  pollInterval = setInterval(readNewLogs, 1000);
  pollInterval.unref();
}

export function stopOmniRouteServerLogMonitor(): void {
  fileWatcher?.close();
  fileWatcher = null;
  if (pollInterval) clearInterval(pollInterval);
  pollInterval = null;
  listeners.clear();
}

function loadRecentLogs(): void {
  try {
    const fileSize = statSync(LOG_FILE_PATH).size;
    const start = Math.max(0, fileSize - MAX_READ_BYTES);
    const file = openSync(LOG_FILE_PATH, 'r');
    try {
      const buffer = Buffer.alloc(fileSize - start);
      const bytesRead = readSync(file, buffer, 0, buffer.length, start);
      let contents = buffer.subarray(0, bytesRead).toString('utf8');
      if (start > 0) contents = contents.slice(contents.indexOf('\n') + 1);
      recentLogs = contents.split(/\r?\n/).map(parseOmniRouteServerLog).filter((entry): entry is OmniRouteServerLog => entry !== null).slice(-MAX_RECENT_LOGS);
    } finally {
      closeSync(file);
    }
    logOffset = fileSize;
    pendingLine = '';
  } catch {
    recentLogs = [];
    logOffset = 0;
  }
}

function readNewLogs(): void {
  if (isReading) return;
  isReading = true;
  try {
    const fileSize = statSync(LOG_FILE_PATH).size;
    if (fileSize < logOffset) {
      logOffset = 0;
      pendingLine = '';
      recentLogs = [];
    }
    if (fileSize === logOffset) return;
    if ((logOffset === 0 && recentLogs.length === 0) || fileSize - logOffset > MAX_READ_BYTES) {
      loadRecentLogs();
      for (const entry of recentLogs) {
        for (const listener of listeners) listener(entry);
      }
      return;
    }

    const file = openSync(LOG_FILE_PATH, 'r');
    try {
      const buffer = Buffer.alloc(fileSize - logOffset);
      const bytesRead = readSync(file, buffer, 0, buffer.length, logOffset);
      logOffset += bytesRead;
      const lines = `${pendingLine}${buffer.subarray(0, bytesRead).toString('utf8')}`.split(/\r?\n/);
      pendingLine = (lines.pop() ?? '').slice(-MAX_READ_BYTES);
      const entries = lines.map(parseOmniRouteServerLog).filter((entry): entry is OmniRouteServerLog => entry !== null).slice(-MAX_RECENT_LOGS);
      recentLogs = [...recentLogs, ...entries].slice(-MAX_RECENT_LOGS);
      for (const entry of entries) {
        for (const listener of listeners) listener(entry);
      }
    } finally {
      closeSync(file);
    }
  } catch {
    // OmniRoute may rotate its log file while the app is reading it.
  } finally {
    isReading = false;
  }
}
