import { useSyncExternalStore } from 'react';
import type { PhoneConnectionStatus } from '../../shared/card-vault-phone';

const connectionStore: {
  snapshot: PhoneConnectionStatus | null;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | undefined;
  pending: boolean;
} = {
  snapshot: null,
  listeners: new Set<() => void>(),
  timer: undefined,
  pending: false,
};

async function refreshPhoneConnection(): Promise<void> {
  if (connectionStore.pending || !window.electronAPI?.getPhoneConnectionStatus) return;
  connectionStore.pending = true;
  try {
    connectionStore.snapshot = await window.electronAPI.getPhoneConnectionStatus();
  } catch {
    if (connectionStore.snapshot?.deviceId) connectionStore.snapshot = { ...connectionStore.snapshot, state: 'OFFLINE' };
  } finally {
    connectionStore.pending = false;
    connectionStore.listeners.forEach((notify) => notify());
  }
}

function subscribePhoneConnection(notify: () => void): () => void {
  connectionStore.listeners.add(notify);
  if (!connectionStore.timer) {
    void refreshPhoneConnection();
    connectionStore.timer = setInterval(() => { void refreshPhoneConnection(); }, 3_000);
  }
  return () => {
    connectionStore.listeners.delete(notify);
    if (connectionStore.listeners.size) return;
    clearInterval(connectionStore.timer);
    connectionStore.timer = undefined;
  };
}

export function usePhoneConnection(): PhoneConnectionStatus | null {
  return useSyncExternalStore(subscribePhoneConnection, () => connectionStore.snapshot);
}
