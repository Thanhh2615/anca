import type {
  CockpitDisplayAccount,
  CockpitDisplayCockpit,
  CockpitDisplayCommand,
  CockpitDisplayLimit,
  CockpitDisplayLimitKind,
  CockpitDisplayLimitUnit,
  CockpitDisplayPoolAccount,
  CockpitDisplayPoolAccountWindow,
  CockpitDisplayProvider,
  CockpitDisplayQuota,
  CockpitDisplayRecentCall,
  CockpitDisplaySnapshot,
  CockpitDisplayStatus,
} from '../shared/cockpit-display';
import { constants as fsConstants, watch, type FSWatcher } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import koffi from 'koffi';
import { z } from 'zod';
import { getOmniRouteOutputSpeed } from '../shared/omniroute-output-speed';
import type { CockpitCodexAccount, CockpitQuotaWindow } from '../shared/cockpit';
import type { TrayPanelSnapshot, TrayQuotaAccount, TrayQuotaLimit, TrayRecentCall } from '../shared/tray-panel';

const MAX_ACCOUNTS = 50;
const MAX_POOL_ACCOUNTS = 30;
const MAX_LIMITS = 4;
const MAX_RECENT_CALLS = 50;
const MAX_NAME_LENGTH = 256;
const MAX_ID_LENGTH = 128;
const MAX_PLAN_LENGTH = 64;
const MAX_ROUTING_STRATEGY_LENGTH = 64;
export const MAX_DISPLAY_BYTES = 128 * 1024;
const MAX_POOL_QUOTA_AGE_MS = 900_000;
const COMMAND_FILENAME = 'cockpit-command.json';
const MAX_COMMAND_BYTES = 1024;
const COMMAND_MAX_AGE_MS = 30_000;
const REFRESH_COOLDOWN_MS = 10_000;
const ACCOUNT_CHECK_COOLDOWN_MS = 3_000;
const MAX_COOLDOWN_KEYS = 256;
const COMMAND_REPLAY_BUFFER_SIZE = 32;
const FILE_ATTRIBUTE_REPARSE_POINT = 0x0400;
const INVALID_FILE_ATTRIBUTES = 0xffffffff;

const LIMIT_KINDS: Record<string, CockpitDisplayLimitKind> = {
  '5 giờ': 'fiveHour',
  'Tuần': 'weekly',
  'Tháng': 'monthly',
  'Credit': 'credits',
};
const PROVIDERS = new Set<CockpitDisplayProvider>(['codex', 'opencode', 'commandcode', 'claude']);
const STATUSES = new Set<CockpitDisplayStatus>(['OK', 'EXHAUSTED', 'ERROR', 'UNKNOWN']);
const UNITS = new Set<CockpitDisplayLimitUnit>(['usd', 'percent', 'credits']);

const commandSchema = z.object({
  version: z.literal(1),
  requestId: z.string().min(8).max(128).refine((value) => value.trim().length >= 8),
  action: z.enum([
    'refresh-all',
    'refresh-cockpit',
    'check-account',
    'open-app',
    'open-quota',
    'open-cockpit',
    'open-cockpit-tools',
    'open-omniroute',
  ]),
  requestedAt: z.number().finite(),
  accountId: z.number().int().positive().optional(),
}).strict().refine(
  (data) => data.action !== 'check-account' || data.accountId !== undefined,
  { message: 'check-account requires a positive integer accountId' },
);

let cachedWin32GetAttributes: ((filePath: string) => number) | null | undefined;

function getWin32FileAttributesReader(): ((filePath: string) => number) | null {
  if (cachedWin32GetAttributes !== undefined) return cachedWin32GetAttributes;
  if (process.platform !== 'win32') {
    cachedWin32GetAttributes = null;
    return null;
  }
  try {
    const kernel32 = koffi.load('kernel32.dll');
    const reader = kernel32.func('uint32_t __stdcall GetFileAttributesW(str16 lpFileName)');
    cachedWin32GetAttributes = (filePath: string): number => Number(reader(filePath));
  } catch {
    cachedWin32GetAttributes = null;
  }
  return cachedWin32GetAttributes;
}

