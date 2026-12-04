import type { BrowserWindow } from 'electron';

export function registerMouseNavigation(window: BrowserWindow): void {
  window.on('app-command', (event, command) => {
    if (command !== 'browser-backward' && command !== 'browser-forward') return;
    event.preventDefault();
    if (window.webContents.isDestroyed()) return;
    const history = window.webContents.navigationHistory;
    // Windows mouse side buttons arrive as app commands, not DOM clicks.
    if (command === 'browser-backward' && history.canGoBack()) history.goBack();
    if (command === 'browser-forward' && history.canGoForward()) history.goForward();
  });
}
