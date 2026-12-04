import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { BrowserWindow } from 'electron';
import type { GuardedHandle } from './types';

export function registerWindowHandlers(handle: GuardedHandle, mainWindow: BrowserWindow): void {
  // Window controls (frameless)
  handle(IPC_CHANNELS.WINDOW_MINIMIZE, async () => {
    mainWindow.minimize();
  });

  handle(IPC_CHANNELS.WINDOW_MAXIMIZE_TOGGLE, async () => {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized();
  });

  handle(IPC_CHANNELS.WINDOW_CLOSE, async () => {
    mainWindow.close();
  });

  handle(IPC_CHANNELS.WINDOW_IS_MAXIMIZED, async () => mainWindow.isMaximized());

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send(IPC_CHANNELS.WINDOW_MAXIMIZE_CHANGED, true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send(IPC_CHANNELS.WINDOW_MAXIMIZE_CHANGED, false);
  });
}