function hasWindowsReparsePoint(targetPath: string): boolean {
  const reader = getWin32FileAttributesReader();
  if (!reader) return false;
  const attrs = reader(targetPath);
  if (attrs === INVALID_FILE_ATTRIBUTES) return false;
  return (attrs & FILE_ATTRIBUTE_REPARSE_POINT) !== 0;
}

function isErrnoCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonNegativeNumber(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed === null ? null : Math.max(0, parsed);
}

function boundedString(value: unknown, maxLength: number): string | null {
  return typeof value === 'string' ? value.slice(0, maxLength) : null;
}

function optionalBoundedString(value: unknown, maxLength: number): string | null {
  const parsed = boundedString(value, maxLength);
  return parsed ? parsed : null;
}

function toLimit(limit: TrayQuotaLimit): CockpitDisplayLimit | null {
  const kind = LIMIT_KINDS[limit.label];
  const remaining = nonNegativeNumber(limit.remaining);
  const cap = nonNegativeNumber(limit.cap);
  const remainingPercent = nonNegativeNumber(limit.remainingPercent);
  const resetAt = limit.resetAt === null ? null : finiteNumber(limit.resetAt);
  if (!kind || remaining === null || cap === null || remainingPercent === null || !UNITS.has(limit.unit)) return null;
  if (limit.resetAt !== null && resetAt === null) return null;
  return { kind, remaining, cap, remainingPercent, unit: limit.unit, resetAt };
}

function toAccount(account: TrayQuotaAccount): CockpitDisplayAccount | null {
  const id = finiteNumber(account.id);
  const name = boundedString(account.name, MAX_NAME_LENGTH);
  const checkedAt = account.checkedAt === null ? null : finiteNumber(account.checkedAt);
  if (id === null || name === null || !PROVIDERS.has(account.provider)) return null;
  if (account.checkedAt !== null && checkedAt === null) return null;
  const status = STATUSES.has(account.status) ? account.status : 'UNKNOWN';
  const limits = account.limits.map(toLimit).filter((limit): limit is CockpitDisplayLimit => limit !== null).slice(0, MAX_LIMITS);
  return { id, name, provider: account.provider, status, checkedAt, limits };
}

function toRecentCall(call: TrayRecentCall): CockpitDisplayRecentCall | null {
  const id = boundedString(call.id, MAX_ID_LENGTH);
  const model = boundedString(call.model, MAX_NAME_LENGTH);
  const route = boundedString(call.route, MAX_NAME_LENGTH);
  const timestamp = boundedString(call.timestamp, 64);
  const status = boundedString(call.status, 32);
  if (id === null || model === null || route === null || timestamp === null || status === null) return null;
  return {
    id,
    model,
    route,
    package: optionalBoundedString(call.package, MAX_NAME_LENGTH),
    account: optionalBoundedString(call.account, MAX_NAME_LENGTH),
    timestamp,
    status,
    tokens: finiteNumber(call.tokens),
    durationMs: finiteNumber(call.durationMs),
    speed: getOmniRouteOutputSpeed(call),
  };
}

function toPoolWindow(window: CockpitQuotaWindow | null | undefined): CockpitDisplayPoolAccountWindow | null {
  if (!window || typeof window !== 'object') return null;
  const remainingPercent = nonNegativeNumber(window.remainingPercent);
  if (remainingPercent === null) return null;
  const resetAt = window.resetAt == null ? null : finiteNumber(window.resetAt);
  if (window.resetAt !== null && window.resetAt !== undefined && resetAt === null) return null;
  return { remainingPercent, resetAt };
}

