import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { BrowserWindow } from 'electron';
import type { HybridControlMethod } from '../../shared/omo-hybrid-control';
import type { GuardedHandle } from './types';

export interface IntegrationCoreDeps {
  mainWindow: BrowserWindow;
  getCachedRecentCalls: () => unknown;
  getRecentOmniRouteServerLogs: () => unknown;
  ensureOmniRouteServer: () => unknown;
  getOmniRouteStartupSnapshot: () => unknown;
  subscribeOmniRouteStartup: (listener: (snapshot: unknown) => void) => () => void;
  getModelCatalog: () => unknown;
  getOmoHybridReadOnlySnapshot: (input: { projectId?: string; sessionId?: string }) => unknown;
  runHybridControl: (method: HybridControlMethod, input: unknown) => unknown;
}

export function registerIntegrationCoreHandlers(handle: GuardedHandle, deps: IntegrationCoreDeps): void {
  const {
    mainWindow,
    getCachedRecentCalls,
    getRecentOmniRouteServerLogs,
    ensureOmniRouteServer,
    getOmniRouteStartupSnapshot,
    subscribeOmniRouteStartup,
    getOmoHybridReadOnlySnapshot,
  } = deps;

  handle(IPC_CHANNELS.OMNIROUTE_GET_RECENT_CALLS, async () => {
    return getCachedRecentCalls();
  });
  handle(IPC_CHANNELS.OMNIROUTE_GET_SERVER_LOGS, async () => getRecentOmniRouteServerLogs());
  handle(IPC_CHANNELS.OMNIROUTE_START, () => ensureOmniRouteServer());
  handle(IPC_CHANNELS.OMNIROUTE_GET_STARTUP_STATUS, () => getOmniRouteStartupSnapshot());
  const unsubscribeStartupStatus = subscribeOmniRouteStartup((snapshot) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.OMNIROUTE_STARTUP_STATUS, snapshot);
  });
  mainWindow.once('closed', unsubscribeStartupStatus);
  handle(IPC_CHANNELS.OMNIROUTE_GET_MODEL_CATALOG, () => deps.getModelCatalog());
  handle(IPC_CHANNELS.OMO_HYBRID_GET_SNAPSHOT, (_event, input?: { projectId?: string; sessionId?: string }) =>
    getOmoHybridReadOnlySnapshot(input ?? {}));
  handle(IPC_CHANNELS.OMO_HYBRID_CONTROL_INSPECT, (_event, input: unknown) => deps.runHybridControl('controlInspect', input));
  handle(IPC_CHANNELS.OMO_HYBRID_PREVIEW, (_event, input: unknown) => deps.runHybridControl('preview', input));
  handle(IPC_CHANNELS.OMO_HYBRID_APPLY, (_event, input: unknown) => deps.runHybridControl('apply', input));
  handle(IPC_CHANNELS.OMO_HYBRID_CATALOG, (_event, input: unknown) => deps.runHybridControl('catalog', input));
  handle(IPC_CHANNELS.OMO_HYBRID_SAVE_SNAPSHOT, (_event, input: unknown) => deps.runHybridControl('saveSnapshot', input));
  handle(IPC_CHANNELS.OMO_HYBRID_SNAPSHOTS, (_event, input: unknown) => deps.runHybridControl('snapshots', input));
  handle(IPC_CHANNELS.OMO_HYBRID_RESTORE_PATCH, (_event, input: unknown) => deps.runHybridControl('restorePatch', input));
  handle(IPC_CHANNELS.OMO_HYBRID_START_PROBE, (_event, input: unknown) => deps.runHybridControl('startProbe', input));
  handle(IPC_CHANNELS.OMO_HYBRID_START_EVALUATION, (_event, input: unknown) => deps.runHybridControl('startEvaluation', input));
  handle(IPC_CHANNELS.OMO_HYBRID_INSPECT_OPERATION, (_event, input: unknown) => deps.runHybridControl('inspectOperation', input));
  handle(IPC_CHANNELS.OMO_HYBRID_CANCEL_OPERATION, (_event, input: unknown) => deps.runHybridControl('cancelOperation', input));
  handle(IPC_CHANNELS.OMO_HYBRID_OPERATIONS, (_event, input: unknown) => deps.runHybridControl('operations', input));
  handle(IPC_CHANNELS.OMO_HYBRID_FLOWS, (_event, input: unknown) => deps.runHybridControl('flows', input));
  handle(IPC_CHANNELS.OMO_HYBRID_HUMAN_DECISION, (_event, input: unknown) => deps.runHybridControl('humanDecision', input));
  handle(IPC_CHANNELS.OMO_HYBRID_RECONCILE_OPERATION, (_event, input: unknown) => deps.runHybridControl('reconcileOperation', input));
  handle(IPC_CHANNELS.OMO_HYBRID_STORAGE_INFO, (_event, input: unknown) => deps.runHybridControl('storageInfo', input));
  handle(IPC_CHANNELS.OMO_HYBRID_PRUNE_HISTORY, (_event, input: unknown) => deps.runHybridControl('pruneHistory', input));
  handle(IPC_CHANNELS.OMO_HYBRID_PIN_OPERATION, (_event, input: unknown) => deps.runHybridControl('pinOperation', input));
  handle(IPC_CHANNELS.OMO_HYBRID_PROJECT_CHECKS, (_event, input: unknown) => deps.runHybridControl('projectChecks', input));
  handle(IPC_CHANNELS.OMO_HYBRID_START_PROJECT_CHECKS, (_event, input: unknown) => deps.runHybridControl('startProjectChecks', input));
  handle(IPC_CHANNELS.OMO_HYBRID_INSPECT_PROJECT_CHECKS, (_event, input: unknown) => deps.runHybridControl('inspectProjectChecks', input));
  handle(IPC_CHANNELS.OMO_HYBRID_FLOW_TRACE, (_event, input: unknown) => deps.runHybridControl('flowTrace', input));
}
