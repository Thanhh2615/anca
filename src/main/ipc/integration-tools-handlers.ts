import * as os from 'os';
import * as path from 'path';
import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { AppDatabase } from '../database';
import type { GuardedHandle } from './types';
import type { AncaAiSource } from '../../shared/anca-ai';
import type { CockpitRefreshResult } from '../../shared/cockpit';

const defaultCockpitRoot = () => path.join(os.homedir(), '.cockpit_tools');

export interface IntegrationToolsDeps {
  piWorkers: {
    getPiWorkerDashboard: (input?: { limit?: number }) => unknown;
    savePiWorkerConfig: (input: unknown) => unknown;
    getPiWorkerRun: (id: string) => unknown;
  };
  ancaAi: {
    inspect: (source?: AncaAiSource) => unknown;
    saveConfig: (input: unknown) => unknown;
    probe: (input: unknown) => unknown;
    listCases: () => unknown;
    createCase: (input: unknown) => unknown;
    getCase: (id: string) => unknown;
    runCase: (input: unknown) => unknown;
    compareCase: (id: string) => unknown;
  };
  synchronizeAccounts: () => unknown;
  synchronizeCockpit: (options?: { forceLog?: boolean }) => Promise<{
    result: { success: boolean };
    warnings: unknown[];
    codexReadable: boolean;
    antigravityCount?: number;
    codexCount?: number;
    totalAntigravityFound?: number;
    totalCodexFound?: number;
  }>;
  cockpitRefreshState: { pending: Promise<CockpitRefreshResult> | null };
  openCockpitTools: () => unknown;
  readCockpitControlSnapshot: (input: { offset: number; limit: number; search: string }) => unknown;
  requestCockpitRefresh: () => Promise<CockpitRefreshResult>;
}

export function registerIntegrationToolsHandlers(handle: GuardedHandle, db: AppDatabase, deps: IntegrationToolsDeps): void {
  const {
    piWorkers,
    ancaAi,
    synchronizeAccounts,
    synchronizeCockpit,
    cockpitRefreshState,
    openCockpitTools,
    readCockpitControlSnapshot,
    requestCockpitRefresh,
  } = deps;

  handle(IPC_CHANNELS.APP_SYNC_OMNIROUTE, async (_, dbPath?: string) => {
    const result = await db.syncFromOmniRoute(dbPath);
    if (result.success && !dbPath) await db.syncCodexQuotaAccounts();
    return result;
  });
  handle(IPC_CHANNELS.APP_SYNC_ACCOUNT_SOURCES, synchronizeAccounts);
  handle(IPC_CHANNELS.COCKPIT_SYNC_EXPIRY, async () => {
    try {
      const snapshot = await synchronizeCockpit({ forceLog: true });
      return { ...snapshot.result, warnings: snapshot.warnings,
        ...(!snapshot.codexReadable ? { success: false, error: 'Không đọc được danh sách Codex của Cockpit. Hạn cũ được giữ nguyên.' } : {}) };
    } catch {
      return { success: false, error: 'Không đọc được hạn dùng từ Cockpit.', warnings: [], antigravityCount: 0, codexCount: 0, totalAntigravityFound: 0, totalCodexFound: 0 };
    }
  });
  handle(IPC_CHANNELS.APP_OPEN_COCKPIT, openCockpitTools);
  handle(IPC_CHANNELS.COCKPIT_GET_CONTROL_SNAPSHOT, (_event, input: { offset: number; limit: number; search: string }) =>
    readCockpitControlSnapshot(input));
  handle(IPC_CHANNELS.PI_WORKERS_GET_DASHBOARD, (_event, input?: { limit?: number }) => piWorkers.getPiWorkerDashboard(input));
  handle(IPC_CHANNELS.ANCA_AI_INSPECT, (_event, source?: AncaAiSource) => ancaAi.inspect(source));
  handle(IPC_CHANNELS.ANCA_AI_SAVE_CONFIG, (_event, input: unknown) => ancaAi.saveConfig(input));
  handle(IPC_CHANNELS.ANCA_AI_PROBE, (_event, input) => ancaAi.probe(input));
  handle(IPC_CHANNELS.MODEL_TRIALS_LIST, () => ancaAi.listCases());
  handle(IPC_CHANNELS.MODEL_TRIALS_CREATE, (_event, input: unknown) => ancaAi.createCase(input));
  handle(IPC_CHANNELS.MODEL_TRIALS_GET, (_event, id: string) => ancaAi.getCase(id));
  handle(IPC_CHANNELS.MODEL_TRIALS_RUN, (_event, input: unknown) => ancaAi.runCase(input));
  handle(IPC_CHANNELS.MODEL_TRIALS_COMPARE, (_event, id: string) => ancaAi.compareCase(id));
  handle(IPC_CHANNELS.PI_WORKERS_SAVE_CONFIG, (_event, input: unknown) => piWorkers.savePiWorkerConfig(input));
  handle(IPC_CHANNELS.PI_WORKERS_GET_RUN, (_event, id: string) => piWorkers.getPiWorkerRun(id));
  handle(IPC_CHANNELS.COCKPIT_REQUEST_REFRESH, () => {
    if (cockpitRefreshState.pending) return cockpitRefreshState.pending;
    cockpitRefreshState.pending = requestCockpitRefresh().finally(() => { cockpitRefreshState.pending = null; });
    return cockpitRefreshState.pending;
  });

  handle(IPC_CHANNELS.APP_CHECK_ALL_OMNIROUTE, async (_, target?: 'all' | 'antigravity' | 'chatgpt') => {
    return db.checkAllViaOmni(target, undefined, false, defaultCockpitRoot());
  });
}
