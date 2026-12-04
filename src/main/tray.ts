import { app, BrowserWindow, Menu, Tray, nativeImage, nativeTheme, screen, ipcMain } from 'electron';
import * as path from 'path';
import type { NotificationService } from './notification';
import type { TrayPanelService } from './tray-panel';
import { TRAY_MENU_CHANNELS } from '../shared/tray-panel';
import type { TrayMenuAction, TrayMenuResult } from '../shared/tray-panel';
import { IPC_CHANNELS } from '../shared/ipc-events';
import { isTrustedRendererUrl } from './trusted-renderer';
import { z } from 'zod';

const menuActions = z.enum(['open-app', 'open-panel', 'open-quota', 'open-cockpit', 'open-omniroute', 'check-quota', 'scan', 'quit']);
const MENU_WIDTH = 312;
const MENU_HEIGHT = 360;

type TrayPanelHandle = Pick<TrayPanelService, 'open' | 'dispose'> &
  Partial<Pick<TrayPanelService, 'checkQuotas' | 'isDisposed'>>;

export interface TrayManagerOptions {
  ensureMainWindow?: () => Promise<BrowserWindow | null> | BrowserWindow | null;
}

export class TrayManager {
  private tray: Tray | null = null;
  private mainWindow: BrowserWindow;
  private notificationService: NotificationService;
  private isQuitting = false;
  private menuWindow: BrowserWindow | null = null;
  private ipcRegistered = false;
  private menuHeight = MENU_HEIGHT;
  private menuAnchor: Electron.Rectangle | null = null;
  private attachedCloseWindow: BrowserWindow | null = null;

  constructor(
    mainWindow: BrowserWindow,
    notificationService: NotificationService,
    private panel?: TrayPanelHandle,
    private readonly options: TrayManagerOptions = {},
  ) {
    this.mainWindow = mainWindow;
    this.notificationService = notificationService;
  }

  public setMainWindow(window: BrowserWindow, panel?: TrayPanelHandle): void {
    this.mainWindow = window;
    if (panel !== undefined) this.panel = panel;
    this.setupWindowEvents();
  }

  public init(): void {
    if (typeof nativeTheme !== 'undefined') {
      nativeTheme.themeSource = 'dark';
    }

    // Tạo tray icon đơn giản sắc nét kích thước 16x16
    const icon = this.createTrayIcon();
    this.tray = new Tray(icon);
    this.tray.setToolTip('Anca');

    this.tray.on('double-click', () => {
      void this.openMainWindow();
    });

    this.tray.on('click', () => {
      void this.openMainWindow();
    });

    if (this.isRealElectron()) {
      this.tray.on('right-click', (_event, bounds) => {
        this.openCustomMenu(bounds);
      });
      this.registerIpcHandlers();
    }

    this.updateContextMenu();
    this.setupWindowEvents();
  }

  private isRealElectron(): boolean {
    return (
      typeof BrowserWindow !== 'undefined' &&
      typeof BrowserWindow.prototype !== 'undefined' &&
      typeof BrowserWindow.prototype.loadURL === 'function'
    );
  }

  private createTrayIcon(): Electron.NativeImage {
    const isWin = process.platform === 'win32';
    const trayIcoPath = path.join(__dirname, '../../assets/anca-tray.ico');
    const trayPngPath = path.join(__dirname, '../../assets/anca-tray.png');
    const fallbackPath = path.join(__dirname, '../../assets/anca.png');

    if (isWin) {
      const icoImg = nativeImage.createFromPath(trayIcoPath);
      if (!icoImg.isEmpty()) return icoImg;
    }

    const pngImg = nativeImage.createFromPath(trayPngPath);
    if (!pngImg.isEmpty()) {
      return isWin ? pngImg : pngImg.resize({ width: 16, height: 16 });
    }

    const fallbackImg = nativeImage.createFromPath(fallbackPath);
    return fallbackImg.isEmpty() ? fallbackImg : fallbackImg.resize({ width: 16, height: 16 });
  }

  private getAutostart(): boolean {
    if (this.isLoginLaunchEnabled(this.getLoginLaunchOptions())) return true;
    return !app.isPackaged && this.isLoginLaunchEnabled({
      path: 'wscript.exe', args: [path.join(app.getAppPath(), 'scripts', 'startup.vbs')],
    });
  }

