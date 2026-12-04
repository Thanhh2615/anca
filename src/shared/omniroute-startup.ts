export type OmniRouteStartupPhase =
  | 'idle'
  | 'checking-service'
  | 'checking-update'
  | 'waiting-for-startup-entry'
  | 'launching'
  | 'waiting-ready'
  | 'ready'
  | 'failed';

/** Bounded, renderer-safe view of the current OmniRoute startup attempt. */
export interface OmniRouteStartupSnapshot {
  phase: OmniRouteStartupPhase;
  message: string;
  /** True only when this app run spawned the OmniRoute process. */
  launched: boolean;
  /** True when an already healthy OmniRoute was adopted instead of launched. */
  reused: boolean;
  finished: boolean;
  /** Monotonic timestamp used to drop stale/duplicate notifications. */
  updatedAt: number;
}
