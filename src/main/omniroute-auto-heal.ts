import { OmniRouteClient, type OmniConnectionCooldown, type OmniModelLockout } from './omniroute-client';

const TERMINAL_STATUSES = new Set(['banned', 'expired', 'credits_exhausted']);
const PERMANENT_LOCK_REASONS = new Set(['not_found', 'not_found_local', 'banned', 'expired', 'credits_exhausted', 'free_quota_exhausted']);
const DEFAULT_MAX_COOLDOWN_MS = 15_000;
const DEFAULT_MIN_GRACE_MS = 10_000;
const DEFAULT_HEAL_INTERVAL_MS = 12_000;

export interface OmniRouteHealClient {
  getCooldowns: () => Promise<OmniConnectionCooldown[]>;
  clearCooldowns: (connectionIds: string[]) => Promise<void>;
  clearModelCooldown: (provider: string, model: string) => Promise<void>;
  ensureFastRecoverySettings?: () => Promise<void>;
}

export interface HealCooldownOptions {
  nowMs?: number;
  maxCooldownMs?: number;
  minGraceMs?: number;
  onLog?: (message: string) => void;
}

export interface HealCooldownResult {
  clearedConnectionIds: string[];
  clearedModels: Array<{ provider: string; model: string }>;
}

export interface AutoHealerOptions extends HealCooldownOptions {
  intervalMs?: number;
}

export interface OmniRouteAutoHealer {
  runNow: () => Promise<HealCooldownResult>;
  notifyActivity: () => void;
  stop: () => void;
}

function isTerminalConnection(conn: OmniConnectionCooldown): boolean {
  if (conn.status === 'terminal') return true;
  const testStatus = (conn.testStatus ?? '').trim().toLowerCase();
  const errorType = (conn.lastErrorType ?? '').trim().toLowerCase();
  return TERMINAL_STATUSES.has(testStatus) || TERMINAL_STATUSES.has(errorType);
}

function isPermanentLockout(lockout: OmniModelLockout): boolean {
  const reason = lockout.reason.trim().toLowerCase();
  return PERMANENT_LOCK_REASONS.has(reason);
}

function hasElapsedGraceWindow(lastErrorAt: string | null, nowMs: number, minGraceMs: number): boolean {
  if (!lastErrorAt) return true;
  const errorTimeMs = Date.parse(lastErrorAt);
  if (!Number.isFinite(errorTimeMs)) return true;
  return nowMs - errorTimeMs >= minGraceMs;
}

function selectHealableLockouts(
  conn: OmniConnectionCooldown,
  maxCooldownMs: number,
  graceElapsed: boolean,
): OmniModelLockout[] {
  return conn.lockouts.filter((lockout) => {
    if (isPermanentLockout(lockout)) return false;
    return lockout.remainingMs > maxCooldownMs || graceElapsed;
  });
}

function shouldHealConnection(
  conn: OmniConnectionCooldown,
  healableLockouts: OmniModelLockout[],
  maxCooldownMs: number,
  graceElapsed: boolean,
): boolean {
  if (healableLockouts.length > 0) return true;
  if (conn.cooldownRemainingMs > maxCooldownMs) return true;
  const hasTransientError = Boolean(
    conn.cooldownRemainingMs > 0
      || conn.rateLimitedUntil
      || conn.errorCode === '429'
      || conn.errorCode === '502'
      || conn.errorCode === '503'
      || conn.errorCode === '504',
  );
  return hasTransientError && graceElapsed;
}

export async function healOmniRouteCooldowns(
  client: OmniRouteHealClient,
  options: HealCooldownOptions = {},
): Promise<HealCooldownResult> {
  const nowMs = options.nowMs ?? Date.now();
  const maxCooldownMs = options.maxCooldownMs ?? DEFAULT_MAX_COOLDOWN_MS;
  const minGraceMs = options.minGraceMs ?? DEFAULT_MIN_GRACE_MS;
  const connections = await client.getCooldowns();
  const clearedConnectionIds: string[] = [];
  const clearedModels: Array<{ provider: string; model: string }> = [];

  for (const conn of connections) {
    if (conn.isActive === false || isTerminalConnection(conn)) continue;
    const graceElapsed = hasElapsedGraceWindow(conn.lastErrorAt, nowMs, minGraceMs);
    const healableLockouts = selectHealableLockouts(conn, maxCooldownMs, graceElapsed);
    if (!shouldHealConnection(conn, healableLockouts, maxCooldownMs, graceElapsed)) continue;
    clearedConnectionIds.push(conn.id);
    for (const lockout of healableLockouts) {
      clearedModels.push({ provider: conn.provider, model: lockout.model });
    }
  }

  if (clearedConnectionIds.length > 0) {
    await client.clearCooldowns(clearedConnectionIds);
    for (const item of clearedModels) {
      await client.clearModelCooldown(item.provider, item.model).catch(() => {});
    }
    options.onLog?.(
      `[OmniRouteAutoHeal] Released cooldowns [Connections = ${clearedConnectionIds.length} | Models = ${clearedModels.length}]`,
    );
  }
  return { clearedConnectionIds, clearedModels };
}

export function createOmniRouteAutoHealer(
  client: OmniRouteHealClient = new OmniRouteClient(),
  options: AutoHealerOptions = {},
): OmniRouteAutoHealer {
  const state: {
    settingsApplied: boolean;
    inFlight: Promise<HealCooldownResult> | null;
    debounceTimer: NodeJS.Timeout | null;
    intervalTimer: NodeJS.Timeout | null;
  } = {
    settingsApplied: false,
    inFlight: null,
    debounceTimer: null,
    intervalTimer: null,
  };

  const executeCycle = async (): Promise<HealCooldownResult> => {
    if (!state.settingsApplied && client.ensureFastRecoverySettings) {
      await client.ensureFastRecoverySettings().then(() => { state.settingsApplied = true; }).catch(() => {});
    }
    try {
      return await healOmniRouteCooldowns(client, options);
    } catch {
      state.settingsApplied = false;
      return { clearedConnectionIds: [], clearedModels: [] };
    }
  };

  const runNow = (): Promise<HealCooldownResult> => {
    if (state.inFlight) return state.inFlight;
    state.inFlight = executeCycle().finally(() => { state.inFlight = null; });
    return state.inFlight;
  };

  const notifyActivity = (): void => {
    if (state.debounceTimer) return;
    state.debounceTimer = setTimeout(() => {
      state.debounceTimer = null;
      void runNow();
    }, 1500);
  };

  const stop = (): void => {
    if (state.debounceTimer) { clearTimeout(state.debounceTimer); state.debounceTimer = null; }
    if (state.intervalTimer) { clearInterval(state.intervalTimer); state.intervalTimer = null; }
  };

  state.intervalTimer = setInterval(() => { void runNow(); }, options.intervalMs ?? DEFAULT_HEAL_INTERVAL_MS);
  state.intervalTimer.unref?.();
  return { runNow, notifyActivity, stop };
}
