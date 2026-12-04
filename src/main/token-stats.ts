import { Worker } from 'node:worker_threads';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { TokenUsageStatsSummary } from '../shared/types';
export { computePeriodBoundaries } from './token-stats-calculation';

const periodSchema = z.object({ totalTokens: z.number(), inputTokens: z.number(), outputTokens: z.number(), callsCount: z.number(), periodLabel: z.string() });
const summarySchema = z.object({ today: periodSchema });
const state: { cached: { value: TokenUsageStatsSummary; time: number; stale: boolean } | null; pending: Promise<TokenUsageStatsSummary> | null } = { cached: null, pending: null };
const CACHE_TTL_MS = 10_000;
const MIN_REFRESH_MS = 3000;

export function invalidateTokenStatsCache(): void {
  if (state.cached) state.cached.stale = true;
}

function calculateInWorker(): Promise<TokenUsageStatsSummary> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'token-stats-worker.js'), { workerData: { home: homedir(), now: Date.now() } });
    const result: { value?: TokenUsageStatsSummary; failure?: Error } = {};
    const timeout = setTimeout(() => { result.failure = new Error('Token statistics calculation timed out.'); void worker.terminate(); }, 60_000);
    timeout.unref();
    worker.once('message', (message: unknown) => {
      const parsed = summarySchema.safeParse(message);
      if (parsed.success) result.value = parsed.data;
      else result.failure = new Error('Token statistics worker returned an invalid result.');
    });
    worker.once('error', failure => { result.failure = failure; });
    worker.once('exit', code => {
      clearTimeout(timeout);
      if (code === 0 && result.value && !result.failure) resolve(result.value);
      else reject(result.failure ?? new Error('Token statistics worker exited without a result.'));
    });
  });
}

export function getTokenUsageStats(): Promise<TokenUsageStatsSummary> {
  if (state.pending) return state.pending;
  const cached = state.cached;
  const age = cached ? Date.now() - cached.time : Infinity;
  // Coalesce log bursts: invalidation cannot bypass the minimum refresh interval.
  if (cached && age >= 0 && age < (cached.stale ? MIN_REFRESH_MS : CACHE_TTL_MS)) return Promise.resolve(cached.value);
  state.pending = calculateInWorker().then(value => {
    state.cached = { value, time: Date.now(), stale: false };
    return value;
  }).finally(() => { state.pending = null; });
  return state.pending;
}