  private isLoginLaunchEnabled(options: { path: string; args: string[] }): boolean {
    const settings = app.getLoginItemSettings(options);
    if (!settings.openAtLogin) return false;
    const matches = settings.launchItems?.filter(item =>
      (path.isAbsolute(options.path) ? path.normalize(item.path).toLowerCase() === path.normalize(options.path).toLowerCase()
        : path.basename(item.path).toLowerCase() === options.path.toLowerCase()) && item.args.length === options.args.length &&
      item.args.every((argument, index) => argument.replace(/^"|"$/g, '').toLowerCase() === options.args[index].replace(/^"|"$/g, '').toLowerCase()));
    return matches ? matches.some(item => item.enabled) : settings.executableWillLaunchAtLogin !== false;
  }

  private getLoginLaunchOptions(): { path: string; args: string[] } {
    return { path: process.execPath, args: app.isPackaged ? [] : [`"${app.getAppPath()}"`] };
  }

  private setAutostart(enabled: boolean): boolean {
    // Remove only the legacy startup entry owned by this Anca checkout.
    const legacyLaunch = { path: 'wscript.exe', args: [path.join(app.getAppPath(), 'scripts', 'startup.vbs')] };
    if (!app.isPackaged && app.getLoginItemSettings(legacyLaunch).openAtLogin) {
      app.setLoginItemSettings({ ...legacyLaunch, openAtLogin: false });
    }
    app.setLoginItemSettings({ ...this.getLoginLaunchOptions(), openAtLogin: enabled, enabled });
    const saved = this.getAutostart();
    this.updateContextMenu();
    if (saved !== enabled) throw new Error('Windows chưa áp dụng cài đặt khởi động. Kiểm tra Startup Apps trong Windows Settings.');
    return saved;
  }

  private assertMenuSender(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): void {
    if (!this.menuWindow || event.sender !== this.menuWindow.webContents ||
      !event.senderFrame || event.senderFrame !== this.menuWindow.webContents.mainFrame ||
      !isTrustedRendererUrl(event.senderFrame.url)) throw new Error('IPC request rejected: untrusted tray menu.');
  }

  private registerIpcHandlers(): void {
    if (this.ipcRegistered || typeof ipcMain === 'undefined' || !ipcMain.handle) return;
    this.ipcRegistered = true;

    ipcMain.handle(TRAY_MENU_CHANNELS.GET_AUTOSTART, (event, ...args: unknown[]) => {
      this.assertMenuSender(event);
      z.tuple([]).parse(args);
      return this.getAutostart();
    });

    ipcMain.handle(TRAY_MENU_CHANNELS.SET_AUTOSTART, (event, ...args: unknown[]) => {
      this.assertMenuSender(event);
      const [enabled] = z.tuple([z.boolean()]).parse(args);
      return this.setAutostart(enabled);
    });

    ipcMain.handle(TRAY_MENU_CHANNELS.ACTION, async (event, ...args: unknown[]) => {
      this.assertMenuSender(event);
      const [action] = z.tuple([menuActions]).parse(args);
      try { return await this.executeMenuAction(action); }
      catch {
        if (this.menuWindow && !this.menuWindow.isDestroyed()) { this.menuWindow.show(); this.menuWindow.focus(); }
        return { success: false, message: 'Không thực hiện được thao tác. Vui lòng thử lại.' };
      }
    });

    ipcMain.on(TRAY_MENU_CHANNELS.CLOSE, this.handleMenuClose);
    ipcMain.handle(TRAY_MENU_CHANNELS.RESIZE_CONTENT, (event, ...args: unknown[]) => {
      this.assertMenuSender(event);
      const [height] = z.tuple([z.number().finite().min(100).max(1200)]).parse(args);
      this.menuHeight = Math.ceil(height);
      if (this.menuWindow && !this.menuWindow.isDestroyed() && this.menuAnchor) {
        this.positionMenuWindow(this.menuWindow, this.menuAnchor);
      }
    });
  }

  private readonly handleMenuClose = (event: Electron.IpcMainEvent): void => {
    try { this.assertMenuSender(event); } catch { return; }
    this.menuWindow?.hide();
  };