function toPoolAccount(account: CockpitCodexAccount): CockpitDisplayPoolAccount | null {
  if (!account || typeof account !== 'object') return null;
  const id = optionalBoundedString(account.id, MAX_ID_LENGTH);
  const email = optionalBoundedString(account.email, MAX_NAME_LENGTH);
  if (id === null || email === null) return null;
  const subscriptionEndsAt = account.subscriptionEndsAt == null ? null : finiteNumber(account.subscriptionEndsAt);
  const quotaUpdatedAt = account.quotaUpdatedAt == null ? null : finiteNumber(account.quotaUpdatedAt);
  return {
    id,
    email,
    plan: optionalBoundedString(account.plan, MAX_PLAN_LENGTH),
    subscriptionEndsAt,
    quotaUpdatedAt,
    fiveHour: toPoolWindow(account.primary),
    weekly: toPoolWindow(account.secondary),
    requiresReauth: account.requiresReauth === true,
    quotaError: account.quotaError === true,
    stale: account.stale === true,
    inPool: account.inPool === true,
    paused: account.paused === true,
    isOAuthRepresentative: account.isOAuthRepresentative === true,
  };
}

function toQuota(source: NonNullable<NonNullable<TrayPanelSnapshot['cockpit']>['pool']['quota']>, observedAt: number): CockpitDisplayQuota {
  const updatedAt = finiteNumber(source.updatedAt);
  return {
    accountCount: finiteNumber(source.accountCount) ?? 0,
    availableAccountCount: finiteNumber(source.availableAccountCount) ?? 0,
    abnormalAccountCount: nonNegativeNumber(source.abnormalAccountCount) ?? 0,
    cooldownAccountCount: nonNegativeNumber(source.cooldownAccountCount) ?? 0,
    missingAccountCount: nonNegativeNumber(source.missingAccountCount) ?? 0,
    fiveHourRemainingPercent: finiteNumber(source.fiveHourRemainingPercent),
    fiveHourCapacityPercent: finiteNumber(source.fiveHourCapacityPercent),
    weeklyRemainingPercent: finiteNumber(source.weeklyRemainingPercent),
    weeklyCapacityPercent: finiteNumber(source.weeklyCapacityPercent),
    updatedAt,
    stale: source.stale === true || updatedAt === null || updatedAt > observedAt || observedAt - updatedAt > MAX_POOL_QUOTA_AGE_MS,
  };
}

function toCockpit(cockpit: TrayPanelSnapshot['cockpit'], observedAt: number): CockpitDisplayCockpit | null {
  if (!cockpit || !cockpit.pool) return null;
  const connection = boundedString(cockpit.pool.connection, 32);
  const rawPoolAccounts = Array.isArray(cockpit.accounts) ? cockpit.accounts : [];
  return {
    enabled: cockpit.pool.enabled === true,
    connection: connection ?? 'UNAVAILABLE',
    routingStrategy: optionalBoundedString(cockpit.pool.routingStrategy, MAX_ROUTING_STRATEGY_LENGTH),
    memberCount: nonNegativeNumber(cockpit.pool.memberCount) ?? 0,
    pausedCount: nonNegativeNumber(cockpit.pool.pausedCount) ?? 0,
    quota: cockpit.pool.quota ? toQuota(cockpit.pool.quota, observedAt) : null,
    accounts: rawPoolAccounts
      .map(toPoolAccount)
      .filter((account): account is CockpitDisplayPoolAccount => account !== null)
      .slice(0, MAX_POOL_ACCOUNTS),
  };
}

