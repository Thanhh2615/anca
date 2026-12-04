import type { OmniRouteCallLog, QuotaProvider, QuotaSnapshot } from './types';
import type { CockpitControlSnapshot, CockpitRefreshResult } from './cockpit';

export const TRAY_PANEL_CHANNELS = {
  READY: 'tray-panel:ready',
  SNAPSHOT: 'tray-panel:snapshot',
  HIDDEN: 'tray-panel:hidden',
  CHECK: 'tray-panel:check',
  CHECK_ACCOUNT: 'tray-panel:check-account',
  ACTION: 'tray-panel:action',
  LOOKUP: 'tray-panel:lookup',
  SHORTCUT: 'tray-panel:shortcut',
  SET_COLLAPSED: 'tray-panel:set-collapsed',
  SET_MODE: 'tray-panel:set-mode',
  RESIZE_CONTENT: 'tray-panel:resize-content',
  SET_HOVERED: 'tray-panel:set-hovered',
  SET_TRANSLUCENT: 'tray-panel:set-translucent',
  REFRESH_COCKPIT: 'tray-panel:refresh-cockpit',
  OPEN_COCKPIT: 'tray-panel:open-cockpit',
  RESIZE_CORNER: 'tray-panel:resize-corner',
  RESET_SIZE: 'tray-panel:reset-size',
} as const;

export const TRAY_MENU_CHANNELS = {
  SYNC: 'tray-menu:sync',
  GET_AUTOSTART: 'tray-menu:get-autostart',
  SET_AUTOSTART: 'tray-menu:set-autostart',
  ACTION: 'tray-menu:action',
  CLOSE: 'tray-menu:close',
  RESIZE_CONTENT: 'tray-menu:resize-content',
} as const;

export type TrayPanelAction = 'hide' | 'open-app' | 'open-quota' | 'open-omniroute' | 'open-cockpit' | 'quit';

export type TrayPanelMode = 'full' | 'mini' | 'micro';

export type TrayPanelResizeCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface TrayPanelResizePayload {
  corner: TrayPanelResizeCorner;
  screenX: number;
  screenY: number;
  phase: 'start' | 'move' | 'end';
}

export type TrayAccountLookupResult = {
  success: true;
  email: string;
  password: string | null;
  totp: { token: string; expiresAt: number } | null;
  totpError?: string;
} | { success: false; error: string };

export interface TrayQuotaLimit {
  label: string;
  remaining: number;
  cap: number;
  remainingPercent: number;
  unit: 'usd' | 'percent' | 'credits';
  resetAt: number | null;
}

export interface TrayQuotaAccount {
  id: number;
  name: string;
  provider: QuotaProvider;
  status: QuotaSnapshot['status'];
  checkedAt: number | null;
  limits: TrayQuotaLimit[];
}

export interface TrayRecentCall extends Pick<OmniRouteCallLog, 'output_tokens' | 'output_timing' | 'request_duration_ms' | 'usage_provenance'> {
  id: string;
  model: string;
  route: string;
  package?: string;
  account?: string;
  timestamp: string;
  status: string;
  tokens?: number;
  durationMs?: number;
}

export interface TrayPanelSnapshot {
  accounts: TrayQuotaAccount[];
  totalAccounts: number;
  recentCalls: TrayRecentCall[];
  checking: boolean;
  checkResult: { success: number; failed: number } | null;
  checkError?: string;
  recentAccountEmail?: string;
  shortcut?: { enabled: boolean; registered: boolean; error?: string };
  collapsed?: boolean;
  panelMode?: TrayPanelMode;
  translucent?: boolean;
  cockpit?: CockpitControlSnapshot | null;
  cockpitRefreshing?: boolean;
}

export interface TrayPanelAPI {
  onHidden: (callback: () => void) => () => void;
  onSnapshot: (callback: (snapshot: TrayPanelSnapshot) => void) => () => void;
  checkQuotas: () => Promise<void>;
  checkQuotaAccount: (accountId: number) => Promise<void>;
  act: (action: TrayPanelAction) => Promise<void>;
  lookupAccount: (email: string) => Promise<TrayAccountLookupResult>;
  setShortcutEnabled: (enabled: boolean) => Promise<void>;
  setCollapsed: (collapsed: boolean) => Promise<void>;
  setPanelMode?: (mode: TrayPanelMode) => Promise<void>;
  reportContentHeight?: (height: number) => Promise<void>;
  setHovered?: (hovered: boolean) => Promise<void>;
  setTranslucent?: (enabled: boolean) => Promise<void>;
  refreshCockpit?: () => Promise<CockpitRefreshResult>;
  openCockpit?: () => Promise<{ success: boolean; error?: string }>;
  resizeCorner?: (payload: TrayPanelResizePayload) => Promise<{ width: number; height: number } | void>;
  resetSize?: () => Promise<void>;
}

export interface TrayMenuAPI {
  onSync: (callback: (state: { isAutostart: boolean }) => void) => () => void;
  getAutostart: () => Promise<boolean>;
  setAutostart: (enabled: boolean) => Promise<boolean>;
  triggerAction: (action: TrayMenuAction) => Promise<TrayMenuResult>;
  close: () => void;
  reportContentHeight: (height: number) => Promise<void>;
}

export type TrayMenuAction = 'open-app' | 'open-panel' | 'open-quota' | 'open-cockpit' | 'open-omniroute' | 'check-quota' | 'scan' | 'quit';
export interface TrayMenuResult {
  success: boolean;
  message?: string;
}

declare global {
  interface Window {
    trayPanelAPI: TrayPanelAPI;
    trayMenuAPI?: TrayMenuAPI;
  }
}