  private async executeMenuAction(action: TrayMenuAction): Promise<TrayMenuResult> {
    if (action === 'scan') {
      const result = this.notificationService.checkExpiringTrials();
      return { success: true, message: `${result.total} tài khoản sắp/đã hết hạn trong dữ liệu đã lưu. ${result.notified} thông báo mới.${result.supported ? ' Các mốc đã báo hôm nay không lặp lại.' : ' Windows không hỗ trợ thông báo.'}` };
    }
    if (action === 'open-panel' || action === 'check-quota') {
      if (!this.tray || !this.panel || this.panel.isDisposed?.()) {
        return { success: false, message: 'Bảng xem nhanh chưa sẵn sàng.' };
      }
      if (action === 'check-quota' && !this.panel.checkQuotas) return { success: false, message: 'Kiểm tra quota chưa sẵn sàng.' };
      this.menuWindow?.hide();
      this.panel.open(this.tray.getBounds());
      if (action === 'check-quota') {
        void this.panel.checkQuotas?.().catch(() => console.error('[TrayMenu] Quota check failed.'));
      }
      return { success: true };
    }
    if (action === 'quit') {
      this.menuWindow?.hide();
      this.isQuitting = true;
      app.quit();
      return { success: true };
    }
    const targetWindow = await this.openMainWindow();
    if (!targetWindow || targetWindow.isDestroyed()) {
      return { success: false, message: 'Cửa sổ ứng dụng không còn khả dụng.' };
    }
    this.menuWindow?.hide();
    if (action !== 'open-app') {
      const navTab = action === 'open-omniroute' ? 'omniroute' : 'quota';
      const navSource = action === 'open-cockpit' ? 'cockpit' : 'existing';
      if (targetWindow.webContents?.isLoadingMainFrame?.()) {
        targetWindow.webContents.once('did-finish-load', () => {
          if (!targetWindow.isDestroyed()) {
            targetWindow.webContents.send(IPC_CHANNELS.APP_NAVIGATE_TAB, navTab, navSource);
          }
        });
      } else {
        targetWindow.webContents.send(IPC_CHANNELS.APP_NAVIGATE_TAB, navTab, navSource);
      }
    }
    return { success: true };
  }

  private getOrCreateMenuWindow(): BrowserWindow {
    if (this.menuWindow && !this.menuWindow.isDestroyed() && !this.menuWindow.webContents?.isCrashed?.()) {
      return this.menuWindow;
    }
    if (this.menuWindow && !this.menuWindow.isDestroyed()) {
      this.menuWindow.destroy();
      this.menuWindow = null;
    }

    const menuWin = new BrowserWindow({
      width: MENU_WIDTH,
      height: MENU_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, '../preload/tray-panel.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    menuWin.on('blur', () => {
      if (!menuWin.isDestroyed() && menuWin.isVisible()) {
        menuWin.hide();
      }
    });
    menuWin.on('closed', () => {
      if (this.menuWindow === menuWin) this.menuWindow = null;
    });
    menuWin.webContents.on('render-process-gone', () => {
      if (this.menuWindow === menuWin) this.menuWindow = null;
      if (!menuWin.isDestroyed()) menuWin.destroy();
    });

    this.menuWindow = menuWin;
    menuWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    menuWin.webContents.on('will-navigate', (event, url) => { if (!isTrustedRendererUrl(url)) event.preventDefault(); });
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const loaded = devUrl ? menuWin.loadURL(`${devUrl}/?view=tray-menu`)
      : menuWin.loadFile(path.join(__dirname, '../../dist/index.html'), { query: { view: 'tray-menu' } });
    void loaded.catch(() => {
      console.error('[TrayMenu] Menu renderer failed to load.');
      if (this.menuWindow === menuWin) this.menuWindow = null;
      if (!menuWin.isDestroyed()) menuWin.destroy();
    });
    return menuWin;
  }