export function createCockpitDisplaySnapshot(snapshot: TrayPanelSnapshot, updatedAt: number): CockpitDisplaySnapshot {
  const observedAt = finiteNumber(updatedAt) ?? Date.now();
  const rawAccounts = Array.isArray(snapshot?.accounts) ? snapshot.accounts : [];
  const rawRecentCalls = Array.isArray(snapshot?.recentCalls) ? snapshot.recentCalls : [];
  return {
    version: 1,
    updatedAt: observedAt,
    totalAccounts: nonNegativeNumber(snapshot?.totalAccounts) ?? 0,
    checking: snapshot?.checking === true,
    cockpitRefreshing: snapshot?.cockpitRefreshing === true,
    accounts: rawAccounts.map(toAccount).filter((account): account is CockpitDisplayAccount => account !== null).slice(0, MAX_ACCOUNTS),
    recentCalls: rawRecentCalls.map(toRecentCall).filter((call): call is CockpitDisplayRecentCall => call !== null).slice(0, MAX_RECENT_CALLS),
    cockpit: toCockpit(snapshot?.cockpit ?? null, observedAt),
  };
}

function maxFittingJson<T>(
  items: readonly T[],
  build: (slice: T[]) => CockpitDisplaySnapshot,
  maxBytes: number,
): string | null {
  let low = 0;
  let high = items.length;
  let bestJson: string | null = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = JSON.stringify(build(items.slice(0, mid)));
    if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
      bestJson = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return bestJson;
}

/** Serializes the display snapshot, trimming secondary lists before failing on the 128 KiB limit. */
export function serializeCockpitDisplaySnapshot(display: CockpitDisplaySnapshot, maxBytes = MAX_DISPLAY_BYTES): string {
  const initial = JSON.stringify(display);
  if (Buffer.byteLength(initial, 'utf8') <= maxBytes) return initial;

  let base: CockpitDisplaySnapshot = display;
  const cockpit = display.cockpit;
  const poolAccounts = cockpit?.accounts;
  if (cockpit && Array.isArray(poolAccounts) && poolAccounts.length > 0) {
    const fitted = maxFittingJson(
      poolAccounts,
      (slice) => ({ ...display, cockpit: { ...cockpit, accounts: slice } }),
      maxBytes,
    );
    if (fitted !== null) return fitted;
    base = { ...display, cockpit: { ...cockpit, accounts: [] } };
  }

  if (base.recentCalls.length > 0) {
    const fitted = maxFittingJson(
      base.recentCalls,
      (slice) => ({ ...base, recentCalls: slice }),
      maxBytes,
    );
    if (fitted !== null) return fitted;
  }

  throw new Error('Cockpit display exceeds 128 KiB.');
}

export type CockpitDisplayTabTarget = 'quota' | 'omniroute';
export type CockpitDisplayTabSource = 'existing' | 'cockpit';

export interface CockpitDisplayPublisherOptions {
  displayPath: string;
  readSnapshot: () => TrayPanelSnapshot | null | undefined;
  intervalMs?: number;
  now?: () => number;
  onError?: (error: unknown) => void;
  onRefreshAll?: () => void | Promise<unknown>;
  onRefreshCockpit?: () => void | Promise<unknown>;
  onCheckAccount?: (accountId: number) => void | Promise<unknown>;
  onOpenApp?: () => void | Promise<unknown>;
  onOpenCockpitTools?: () => void | Promise<unknown>;
  onNavigateTab?: (tab: CockpitDisplayTabTarget, subSource: CockpitDisplayTabSource) => void | Promise<unknown>;
}

export interface CockpitDisplayPublisher {
  dispose: () => Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissingSnapshotMethodError(error: unknown): boolean {
  return error instanceof TypeError && /\breadDisplaySnapshot\b.*\bis not a function\b/i.test(error.message);
}

async function renameWithRetry(sourcePath: string, targetPath: string, attempt = 0): Promise<void> {
  try {
    await fs.rename(sourcePath, targetPath);
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
    if ((code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return renameWithRetry(sourcePath, targetPath, attempt + 1);
    }
    throw error;
  }
}

async function openReadOnlyWithRetry(filePath: string, attempt = 0): Promise<fs.FileHandle | null> {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  try {
    return await fs.open(filePath, flags);
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) return null;
    if ((isErrnoCode(error, 'EBUSY') || isErrnoCode(error, 'EPERM') || isErrnoCode(error, 'EACCES')) && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return openReadOnlyWithRetry(filePath, attempt + 1);
    }
    throw error;
  }
}

async function assertSafeDirectory(dirPath: string): Promise<boolean> {
  try {
    const metadata = await fs.lstat(dirPath);
    if (metadata.isSymbolicLink() || hasWindowsReparsePoint(dirPath) || !metadata.isDirectory()) {
      throw new Error('Integration directory is unsafe (symlink or reparse point).');
    }
    return true;
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) return false;
    throw error;
  }
}

