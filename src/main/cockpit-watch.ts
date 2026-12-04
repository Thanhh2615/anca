import { watch } from 'fs';
import os from 'os';
import path from 'path';

export function watchCockpitChanges(onChanged: () => void, root = path.join(os.homedir(), '.cockpit_tools')): () => void {
  const state: { timer?: ReturnType<typeof setTimeout>; disposed: boolean } = { disposed: false };
  const notify = () => {
    if (state.disposed) return;
    clearTimeout(state.timer);
    state.timer = setTimeout(() => { if (!state.disposed) onChanged(); }, 2500);
    state.timer.unref();
  };
  try {
    const watcher = watch(root, { recursive: true, persistent: false }, (_event, filename) => {
      if (!filename) return;
      const name = filename.toString().replace(/\\/g, '/');
      if (/^(accounts\.json|codex_accounts\.json|codex_local_access\.json|config\.json|secure-account-storage\.key)$/.test(name) ||
        /^(accounts|codex_accounts)\/[A-Za-z0-9_-]+\.json$/.test(name)) notify();
    });
    watcher.on('error', () => { watcher.close(); notify(); });
    return () => {
      state.disposed = true;
      clearTimeout(state.timer);
      watcher.close();
    };
  } catch { return () => {}; }
}