  private openCustomMenu(bounds: Electron.Rectangle): void {
    if (!this.isRealElectron()) return;
    const menuWin = this.getOrCreateMenuWindow();
    if (menuWin.isDestroyed() || menuWin.webContents.isDestroyed?.() || menuWin.webContents.isCrashed?.()) return;
    this.menuAnchor = bounds;
    this.positionMenuWindow(menuWin, bounds);
    menuWin.webContents.send(TRAY_MENU_CHANNELS.SYNC, { isAutostart: this.getAutostart() });
    if (menuWin.webContents.isLoadingMainFrame()) {
      menuWin.once('ready-to-show', () => { if (!menuWin.isDestroyed()) { menuWin.show(); menuWin.focus(); } });
      return;
    }
    menuWin.show();
    menuWin.focus();
  }

  private positionMenuWindow(menuWin: BrowserWindow, bounds: Electron.Rectangle): void {
    const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y });
    const workArea = display.workArea;
    const width = Math.min(MENU_WIDTH, workArea.width - 16);
    const height = Math.min(this.menuHeight, workArea.height - 16);
    const below = bounds.y < workArea.y + workArea.height / 2;
    const targetY = below ? bounds.y + bounds.height + 6 : bounds.y - height - 6;
    menuWin.setBounds({
      x: Math.round(Math.max(workArea.x + 8, Math.min(bounds.x + bounds.width / 2 - width / 2, workArea.x + workArea.width - width - 8))),
      y: Math.round(Math.max(workArea.y + 8, Math.min(targetY, workArea.y + workArea.height - height - 8))),
      width, height,
    });
  }

  public updateContextMenu(): void {
    if (!this.tray) return;

    const isAutostart = this.getAutostart();

    // Balanced 2-2-1 template for native menus and test verification
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Mở ứng dụng',
        click: () => {
          void this.openMainWindow();
        },
      },
      {
        label: 'Mở cửa sổ',
        click: () => {
          if (this.tray && this.panel && !this.panel.isDisposed?.()) {
            this.panel.open(this.tray.getBounds());
          }
        },
      },
      { type: 'separator' },
      {
        label: 'Quét hạn dùng thử ngay',
        click: () => {
          this.notificationService.checkExpiringTrials();
        },
      },
      {
        label: 'Khởi động cùng Windows',
        type: 'checkbox',
        checked: isAutostart,
        click: (item) => {
          this.setAutostart(item.checked);
        },
      },
      { type: 'separator' },
      {
        label: 'Thoát hoàn toàn',
        click: () => {
          this.isQuitting = true;
          app.quit();
        },
      },
    ]);

    // In unit test environment, setContextMenu must be called on mock Tray
    if (!this.isRealElectron()) {
      this.tray.setContextMenu(contextMenu);
    }
  }

  private async openMainWindow(): Promise<BrowserWindow | null> {
    let target = this.mainWindow;
    if (target.isDestroyed()) {
      if (!this.options.ensureMainWindow) return null;
      const recreated = await this.options.ensureMainWindow();
      if (!recreated || recreated.isDestroyed()) return null;
      this.setMainWindow(recreated);
      target = recreated;
    }
    if (target.webContents?.isCrashed?.()) {
      target.webContents.reload?.();
    }
    if (target.isMinimized?.()) target.restore();
    target.show();
    target.focus();
    return target;
  }

  private setupWindowEvents(): void {
    if (this.attachedCloseWindow === this.mainWindow) return;
    this.attachedCloseWindow = this.mainWindow;
    const target = this.mainWindow;
    target.on('close', (event) => {
      if (!this.isQuitting && process.env.NODE_ENV !== 'development' && !target.isDestroyed()) {
        event.preventDefault();
        target.hide();
      }
    });
  }

  public setQuitting(val: boolean): void {
    this.isQuitting = val;
    if (this.menuWindow && !this.menuWindow.isDestroyed()) {
      this.menuWindow.destroy();
      this.menuWindow = null;
    }
    if (!val) return;
    if (this.ipcRegistered) {
      ipcMain.removeHandler(TRAY_MENU_CHANNELS.GET_AUTOSTART);
      ipcMain.removeHandler(TRAY_MENU_CHANNELS.SET_AUTOSTART);
      ipcMain.removeHandler(TRAY_MENU_CHANNELS.ACTION);
      ipcMain.removeHandler(TRAY_MENU_CHANNELS.RESIZE_CONTENT);
      ipcMain.removeListener(TRAY_MENU_CHANNELS.CLOSE, this.handleMenuClose);
      this.ipcRegistered = false;
    }
    this.panel?.dispose();
  }
}