async function readAndRemoveCommandFile(dirPath: string, commandPath: string): Promise<string | null> {
  const dirExists = await assertSafeDirectory(dirPath);
  if (!dirExists) return null;

  let fileStat;
  try {
    fileStat = await fs.lstat(commandPath);
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) return null;
    throw error;
  }

  if (fileStat.isSymbolicLink() || hasWindowsReparsePoint(commandPath) || !fileStat.isFile()) {
    throw new Error('Cockpit command rejected: symlink or reparse point is not allowed.');
  }

  if (fileStat.size > MAX_COMMAND_BYTES) {
    await fs.rm(commandPath, { force: true });
    throw new Error('Cockpit command rejected: command file exceeds 1024 bytes.');
  }

  const handle = await openReadOnlyWithRetry(commandPath);
  if (!handle) return null;

  let raw = '';
  let oversized = false;
  let invalidType = false;
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) {
      invalidType = true;
    } else if (opened.size > MAX_COMMAND_BYTES) {
      oversized = true;
    } else {
      const buffer = Buffer.alloc(MAX_COMMAND_BYTES + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > MAX_COMMAND_BYTES) {
        oversized = true;
      } else {
        raw = buffer.subarray(0, bytesRead).toString('utf8');
      }
    }
  } finally {
    await handle.close();
  }

  await fs.rm(commandPath, { force: true });
  if (invalidType) throw new Error('Cockpit command rejected: command target is not a regular file.');
  if (oversized) throw new Error('Cockpit command rejected: command file exceeds 1024 bytes.');
  return raw;
}

function parseValidCommand(raw: string, currentTime: number): CockpitDisplayCommand | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = commandSchema.safeParse(parsed);
  if (!result.success) return null;
  if (Math.abs(currentTime - result.data.requestedAt) > COMMAND_MAX_AGE_MS) return null;
  return result.data;
}

function isTargetCommandEvent(filename: string | Buffer | null): boolean {
  if (filename === null) return true;
  const text = typeof filename === 'string' ? filename : filename.toString('utf8');
  return process.platform === 'win32'
    ? text.toLowerCase() === COMMAND_FILENAME
    : text === COMMAND_FILENAME;
}

