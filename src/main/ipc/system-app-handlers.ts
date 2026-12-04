import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { App, BrowserWindow } from 'electron';
import type { NotificationService } from '../notification';
import type { GuardedHandle, PollingController } from './types';

export interface SystemAppDeps {
  app: App;
  mainWindow: BrowserWindow;
  notificationService: NotificationService;
  pollingController?: PollingController;
}

export function registerSystemAppHandlers(handle: GuardedHandle, deps: SystemAppDeps): void {
  const { app, mainWindow, notificationService, pollingController } = deps;

  // System
  handle(IPC_CHANNELS.APP_MINIMIZE_TO_TRAY, async () => {
    mainWindow.hide();
  });

  handle(IPC_CHANNELS.APP_GET_VERSION, async () => {
    return app.getVersion();
  });

  handle(IPC_CHANNELS.APP_CHECK_NOTIFICATIONS, async () => {
    notificationService.checkExpiringTrials();
  });

  // Realtime Quota Polling
  handle(IPC_CHANNELS.APP_SET_POLLING, async (_, enabled: boolean) => {
    if (pollingController) {
      return pollingController.setEnabled(enabled);
    }
    return enabled;
  });

  handle(IPC_CHANNELS.APP_GET_POLLING_STATE, async () => {
    if (pollingController) {
      return pollingController.isEnabled();
    }
    return true;
  });
}
