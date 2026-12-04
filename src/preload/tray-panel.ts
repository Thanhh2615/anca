import { contextBridge, ipcRenderer } from 'electron';
import { TRAY_PANEL_CHANNELS, TRAY_MENU_CHANNELS } from '../shared/tray-panel';
import type { TrayPanelAPI, TrayPanelSnapshot, TrayMenuAPI } from '../shared/tray-panel';

const api: TrayPanelAPI = {
  onHidden: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(TRAY_PANEL_CHANNELS.HIDDEN, listener);
    return () => { ipcRenderer.removeListener(TRAY_PANEL_CHANNELS.HIDDEN, listener); };
  },
  onSnapshot: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: TrayPanelSnapshot) => callback(snapshot);
    ipcRenderer.on(TRAY_PANEL_CHANNELS.SNAPSHOT, listener);
    ipcRenderer.send(TRAY_PANEL_CHANNELS.READY);
    return () => { ipcRenderer.removeListener(TRAY_PANEL_CHANNELS.SNAPSHOT, listener); };
  },
  checkQuotas: () => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.CHECK),
  checkQuotaAccount: (accountId) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.CHECK_ACCOUNT, accountId),
  act: (action) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.ACTION, action),
  lookupAccount: (email) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.LOOKUP, email),
  setShortcutEnabled: (enabled) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.SHORTCUT, enabled),
  setCollapsed: (collapsed) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.SET_COLLAPSED, collapsed),
  setPanelMode: (mode) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.SET_MODE, mode),
  reportContentHeight: (height) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.RESIZE_CONTENT, height),
  setHovered: (hovered) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.SET_HOVERED, hovered),
  setTranslucent: (enabled) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.SET_TRANSLUCENT, enabled),
  refreshCockpit: () => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.REFRESH_COCKPIT),
  openCockpit: () => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.OPEN_COCKPIT),
  resizeCorner: (payload) => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.RESIZE_CORNER, payload),
  resetSize: () => ipcRenderer.invoke(TRAY_PANEL_CHANNELS.RESET_SIZE),
};

const menuApi: TrayMenuAPI = {
  onSync: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: { isAutostart: boolean }) => callback(state);
    ipcRenderer.on(TRAY_MENU_CHANNELS.SYNC, listener);
    return () => { ipcRenderer.removeListener(TRAY_MENU_CHANNELS.SYNC, listener); };
  },
  getAutostart: () => ipcRenderer.invoke(TRAY_MENU_CHANNELS.GET_AUTOSTART),
  setAutostart: (enabled) => ipcRenderer.invoke(TRAY_MENU_CHANNELS.SET_AUTOSTART, enabled),
  triggerAction: (action) => ipcRenderer.invoke(TRAY_MENU_CHANNELS.ACTION, action),
  close: () => ipcRenderer.send(TRAY_MENU_CHANNELS.CLOSE),
  reportContentHeight: (height) => ipcRenderer.invoke(TRAY_MENU_CHANNELS.RESIZE_CONTENT, height),
};

contextBridge.exposeInMainWorld('trayPanelAPI', api);
contextBridge.exposeInMainWorld('trayMenuAPI', menuApi);