export function startCockpitDisplayPublisher(options: CockpitDisplayPublisherOptions): CockpitDisplayPublisher {
  const intervalMs = options.intervalMs ?? 3000;
  const now = options.now ?? Date.now;
  const displayDir = path.dirname(options.displayPath);
  const commandPath = path.join(displayDir, COMMAND_FILENAME);

  const publishState: {
    disposed: boolean;
    inFlight: Promise<void> | null;
    queued: boolean;
    disposePromise: Promise<void> | null;
    lastErrorMessage: string | null;
  } = { disposed: false, inFlight: null, queued: false, disposePromise: null, lastErrorMessage: null };

  const commandState: {
    watcher: FSWatcher | null;
    watcherStarting: boolean;
    inFlight: Promise<void> | null;
    pendingCheck: boolean;
    recentRequestIds: string[];
    lastRunAtByKey: Map<string, number>;
    inFlightByKey: Map<string, Promise<void>>;
    lastErrorMessage: string | null;
  } = {
    watcher: null,
    watcherStarting: false,
    inFlight: null,
    pendingCheck: false,
    recentRequestIds: [],
    lastRunAtByKey: new Map(),
    inFlightByKey: new Map(),
    lastErrorMessage: null,
  };

  const reportError = (holder: { lastErrorMessage: string | null }, message: string): void => {
    if (publishState.disposed || message === holder.lastErrorMessage) return;
    holder.lastErrorMessage = message;
    try {
      options.onError?.(new Error(message));
    } catch {
      // A logging callback must not crash the app.
    }
  };

  const runNavigation = (label: string, task: (() => void | Promise<unknown>) | undefined): void => {
    Promise.resolve()
      .then(() => task?.())
      .catch((error) => {
        reportError(commandState, `Cockpit ${label} command failed: ${errorMessage(error)}`);
      });
  };

  const runThrottledRefresh = (
    key: string,
    cooldownMs: number,
    currentTime: number,
    label: string,
    task: (() => void | Promise<unknown>) | undefined,
  ): void => {
    if (commandState.inFlightByKey.has(key)) return;
    const lastRunAt = commandState.lastRunAtByKey.get(key);
    if (lastRunAt !== undefined && currentTime >= lastRunAt && currentTime - lastRunAt < cooldownMs) {
      return;
    }
    if (commandState.lastRunAtByKey.size >= MAX_COOLDOWN_KEYS) {
      const oldestKey = commandState.lastRunAtByKey.keys().next().value;
      if (oldestKey !== undefined) commandState.lastRunAtByKey.delete(oldestKey);
    }
    commandState.lastRunAtByKey.set(key, currentTime);

    let operationPromise: Promise<unknown>;
    try {
      operationPromise = Promise.resolve(task?.());
    } catch (error) {
      operationPromise = Promise.reject(error);
    }

    const tracked = operationPromise
      .then(() => undefined)
      .catch((error) => {
        reportError(commandState, `Cockpit ${label} command failed: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (commandState.inFlightByKey.get(key) === tracked) {
          commandState.inFlightByKey.delete(key);
        }
        if (!publishState.disposed) void publish();
      });
    commandState.inFlightByKey.set(key, tracked);
    void publish();
  };

  const executeCommand = (command: CockpitDisplayCommand, currentTime: number): void => {
    switch (command.action) {
      case 'open-app':
        runNavigation('open-app', options.onOpenApp);
        return;
      case 'open-cockpit-tools':
        runNavigation('open-cockpit-tools', options.onOpenCockpitTools);
        return;
      case 'open-quota':
        runNavigation('open-quota', () => options.onNavigateTab?.('quota', 'existing'));
        return;
      case 'open-cockpit':
        runNavigation('open-cockpit', () => options.onNavigateTab?.('quota', 'cockpit'));
        return;
      case 'open-omniroute':
        runNavigation('open-omniroute', () => options.onNavigateTab?.('omniroute', 'existing'));
        return;
      case 'refresh-all':
        runThrottledRefresh('refresh-all', REFRESH_COOLDOWN_MS, currentTime, 'refresh-all', options.onRefreshAll);
        return;
      case 'refresh-cockpit':
        runThrottledRefresh('refresh-cockpit', REFRESH_COOLDOWN_MS, currentTime, 'refresh-cockpit', options.onRefreshCockpit);
        return;
      case 'check-account': {
        const accountId = command.accountId;
        if (accountId === undefined) return;
        runThrottledRefresh(
          `check-account:${accountId}`,
          ACCOUNT_CHECK_COOLDOWN_MS,
          currentTime,
          'check-account',
          () => options.onCheckAccount?.(accountId),
        );
        return;
      }
    }
  };

  const consumeCommand = (): Promise<void> => {
    if (publishState.disposed) return Promise.resolve();
    if (commandState.inFlight) {
      commandState.pendingCheck = true;
      return commandState.inFlight;
    }
    const operation = Promise.resolve().then(async () => {
      try {
        const raw = await readAndRemoveCommandFile(displayDir, commandPath);
        if (raw === null || publishState.disposed) return;
        const currentTime = now();
        const command = parseValidCommand(raw, currentTime);
        if (!command) return;
        if (commandState.recentRequestIds.includes(command.requestId)) return;
        commandState.recentRequestIds.push(command.requestId);
        if (commandState.recentRequestIds.length > COMMAND_REPLAY_BUFFER_SIZE) {
          commandState.recentRequestIds.shift();
        }
        commandState.lastErrorMessage = null;
        executeCommand(command, currentTime);
      } catch (error) {
        reportError(commandState, errorMessage(error));
      }
    }).finally(() => {
      commandState.inFlight = null;
      if (commandState.pendingCheck && !publishState.disposed) {
        commandState.pendingCheck = false;
        void consumeCommand();
      }
    });
    commandState.inFlight = operation;
    return operation;
  };

  const ensureCommandWatcher = async (): Promise<void> => {
    if (publishState.disposed || commandState.watcher || commandState.watcherStarting) return;
    commandState.watcherStarting = true;
    try {
      const dirExists = await assertSafeDirectory(displayDir);
      if (!dirExists || publishState.disposed || commandState.watcher) return;
      const watcher = watch(displayDir, { persistent: false }, (_event, filename) => {
        if (!publishState.disposed && isTargetCommandEvent(filename)) {
          void consumeCommand();
        }
      });
      watcher.on('error', () => {
        if (commandState.watcher === watcher) {
          commandState.watcher = null;
        }
        watcher.close();
      });
      watcher.unref?.();
      commandState.watcher = watcher;
    } catch (error) {
      reportError(commandState, errorMessage(error));
    } finally {
      commandState.watcherStarting = false;
    }
  };

  const publish = (): Promise<void> => {
    if (publishState.disposed) return Promise.resolve();
    if (publishState.inFlight) {
      publishState.queued = true;
      return publishState.inFlight;
    }
    const tempPath = `${options.displayPath}.tmp`;
    const operation = Promise.resolve().then(async () => {
      try {
        await consumeCommand();
        const snapshot = options.readSnapshot();
        if (publishState.disposed || !snapshot || typeof snapshot !== 'object') {
          await ensureCommandWatcher();
          return;
        }
        const display = createCockpitDisplaySnapshot(snapshot, now());
        const content = serializeCockpitDisplaySnapshot(display);
        await assertSafeDirectory(displayDir);
        await fs.mkdir(displayDir, { recursive: true });
        if (publishState.disposed) return;
        await ensureCommandWatcher();
        if (publishState.disposed) return;
        await fs.writeFile(tempPath, content, { encoding: 'utf8', mode: 0o600 });
        if (publishState.disposed) {
          await fs.rm(tempPath, { force: true });
          return;
        }
        await renameWithRetry(tempPath, options.displayPath);
        publishState.lastErrorMessage = null;
      } catch (error) {
        await fs.rm(tempPath, { force: true }).catch(() => undefined);
        if (!publishState.disposed && !isMissingSnapshotMethodError(error)) {
          reportError(publishState, `Cockpit display publish failed: ${errorMessage(error)}`);
        }
      }
    }).finally(() => {
      publishState.inFlight = null;
      if (publishState.queued && !publishState.disposed) {
        publishState.queued = false;
        void publish();
      }
    });
    publishState.inFlight = operation;
    return operation;
  };

  void publish();
  const timer = setInterval(() => {
    if (!publishState.disposed) void publish();
  }, intervalMs);
  timer.unref?.();

  return {
    dispose: () => {
      if (publishState.disposePromise) return publishState.disposePromise;
      publishState.disposed = true;
      publishState.queued = false;
      commandState.pendingCheck = false;
      clearInterval(timer);
      if (commandState.watcher) {
        commandState.watcher.close();
        commandState.watcher = null;
      }
      publishState.disposePromise = Promise.allSettled([
        publishState.inFlight ?? Promise.resolve(),
        commandState.inFlight ?? Promise.resolve(),
      ]).then(() => undefined);
      return publishState.disposePromise;
    },
  };
}
