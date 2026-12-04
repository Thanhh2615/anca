import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, Rectangle } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { z } from 'zod';
import { IPC_CHANNELS } from '../shared/ipc-events';
import { TRAY_PANEL_CHANNELS } from '../shared/tray-panel';
import type { TrayPanelMode, TrayPanelSnapshot } from '../shared/tray-panel';
import type { SavedChatGPTLookupResult } from './account-lookup';
import { isTrustedRendererUrl } from './trusted-renderer';
import type { CockpitControlSnapshot, CockpitRefreshResult } from '../shared/cockpit';
import { watchCockpitChanges } from './cockpit-watch';

interface TrayPanelOptions {
  readSnapshot: (recentEmails: string[]) => TrayPanelSnapshot;
  checkQuotas: () => Promise<{ success: number; failed: number }>;
  checkQuotaAccount: (accountId: number) => Promise<void>;
  lookupAccount: (email: string) => SavedChatGPTLookupResult;
  shortcutPreferencePath?: string;
  readCockpitSnapshot?: () => Promise<CockpitControlSnapshot | null>;
  requestCockpitRefresh?: () => Promise<CockpitRefreshResult>;
  openCockpit?: () => Promise<{ success: boolean; error?: string }>;
  ensureMainWindow?: () => Promise<BrowserWindow | null> | BrowserWindow | null;
}

const panelAction = z.tuple([z.enum(['hide', 'open-app', 'open-quota', 'open-omniroute', 'open-cockpit', 'quit'])]);
const PANEL_SHORTCUT = 'Alt+Shift+W';
const PANEL_HEIGHT = 850;
const PANEL_COLLAPSED_WIDTH = 408;
const PANEL_COLLAPSED_HEIGHT = 430;
const PANEL_COLLAPSED_ASPECT_RATIO = PANEL_COLLAPSED_WIDTH / PANEL_COLLAPSED_HEIGHT;
const PANEL_MIN_COLLAPSED_WIDTH = 320;
const PANEL_MAX_COLLAPSED_WIDTH = 612;
const PANEL_MICRO_WIDTH = 540;
const PANEL_MICRO_HEIGHT = 130;
const PANEL_MICRO_ASPECT_RATIO = PANEL_MICRO_WIDTH / PANEL_MICRO_HEIGHT;
const PANEL_MIN_MICRO_WIDTH = 420;
const PANEL_MAX_MICRO_WIDTH = 780;
const PANEL_FULL_WIDTH = 408;
const PANEL_FULL_HEIGHT = 850;
const PANEL_FULL_ASPECT_RATIO = PANEL_FULL_WIDTH / PANEL_FULL_HEIGHT;
const PANEL_MIN_FULL_WIDTH = 320;
const PANEL_MAX_FULL_WIDTH = 720;
const PANEL_IDLE_OPACITY = 0.78;

const resizeCornerSchema = z.object({
  corner: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']),
  screenX: z.number(),
  screenY: z.number(),
  phase: z.enum(['start', 'move', 'end']),
});

export class TrayPanelService {
  private panel: BrowserWindow | null = null;
  private ready = false;
  private shouldShow = false;
  private refreshTimer: NodeJS.Timeout | null = null;
  private checkOperation: Promise<void> | null = null;
  private checkResult: TrayPanelSnapshot['checkResult'] = null;
  private checkError: string | undefined;
  private shortcutEnabled = true;
  private shortcutRegistered = false;
  private collapsed = false;
  private panelMode: TrayPanelMode = 'full';
  private translucent = false;
  private isHovered = false;
  private currentOpacity = 1.0;
  private opacityAnimTimer: NodeJS.Timeout | null = null;
  private cursorCheckTimer: NodeJS.Timeout | null = null;
  private leaveDebounceTimer: NodeJS.Timeout | null = null;
  private recentAccountEmails: string[] = [];
  private hasInitialPosition = false;
  private lastReportedCollapsedHeight: number | null = null;
  private customCollapsedWidth: number | null = null;
  private customCollapsedHeight: number | null = null;
  private customMicroWidth: number | null = null;
  private customMicroHeight: number | null = null;
  private customFullWidth: number | null = null;
  private customFullHeight: number | null = null;
  private resizeSession: {
    corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
    initialBounds: Rectangle;
    initialMouse: { x: number; y: number };
    isDockedRight: boolean;
    isDockedBottom: boolean;
  } | null = null;
  private isResizing = false;
  private cachedCockpitSnapshot: CockpitControlSnapshot | null = null;
  private cockpitRefreshing = false;
  private cockpitWatcherDisposer: (() => void) | null = null;
  private currentMainWindow: BrowserWindow;
  private disposed = false;

  constructor(mainWindow: BrowserWindow, private readonly options: TrayPanelOptions) {
    this.currentMainWindow = mainWindow;
    ipcMain.on(TRAY_PANEL_CHANNELS.READY, this.handleReady);
    this.registerActionHandlers();
    this.registerToolHandlers();
    this.loadShortcutPreference();
    this.updateShortcut();
    if (this.options.readCockpitSnapshot) {
      void this.updateCockpitSnapshot();
      this.cockpitWatcherDisposer = watchCockpitChanges(() => {
        void this.updateCockpitSnapshot();
      });
    }
  }

