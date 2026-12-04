import type { OmniRouteStartupSnapshot } from '../shared/omniroute-startup';

type StartupUpdate = Omit<OmniRouteStartupSnapshot, 'updatedAt'>;

let current: OmniRouteStartupSnapshot = {
  phase: 'idle',
  message: '',
  launched: false,
  reused: false,
  finished: false,
  updatedAt: 0,
};
const listeners = new Set<(snapshot: OmniRouteStartupSnapshot) => void>();

/** Records one startup transition; the cache lets a late renderer replay the outcome. */
export function publishOmniRouteStartup(update: StartupUpdate): OmniRouteStartupSnapshot {
  current = {
    ...update,
    message: update.message.slice(0, 300),
    updatedAt: Math.max(Date.now(), current.updatedAt + 1),
  };
  for (const listener of listeners) {
    try {
      listener(current);
    } catch {
      /* a broken listener must not stop the startup sequence */
    }
  }
  return current;
}

export function getOmniRouteStartupSnapshot(): OmniRouteStartupSnapshot {
  return { ...current };
}

export function subscribeOmniRouteStartup(listener: (snapshot: OmniRouteStartupSnapshot) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetOmniRouteStartupStatus(): void {
  current = { phase: 'idle', message: '', launched: false, reused: false, finished: false, updatedAt: 0 };
  listeners.clear();
}
