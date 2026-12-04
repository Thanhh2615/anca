import { BrowserWindow, ipcMain, IpcMainEvent, WebContentsView } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc-events';

export async function showStartupSplash(window: BrowserWindow, html: string): Promise<void> {
  const splashView = new WebContentsView({
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  const resizeSplash = () => {
    const { width, height } = window.getContentBounds();
    splashView.setBounds({ x: 0, y: 0, width, height });
  };
  const disposeSplash = () => {
    ipcMain.removeListener(IPC_CHANNELS.APP_RENDERER_READY, handleRendererReady);
    window.removeListener('resize', resizeSplash);
    window.removeListener('closed', disposeSplash);
    if (!window.isDestroyed()) window.contentView.removeChildView(splashView);
    if (!splashView.webContents.isDestroyed()) splashView.webContents.close();
  };
  const handleRendererReady = (event: IpcMainEvent) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
    disposeSplash();
  };
  window.contentView.addChildView(splashView);
  resizeSplash();
  window.on('resize', resizeSplash);
  window.once('closed', disposeSplash);
  ipcMain.on(IPC_CHANNELS.APP_RENDERER_READY, handleRendererReady);
  try {
    await splashView.webContents.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
  } catch (error) {
    disposeSplash();
    throw error;
  }
}