  private registerActionHandlers(): void {
    ipcMain.handle(TRAY_PANEL_CHANNELS.CHECK, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      z.tuple([]).parse(args);
      return this.checkQuotas();
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.CHECK_ACCOUNT, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [accountId] = z.tuple([z.number().int().positive()]).parse(args);
      return this.options.checkQuotaAccount(accountId).finally(() => this.publishSnapshot());
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.ACTION, async (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [action] = panelAction.parse(args);
      if (action === 'hide') return this.hide();
      if (action === 'quit') return app.quit();
      const targetWindow = await this.resolveActiveMainWindow();
      if (!targetWindow) throw new Error('Main window unavailable.');
      if (targetWindow.isMinimized()) targetWindow.restore();
      targetWindow.show();
      targetWindow.focus();
      if (action === 'open-app') return;
      const targetTab = action === 'open-omniroute' ? 'omniroute' : 'quota';
      const subSource = action === 'open-cockpit' ? 'cockpit' : 'existing';
      if (targetWindow.webContents.isLoadingMainFrame?.()) {
        targetWindow.webContents.once('did-finish-load', () => {
          if (!targetWindow.isDestroyed()) {
            targetWindow.webContents.send(IPC_CHANNELS.APP_NAVIGATE_TAB, targetTab, subSource);
          }
        });
        return;
      }
      targetWindow.webContents.send(IPC_CHANNELS.APP_NAVIGATE_TAB, targetTab, subSource);
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.REFRESH_COCKPIT, async (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      z.tuple([]).parse(args);
      return this.refreshCockpit();
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.OPEN_COCKPIT, async (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      z.tuple([]).parse(args);
      return this.options.openCockpit ? this.options.openCockpit() : { success: false, error: 'Cockpit không khả dụng.' };
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.SET_COLLAPSED, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [collapsed] = z.tuple([z.boolean()]).parse(args);
      this.setCollapsed(collapsed);
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.SET_MODE, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [mode] = z.tuple([z.enum(['full', 'mini', 'micro'])]).parse(args);
      this.setPanelMode(mode);
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.RESIZE_CONTENT, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [height] = z.tuple([z.number().min(200).max(1200)]).parse(args);
      this.handleContentResize(height);
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.SET_HOVERED, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [hovered] = z.tuple([z.boolean()]).parse(args);
      this.handleHover(hovered);
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.SET_TRANSLUCENT, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [enabled] = z.tuple([z.boolean()]).parse(args);
      this.setTranslucent(enabled);
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.RESIZE_CORNER, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [payload] = z.tuple([resizeCornerSchema]).parse(args);
      return this.handleResizeCorner(payload);
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.RESET_SIZE, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      z.tuple([]).parse(args);
      return this.resetCollapsedSize();
    });
  }

  private registerToolHandlers(): void {
    ipcMain.handle(TRAY_PANEL_CHANNELS.LOOKUP, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [email] = z.tuple([z.string().trim().email().max(254)]).parse(args);
      const { matchedEmails, ...result } = this.options.lookupAccount(email);
      if (result.success) this.rememberAccountLookup([result.email, email, ...matchedEmails ?? []]);
      return result;
    });
    ipcMain.handle(TRAY_PANEL_CHANNELS.SHORTCUT, (event, ...args: unknown[]) => {
      this.assertTrustedSender(event);
      const [enabled] = z.tuple([z.boolean()]).parse(args);
      if (this.options.shortcutPreferencePath) {
        this.savePanelPreference(enabled);
      }
      this.shortcutEnabled = enabled;
      this.updateShortcut();
      this.publishSnapshot();
    });
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public setMainWindow(window: BrowserWindow): void {
    this.currentMainWindow = window;
  }

  private async resolveActiveMainWindow(): Promise<BrowserWindow | null> {
    if (!this.currentMainWindow.isDestroyed()) {
      if (this.currentMainWindow.webContents.isCrashed?.()) {
        this.currentMainWindow.webContents.reload?.();
      }
      return this.currentMainWindow;
    }
    if (!this.options.ensureMainWindow) return null;
    const recreated = await this.options.ensureMainWindow();
    if (!recreated || recreated.isDestroyed()) return null;
    this.currentMainWindow = recreated;
    return recreated;
  }

  public open(anchor: Rectangle): void {
    if (this.disposed) return;
    this.shouldShow = true;
    const panel = this.panel ?? this.createWindow();
    this.positionWindowOnce(panel, anchor);
    if (this.ready) this.showWindow(panel);
  }

  public hide(): void {
    this.shouldShow = false;
    if (this.panel && !this.panel.isDestroyed()) this.panel.hide();
  }

  private toggleAtBottomRight(): void {
    if (this.disposed) return;
    if (this.shouldShow) return this.hide();
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    this.shouldShow = true;
    const panel = this.panel ?? this.createWindow();
    this.positionWindowOnce(panel, { x: area.x + area.width, y: area.y + area.height, width: 0, height: 0 });
    if (this.ready) this.showWindow(panel);
  }

  private loadShortcutPreference(): void {
    if (!this.options.shortcutPreferencePath) return;
    try {
      const saved = z.object({
        shortcutEnabled: z.boolean(),
        recentAccountEmails: z.array(z.string().trim().toLowerCase().email()).max(50).optional().default([]),
        collapsed: z.boolean().optional().default(false),
        panelMode: z.enum(['full', 'mini', 'micro']).optional(),
        translucent: z.boolean().optional().default(false),
        collapsedWidth: z.number().min(200).max(1200).optional(),
        collapsedHeight: z.number().min(200).max(1200).optional(),
        microWidth: z.number().min(200).max(1200).optional(),
        microHeight: z.number().min(100).max(1200).optional(),
        fullWidth: z.number().min(200).max(1600).optional(),
        fullHeight: z.number().min(300).max(2000).optional(),
      }).parse(JSON.parse(fs.readFileSync(this.options.shortcutPreferencePath, 'utf8')));
      this.shortcutEnabled = saved.shortcutEnabled;
      this.recentAccountEmails = saved.recentAccountEmails;
      this.collapsed = saved.collapsed;
      this.panelMode = saved.panelMode ?? (saved.collapsed ? 'mini' : 'full');
      this.translucent = saved.translucent;
      if (saved.collapsedWidth && saved.collapsedHeight) {
        const width = Math.round(saved.collapsedWidth);
        if (width >= PANEL_MIN_COLLAPSED_WIDTH && width <= PANEL_MAX_COLLAPSED_WIDTH) {
          this.customCollapsedWidth = width;
          this.customCollapsedHeight = Math.round(width / PANEL_COLLAPSED_ASPECT_RATIO);
        }
      }
      if (saved.microWidth && saved.microHeight) {
        const width = Math.round(saved.microWidth);
        const height = Math.round(saved.microHeight);
        const ratio = width / Math.max(1, height);
        if (
          width >= PANEL_MIN_MICRO_WIDTH &&
          width <= PANEL_MAX_MICRO_WIDTH &&
          Math.abs(ratio - PANEL_MICRO_ASPECT_RATIO) < 0.6
        ) {
          this.customMicroWidth = width;
          this.customMicroHeight = Math.round(width / PANEL_MICRO_ASPECT_RATIO);
        }
      }
      if (saved.fullWidth && saved.fullHeight) {
        const width = Math.round(saved.fullWidth);
        if (width >= PANEL_MIN_FULL_WIDTH && width <= PANEL_MAX_FULL_WIDTH) {
          this.customFullWidth = width;
          this.customFullHeight = Math.round(width / PANEL_FULL_ASPECT_RATIO);
        }
      }
    } catch { /* Default to enabled when preferences do not exist yet. */ }
  }

  private savePanelPreference(enabled = this.shortcutEnabled): void {
    if (!this.options.shortcutPreferencePath) return;
    fs.writeFileSync(this.options.shortcutPreferencePath, JSON.stringify({
      shortcutEnabled: enabled,
      recentAccountEmails: this.recentAccountEmails,
      collapsed: this.collapsed,
      panelMode: this.panelMode,
      translucent: this.translucent,
      collapsedWidth: this.customCollapsedWidth ?? undefined,
      collapsedHeight: this.customCollapsedHeight ?? undefined,
      microWidth: this.customMicroWidth ?? undefined,
      microHeight: this.customMicroHeight ?? undefined,
      fullWidth: this.customFullWidth ?? undefined,
      fullHeight: this.customFullHeight ?? undefined,
    }), 'utf8');
  }

  public setCollapsed(collapsed: boolean): void {
    const nextMode: TrayPanelMode = collapsed ? (this.panelMode === 'micro' ? 'micro' : 'mini') : 'full';
    this.setPanelMode(nextMode);
  }

  public setPanelMode(mode: TrayPanelMode): void {
    const modeChanged = this.panelMode !== mode;
    const collapsedChanged = this.collapsed !== (mode !== 'full');
    const currentBounds = this.panel && !this.panel.isDestroyed() ? this.panel.getBounds() : null;
    const heightMismatch =
      currentBounds !== null &&
      ((mode === 'full' && currentBounds.height < 450) || (mode === 'micro' && currentBounds.height > 260));
    if (!modeChanged && !collapsedChanged && !heightMismatch) return;

    this.panelMode = mode;
    this.collapsed = mode !== 'full';
    this.savePanelPreference();

    if (this.panel && !this.panel.isDestroyed()) {
      const currentBounds = this.panel.getBounds();
      const center = { x: Math.round(currentBounds.x + currentBounds.width / 2), y: Math.round(currentBounds.y + currentBounds.height / 2) };
      const area = screen.getDisplayNearestPoint(center).workArea;

      let targetWidth = PANEL_COLLAPSED_WIDTH;
      let targetHeight = PANEL_HEIGHT;

      if (this.panelMode === 'micro') {
        targetWidth = this.customMicroWidth ?? PANEL_MICRO_WIDTH;
        targetHeight = this.customMicroHeight ?? PANEL_MICRO_HEIGHT;
      } else if (this.panelMode === 'mini') {
        targetWidth = this.customCollapsedWidth ?? PANEL_COLLAPSED_WIDTH;
        targetHeight = this.customCollapsedHeight ?? (this.lastReportedCollapsedHeight ?? PANEL_COLLAPSED_HEIGHT);
      } else {
        targetWidth = this.customFullWidth ?? PANEL_FULL_WIDTH;
        targetHeight = this.customFullHeight ?? PANEL_FULL_HEIGHT;
      }

      targetWidth = Math.min(targetWidth, area.width - 16);
      targetHeight = Math.min(targetHeight, area.height - 16);

      const currentRight = currentBounds.x + currentBounds.width;
      const workAreaRight = area.x + area.width - 8;
      const isDockedRight = Math.abs(currentRight - workAreaRight) <= 40;

      const currentBottom = currentBounds.y + currentBounds.height;
      const workAreaBottom = area.y + area.height - 8;
      const isDockedBottom = Math.abs(currentBottom - workAreaBottom) <= 40;

      let targetX = currentBounds.x;
      if (isDockedRight) {
        targetX = workAreaRight - targetWidth;
      } else if (targetX + targetWidth > workAreaRight) {
        targetX = workAreaRight - targetWidth;
      }
      if (targetX < area.x + 8) {
        targetX = area.x + 8;
      }

      let targetY = currentBounds.y;
      if (isDockedBottom) {
        targetY = workAreaBottom - targetHeight;
      } else if (targetY + targetHeight > workAreaBottom) {
        targetY = workAreaBottom - targetHeight;
      }
      if (targetY < area.y + 8) {
        targetY = area.y + 8;
      }

      this.panel.setBounds({
        x: Math.round(targetX),
        y: Math.round(targetY),
        width: targetWidth,
        height: targetHeight,
      });
    }
    this.publishSnapshot();
  }

  private handleContentResize(contentHeight: number): void {
    if (!this.panel || this.panel.isDestroyed()) return;
    this.lastReportedCollapsedHeight = Math.round(contentHeight);
    if (!this.collapsed || this.panelMode === 'micro') return;
    const currentBounds = this.panel.getBounds();
    const center = { x: Math.round(currentBounds.x + currentBounds.width / 2), y: Math.round(currentBounds.y + currentBounds.height / 2) };
    const area = screen.getDisplayNearestPoint(center).workArea;
    const targetHeight = Math.min(this.lastReportedCollapsedHeight, area.height - 16);
    if (Math.abs(currentBounds.height - targetHeight) < 2) return;
    const currentBottom = currentBounds.y + currentBounds.height;
    const workAreaBottom = area.y + area.height - 8;
    let targetY = currentBounds.y;
    if (Math.abs(currentBottom - workAreaBottom) <= 40) {
      targetY = workAreaBottom - targetHeight;
    } else {
      if (targetY + targetHeight > workAreaBottom) {
        targetY = workAreaBottom - targetHeight;
      }
      if (targetY < area.y + 8) {
        targetY = area.y + 8;
      }
    }
    this.panel.setBounds({
      x: currentBounds.x,
      y: Math.round(targetY),
      width: currentBounds.width,
      height: targetHeight,
    });
  }

  private handleResizeCorner(payload: z.infer<typeof resizeCornerSchema>): { width: number; height: number } | void {
    if (!this.panel || this.panel.isDestroyed()) return;

    if (payload.phase === 'start') {
      this.isResizing = true;
      const bounds = this.panel.getBounds();
      const center = {
        x: Math.round(bounds.x + bounds.width / 2),
        y: Math.round(bounds.y + bounds.height / 2),
      };
      const area = screen.getDisplayNearestPoint(center).workArea;
      const workAreaRight = area.x + area.width - 8;
      const workAreaBottom = area.y + area.height - 8;

      this.resizeSession = {
        corner: payload.corner,
        initialBounds: bounds,
        initialMouse: { x: payload.screenX, y: payload.screenY },
        isDockedRight: Math.abs((bounds.x + bounds.width) - workAreaRight) <= 25,
        isDockedBottom: Math.abs((bounds.y + bounds.height) - workAreaBottom) <= 25,
      };
      this.applyOpacity(1.0);
      return;
    }

    if (payload.phase === 'end') {
      this.resizeSession = null;
      this.isResizing = false;
      this.savePanelPreference();
      if (!this.checkCursorInside()) {
        this.animateToOpacity(PANEL_IDLE_OPACITY, 120);
      }
      return;
    }

    if (!this.resizeSession) return;

    const { corner, initialBounds, initialMouse, isDockedRight, isDockedBottom } = this.resizeSession;
    const dx = payload.screenX - initialMouse.x;
    const dy = payload.screenY - initialMouse.y;

    const center = {
      x: Math.round(initialBounds.x + initialBounds.width / 2),
      y: Math.round(initialBounds.y + initialBounds.height / 2),
    };
    const area = screen.getDisplayNearestPoint(center).workArea;
    const workAreaRight = area.x + area.width - 8;
    const workAreaBottom = area.y + area.height - 8;
    const workAreaLeft = area.x + 8;
    const workAreaTop = area.y + 8;

    const isMicro = this.panelMode === 'micro';
    const isMini = this.panelMode === 'mini';
    const effectiveFullHeight = Math.min(PANEL_FULL_HEIGHT, area.height - 16);
    const effectiveFullAspectRatio = PANEL_FULL_WIDTH / effectiveFullHeight;

    const aspectRatio = isMicro
      ? PANEL_MICRO_ASPECT_RATIO
      : isMini
      ? PANEL_COLLAPSED_ASPECT_RATIO
      : effectiveFullAspectRatio;
    const minWidth = isMicro
      ? PANEL_MIN_MICRO_WIDTH
      : isMini
      ? PANEL_MIN_COLLAPSED_WIDTH
      : PANEL_MIN_FULL_WIDTH;
    const maxWidth = isMicro
      ? PANEL_MAX_MICRO_WIDTH
      : isMini
      ? PANEL_MAX_COLLAPSED_WIDTH
      : PANEL_MAX_FULL_WIDTH;

    let effectiveDelta = 0;
    switch (corner) {
      case 'bottom-right':
        effectiveDelta = (dx + dy * aspectRatio) / 2;
        break;
      case 'bottom-left':
        effectiveDelta = (-dx + dy * aspectRatio) / 2;
        break;
      case 'top-right':
        effectiveDelta = (dx - dy * aspectRatio) / 2;
        break;
      case 'top-left':
        effectiveDelta = (-dx - dy * aspectRatio) / 2;
        break;
    }

    const maxAllowedWidth = Math.min(
      maxWidth,
      area.width - 16,
      Math.round((area.height - 16) * aspectRatio)
    );
    const minAllowedWidth = Math.min(minWidth, maxAllowedWidth);

    let targetWidth = Math.round(initialBounds.width + effectiveDelta);
    targetWidth = Math.max(minAllowedWidth, Math.min(maxAllowedWidth, targetWidth));
    const targetHeight = Math.round(targetWidth / aspectRatio);

    let targetX = initialBounds.x;
    let targetY = initialBounds.y;

    switch (corner) {
      case 'bottom-right':
        if (isDockedRight) {
          targetX = workAreaRight - targetWidth;
        } else {
          targetX = initialBounds.x;
          if (targetX + targetWidth > workAreaRight) targetX = workAreaRight - targetWidth;
          if (targetX < workAreaLeft) targetX = workAreaLeft;
        }

        if (isDockedBottom) {
          targetY = workAreaBottom - targetHeight;
        } else {
          targetY = initialBounds.y;
          if (targetY + targetHeight > workAreaBottom) targetY = workAreaBottom - targetHeight;
          if (targetY < workAreaTop) targetY = workAreaTop;
        }
        break;

      case 'bottom-left':
        targetX = initialBounds.x + initialBounds.width - targetWidth;
        if (targetX < workAreaLeft) targetX = workAreaLeft;
        if (targetX + targetWidth > workAreaRight) targetX = workAreaRight - targetWidth;

        if (isDockedBottom) {
          targetY = workAreaBottom - targetHeight;
        } else {
          targetY = initialBounds.y;
          if (targetY + targetHeight > workAreaBottom) targetY = workAreaBottom - targetHeight;
          if (targetY < workAreaTop) targetY = workAreaTop;
        }
        break;

      case 'top-right':
        if (isDockedRight) {
          targetX = workAreaRight - targetWidth;
        } else {
          targetX = initialBounds.x;
          if (targetX + targetWidth > workAreaRight) targetX = workAreaRight - targetWidth;
          if (targetX < workAreaLeft) targetX = workAreaLeft;
        }
        targetY = initialBounds.y + initialBounds.height - targetHeight;
        if (targetY < workAreaTop) targetY = workAreaTop;
        if (targetY + targetHeight > workAreaBottom) targetY = workAreaBottom - targetHeight;
        break;

      case 'top-left':
        targetX = initialBounds.x + initialBounds.width - targetWidth;
        targetY = initialBounds.y + initialBounds.height - targetHeight;
        if (targetX < workAreaLeft) targetX = workAreaLeft;
        if (targetY < workAreaTop) targetY = workAreaTop;
        if (targetX + targetWidth > workAreaRight) targetX = workAreaRight - targetWidth;
        if (targetY + targetHeight > workAreaBottom) targetY = workAreaBottom - targetHeight;
        break;
    }

    const nextBounds = {
      x: Math.round(targetX),
      y: Math.round(targetY),
      width: targetWidth,
      height: targetHeight,
    };

    this.panel.setBounds(nextBounds);
    if (isMicro) {
      this.customMicroWidth = targetWidth;
      this.customMicroHeight = targetHeight;
    } else if (isMini) {
      this.customCollapsedWidth = targetWidth;
      this.customCollapsedHeight = targetHeight;
    } else {
      this.customFullWidth = targetWidth;
      this.customFullHeight = targetHeight;
    }
    return { width: targetWidth, height: targetHeight };
  }

  public resetCollapsedSize(): void {
    if (!this.panel || this.panel.isDestroyed()) return;
    const currentBounds = this.panel.getBounds();
    const center = {
      x: Math.round(currentBounds.x + currentBounds.width / 2),
      y: Math.round(currentBounds.y + currentBounds.height / 2),
    };
    const area = screen.getDisplayNearestPoint(center).workArea;
    const isMicro = this.panelMode === 'micro';
    const isMini = this.panelMode === 'mini';
    const targetWidth = isMicro ? PANEL_MICRO_WIDTH : isMini ? PANEL_COLLAPSED_WIDTH : PANEL_FULL_WIDTH;
    const targetHeight = isMicro ? PANEL_MICRO_HEIGHT : isMini ? PANEL_COLLAPSED_HEIGHT : PANEL_FULL_HEIGHT;

    let targetX = currentBounds.x;
    let targetY = currentBounds.y;
    if (targetX + targetWidth > area.x + area.width - 8) {
      targetX = area.x + area.width - 8 - targetWidth;
    }
    if (targetY + targetHeight > area.y + area.height - 8) {
      targetY = area.y + area.height - 8 - targetHeight;
    }
    if (targetX < area.x + 8) targetX = area.x + 8;
    if (targetY < area.y + 8) targetY = area.y + 8;

    if (isMicro) {
      this.customMicroWidth = null;
      this.customMicroHeight = null;
    } else if (isMini) {
      this.customCollapsedWidth = null;
      this.customCollapsedHeight = null;
    } else {
      this.customFullWidth = null;
      this.customFullHeight = null;
    }
    this.savePanelPreference();
    this.panel.setBounds({
      x: Math.round(targetX),
      y: Math.round(targetY),
      width: Math.min(targetWidth, area.width - 16),
      height: Math.min(targetHeight, area.height - 16),
    });
  }

  private rememberAccountLookup(emails: string[]): void {
    const current = emails.map(value => value.trim().toLowerCase());
    this.recentAccountEmails = [...new Set([...current, ...this.recentAccountEmails])].slice(0, 50);
    try { this.savePanelPreference(); }
    catch { console.warn('[TrayPanelService] Failed to save recent account order.'); }
    this.publishSnapshot();
  }

  private updateShortcut(): void {
    if (this.shortcutRegistered) globalShortcut.unregister(PANEL_SHORTCUT);
    this.shortcutRegistered = false;
    if (!this.shortcutEnabled) return;
    this.shortcutRegistered = globalShortcut.register(PANEL_SHORTCUT, () => this.toggleAtBottomRight());
  }

  public dispose(): void {
    this.disposed = true;
    this.stopRefresh();
    this.stopOpacityAnimation();
    this.stopCursorTracking();
    this.shouldShow = false;
    ipcMain.removeListener(TRAY_PANEL_CHANNELS.READY, this.handleReady);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.CHECK);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.CHECK_ACCOUNT);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.ACTION);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.LOOKUP);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.SHORTCUT);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.SET_COLLAPSED);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.SET_MODE);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.RESIZE_CONTENT);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.SET_HOVERED);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.SET_TRANSLUCENT);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.REFRESH_COCKPIT);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.OPEN_COCKPIT);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.RESIZE_CORNER);
    ipcMain.removeHandler(TRAY_PANEL_CHANNELS.RESET_SIZE);
    this.cockpitWatcherDisposer?.();
    this.cockpitWatcherDisposer = null;
    if (this.shortcutRegistered) globalShortcut.unregister(PANEL_SHORTCUT);
    this.shortcutRegistered = false;
    if (this.panel && !this.panel.isDestroyed()) this.panel.destroy();
    this.panel = null;
  }

  private assertTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): void {
    if (!this.panel || event.sender !== this.panel.webContents || !event.senderFrame ||
      event.senderFrame !== this.panel.webContents.mainFrame || !isTrustedRendererUrl(event.senderFrame.url)) {
      throw new Error('IPC request rejected: untrusted renderer.');
    }
  }

  private readonly handleReady = (event: IpcMainEvent, ...args: unknown[]): void => {
    try {
      this.assertTrustedSender(event);
      z.tuple([]).parse(args);
      this.publishSnapshot();
    } catch { /* Ignore subscriptions from any other renderer. */ }
  };

  private createWindow(): BrowserWindow {
    let targetWidth = PANEL_COLLAPSED_WIDTH;
    let targetHeight = PANEL_HEIGHT;

    if (this.panelMode === 'micro') {
      targetWidth = this.customMicroWidth ?? PANEL_MICRO_WIDTH;
      targetHeight = this.customMicroHeight ?? PANEL_MICRO_HEIGHT;
    } else if (this.panelMode === 'mini' || this.collapsed) {
      targetWidth = this.customCollapsedWidth ?? PANEL_COLLAPSED_WIDTH;
      targetHeight = this.customCollapsedHeight ?? (this.lastReportedCollapsedHeight ?? PANEL_COLLAPSED_HEIGHT);
    } else {
      targetWidth = this.customFullWidth ?? PANEL_FULL_WIDTH;
      targetHeight = this.customFullHeight ?? PANEL_FULL_HEIGHT;
    }
    const panel = new BrowserWindow({
      width: targetWidth, height: targetHeight, title: 'Anca · Xem nhanh',
      icon: path.join(__dirname, '../../assets/anca.png'), backgroundColor: '#0c0d11',
      frame: false, show: false, resizable: false, maximizable: false, minimizable: false,
      skipTaskbar: true, alwaysOnTop: true, autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, '../preload/tray-panel.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: false,
      },
    });
    this.panel = panel;
    panel.once('ready-to-show', () => {
      this.ready = true;
      if (this.shouldShow) this.showWindow(panel);
    });
    panel.on('show', () => {
      this.stopRefresh();
      this.refreshTimer = setInterval(() => this.publishSnapshot(), 2000);
      const isInside = this.checkCursorInside();
      this.isHovered = isInside;
      const target = (isInside || !this.translucent) ? 1.0 : PANEL_IDLE_OPACITY;
      this.applyOpacity(target);
      this.startCursorTracking();
      this.publishSnapshot();
    });
    panel.on('hide', () => {
      this.stopRefresh();
      this.stopOpacityAnimation();
      this.stopCursorTracking();
      this.isHovered = false;
      if (!panel.isDestroyed() && !panel.webContents.isDestroyed?.() && !panel.webContents.isCrashed?.()) {
        panel.webContents.send(TRAY_PANEL_CHANNELS.HIDDEN);
      }
    });
    panel.webContents.on('render-process-gone', () => {
      this.stopRefresh();
      this.stopOpacityAnimation();
      this.stopCursorTracking();
      this.ready = false;
      if (this.panel === panel) this.panel = null;
      if (!panel.isDestroyed()) panel.destroy();
    });
    panel.on('closed', () => {
      this.stopRefresh();
      this.stopOpacityAnimation();
      this.stopCursorTracking();
      this.panel = null;
      this.ready = false;
      this.shouldShow = false;
      this.hasInitialPosition = false;
      this.isHovered = false;
    });
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panel.webContents.on('will-navigate', (event, url) => { if (!isTrustedRendererUrl(url)) event.preventDefault(); });
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const loaded = devUrl ? panel.loadURL(`${devUrl}/?view=tray`) : panel.loadFile(path.join(__dirname, '../../dist/index.html'), { query: { view: 'tray' } });
    void loaded.catch(() => {
      console.error('[TrayPanelService] Panel renderer failed to load.');
      if (!panel.isDestroyed()) panel.destroy();
    });
    return panel;
  }

  private positionWindow(panel: BrowserWindow, anchor: Rectangle): void {
    const center = { x: Math.round(anchor.x + anchor.width / 2), y: Math.round(anchor.y + anchor.height / 2) };
    const area = screen.getDisplayNearestPoint(center).workArea;
    let defaultWidth = PANEL_COLLAPSED_WIDTH;
    let targetHeight = PANEL_HEIGHT;

    if (this.panelMode === 'micro') {
      defaultWidth = this.customMicroWidth ?? PANEL_MICRO_WIDTH;
      targetHeight = this.customMicroHeight ?? PANEL_MICRO_HEIGHT;
    } else if (this.panelMode === 'mini' || this.collapsed) {
      defaultWidth = this.customCollapsedWidth ?? PANEL_COLLAPSED_WIDTH;
      targetHeight = this.customCollapsedHeight ?? (this.lastReportedCollapsedHeight ?? PANEL_COLLAPSED_HEIGHT);
    } else {
      defaultWidth = this.customFullWidth ?? PANEL_FULL_WIDTH;
      targetHeight = this.customFullHeight ?? PANEL_FULL_HEIGHT;
    }
    const width = Math.min(defaultWidth, area.width - 16);
    const height = Math.min(targetHeight, area.height - 16);
    const below = anchor.y < area.y + area.height / 2;
    const y = below ? anchor.y + anchor.height + 8 : anchor.y - height - 8;
    panel.setBounds({
      width, height,
      x: Math.round(Math.max(area.x + 8, Math.min(center.x - width / 2, area.x + area.width - width - 8))),
      y: Math.round(Math.max(area.y + 8, Math.min(y, area.y + area.height - height - 8))),
    });
  }

  private positionWindowOnce(panel: BrowserWindow, anchor: Rectangle): void {
    if (this.hasInitialPosition) return;
    this.positionWindow(panel, anchor);
    this.hasInitialPosition = true;
  }

  private showWindow(panel: BrowserWindow): void {
    panel.show();
    panel.focus();
  }

  private stopRefresh(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }

  private buildSnapshot(): TrayPanelSnapshot {
    return {
      ...this.options.readSnapshot(this.recentAccountEmails), checking: this.checkOperation !== null,
      recentAccountEmail: this.recentAccountEmails[0],
      checkResult: this.checkResult, checkError: this.checkError,
      shortcut: {
        enabled: this.shortcutEnabled, registered: this.shortcutRegistered,
        error: this.shortcutEnabled && !this.shortcutRegistered ? 'Alt + Shift + W đang được ứng dụng khác sử dụng. Tắt rồi bật để thử lại.' : undefined,
      },
      collapsed: this.collapsed,
      panelMode: this.panelMode,
      translucent: this.translucent,
      cockpit: this.cachedCockpitSnapshot,
      cockpitRefreshing: this.cockpitRefreshing,
    };
  }

  public readDisplaySnapshot(): TrayPanelSnapshot {
    return this.buildSnapshot();
  }

  private publishSnapshot(): void {
    if (
      this.disposed ||
      !this.panel ||
      this.panel.isDestroyed() ||
      !this.panel.isVisible() ||
      this.panel.webContents.isDestroyed?.() ||
      this.panel.webContents.isCrashed?.()
    ) {
      return;
    }
    this.panel.webContents.send(TRAY_PANEL_CHANNELS.SNAPSHOT, this.buildSnapshot());
  }

  public async refreshCockpit(): Promise<CockpitRefreshResult> {
    if (this.disposed) {
      return { success: false, message: 'Bảng xem nhanh đã đóng.' };
    }
    if (this.cockpitRefreshing) {
      return { success: false, message: 'Đang có yêu cầu kiểm tra Cockpit chạy ngầm.' };
    }
    this.cockpitRefreshing = true;
    try {
      this.publishSnapshot();
      const result = this.options.requestCockpitRefresh
        ? await this.options.requestCockpitRefresh()
        : { success: false, message: 'Cockpit refresh not available.' };
      await this.updateCockpitSnapshot();
      return result;
    } catch (error: unknown) {
      const message = error instanceof Error && error.message.trim()
        ? error.message
        : 'Không gửi được yêu cầu kiểm tra Cockpit.';
      return { success: false, message };
    } finally {
      this.cockpitRefreshing = false;
      try {
        this.publishSnapshot();
      } catch {
        // Keep refresh result when snapshot publishing fails during shutdown or DB errors.
      }
    }
  }

  public async updateCockpitSnapshot(): Promise<void> {
    if (this.disposed || !this.options.readCockpitSnapshot) return;
    try {
      this.cachedCockpitSnapshot = await this.options.readCockpitSnapshot();
    } catch {
      // Keep existing cached snapshot
    }
    try {
      this.publishSnapshot();
    } catch {
      // Ignore snapshot failures during teardown.
    }
  }

  private checkCursorInside(): boolean {
    if (!this.panel || this.panel.isDestroyed()) return false;
    try {
      const point = screen.getCursorScreenPoint();
      const bounds = this.panel.getBounds();
      return (
        point.x >= bounds.x &&
        point.x <= bounds.x + bounds.width &&
        point.y >= bounds.y &&
        point.y <= bounds.y + bounds.height
      );
    } catch {
      return false;
    }
  }

  private stopOpacityAnimation(): void {
    if (this.opacityAnimTimer) {
      clearInterval(this.opacityAnimTimer);
      this.opacityAnimTimer = null;
    }
  }

  private clearLeaveDebounce(): void {
    if (this.leaveDebounceTimer) {
      clearTimeout(this.leaveDebounceTimer);
      this.leaveDebounceTimer = null;
    }
  }

  private startCursorTracking(): void {
    this.stopCursorTracking();
    if (!this.panel || this.panel.isDestroyed() || !this.panel.isVisible() || !this.translucent) {
      return;
    }
    this.evaluateCursorState();
    this.cursorCheckTimer = setInterval(() => {
      this.evaluateCursorState();
    }, 35);
  }

  private stopCursorTracking(): void {
    if (this.cursorCheckTimer) {
      clearInterval(this.cursorCheckTimer);
      this.cursorCheckTimer = null;
    }
    this.clearLeaveDebounce();
  }

  private evaluateCursorState(): void {
    if (!this.panel || this.panel.isDestroyed() || !this.panel.isVisible()) {
      this.stopCursorTracking();
      return;
    }
    if (this.isResizing) {
      if (this.currentOpacity !== 1.0) this.applyOpacity(1.0);
      return;
    }
    if (!this.translucent) {
      if (this.currentOpacity !== 1.0) this.applyOpacity(1.0);
      this.stopCursorTracking();
      return;
    }
    const isInside = this.checkCursorInside();
    if (isInside) {
      this.clearLeaveDebounce();
      if (!this.isHovered) {
        this.isHovered = true;
        this.stopOpacityAnimation();
        this.applyOpacity(1.0);
      }
    } else {
      if (this.isHovered) {
        if (!this.leaveDebounceTimer) {
          const debounceMs = this.collapsed ? 50 : 100;
          const animDuration = this.collapsed ? 90 : 160;
          this.leaveDebounceTimer = setTimeout(() => {
            this.leaveDebounceTimer = null;
            if (!this.translucent) {
              this.applyOpacity(1.0);
              return;
            }
            if (!this.checkCursorInside()) {
              this.isHovered = false;
              this.animateToOpacity(PANEL_IDLE_OPACITY, animDuration);
            }
          }, debounceMs);
        }
      }
    }
  }

  private applyOpacity(opacity: number): void {
    if (!this.panel || this.panel.isDestroyed()) return;
    const finalOpacity = !this.translucent ? 1.0 : Math.max(0.1, Math.min(1.0, opacity));
    this.currentOpacity = finalOpacity;
    if (typeof this.panel.setOpacity === 'function') {
      this.panel.setOpacity(finalOpacity);
    }
  }

  private animateToOpacity(target: number, durationMs = 150): void {
    this.stopOpacityAnimation();
    if (!this.translucent) {
      this.applyOpacity(1.0);
      return;
    }
    const clampedTarget = Math.max(0.1, Math.min(1.0, target));
    if (Math.abs(this.currentOpacity - clampedTarget) < 0.02) {
      this.applyOpacity(clampedTarget);
      return;
    }
    const stepInterval = 16;
    const steps = Math.max(1, Math.round(durationMs / stepInterval));
    const delta = (clampedTarget - this.currentOpacity) / steps;
    let step = 0;
    this.opacityAnimTimer = setInterval(() => {
      step++;
      const next = this.currentOpacity + delta;
      if (step >= steps || (delta > 0 && next >= clampedTarget) || (delta < 0 && next <= clampedTarget)) {
        this.applyOpacity(clampedTarget);
        this.stopOpacityAnimation();
      } else {
        this.applyOpacity(next);
      }
    }, stepInterval);
  }

  public handleHover(hovered: boolean): void {
    if (this.isResizing) return;
    if (!this.translucent) {
      this.applyOpacity(1.0);
      return;
    }
    if (hovered) {
      this.clearLeaveDebounce();
      this.stopOpacityAnimation();
      if (!this.isHovered) {
        this.isHovered = true;
        this.applyOpacity(1.0);
      }
    } else {
      if (!this.checkCursorInside()) {
        if (this.isHovered && !this.leaveDebounceTimer) {
          const debounceMs = this.collapsed ? 50 : 100;
          const animDuration = this.collapsed ? 90 : 160;
          this.leaveDebounceTimer = setTimeout(() => {
            this.leaveDebounceTimer = null;
            if (!this.translucent) {
              this.applyOpacity(1.0);
              return;
            }
            if (!this.checkCursorInside()) {
              this.isHovered = false;
              this.animateToOpacity(PANEL_IDLE_OPACITY, animDuration);
            }
          }, debounceMs);
        }
      }
    }
  }

  public setTranslucent(enabled: boolean): void {
    if (this.translucent === enabled) return;
    this.translucent = enabled;
    this.savePanelPreference();
    this.stopOpacityAnimation();
    this.clearLeaveDebounce();
    if (this.translucent) {
      const isInside = this.checkCursorInside();
      this.isHovered = isInside;
      const target = isInside ? 1.0 : PANEL_IDLE_OPACITY;
      this.applyOpacity(target);
      this.startCursorTracking();
    } else {
      this.stopCursorTracking();
      this.applyOpacity(1.0);
    }
    this.publishSnapshot();
  }

  public checkQuotas(): Promise<void> {
    if (this.checkOperation) return this.checkOperation;
    this.checkResult = null;
    this.checkError = undefined;
    this.checkOperation = this.options.checkQuotas().then((result) => {
      this.checkResult = result;
    }).catch(() => {
      this.checkError = 'Không kiểm tra được quota. Vui lòng thử lại.';
    }).finally(() => {
      this.checkOperation = null;
      this.publishSnapshot();
    });
    this.publishSnapshot();
    return this.checkOperation;
  }

}
