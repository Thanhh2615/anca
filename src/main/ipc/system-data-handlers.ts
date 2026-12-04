import * as fs from 'fs';
import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { BrowserWindow, Dialog } from 'electron';
import type { AppDatabase } from '../database';
import type { GuardedHandle } from './types';

const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export interface SystemDataDeps {
  mainWindow: BrowserWindow;
  dialog: Dialog;
}

export function registerSystemDataHandlers(handle: GuardedHandle, db: AppDatabase, deps: SystemDataDeps): void {
  const { mainWindow, dialog } = deps;

  // Activity Logs
  handle(IPC_CHANNELS.GET_ACTIVITY_LOGS, async (_, limit?: number) => {
    return db.getActivityLogs(limit);
  });
  handle(IPC_CHANNELS.CLEAR_ACTIVITY_LOGS, async () => {
    db.clearActivityLogs();
  });

  // Dashboard Summary & Expiring Accounts
  handle(IPC_CHANNELS.GET_DASHBOARD_SUMMARY, async () => {
    return db.getDashboardSummary();
  });

  handle(IPC_CHANNELS.GET_EXPIRING_ACCOUNTS, async () => {
    return db.getExpiringTrialAccounts();
  });

  // Export / Import Data
  handle(IPC_CHANNELS.APP_EXPORT_DATA, async () => {
    try {
      const data = db.exportAllData();
      const dateStr = new Date().toISOString().slice(0, 10);
      const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        title: 'Sao lưu dữ liệu tài khoản',
        defaultPath: `account-management-backup-${dateStr}.json`,
        filters: [{ name: 'JSON Files', extensions: ['json'] }],
      });

      if (canceled || !filePath) {
        return { success: false, canceled: true };
      }

      const tempPath = `${filePath}.tmp-${process.pid}`;
      try {
        fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
        fs.renameSync(tempPath, filePath);
      } catch (writeErr) {
        try { fs.rmSync(tempPath, { force: true }); } catch {}
        throw writeErr;
      }
      db.addLog('EXPORT_DATA', 'SYSTEM', null, `Xuất dữ liệu sao lưu thành công sang ${filePath}`);
      return { success: true, filePath };
    } catch (err: unknown) {
      console.error('Lỗi xuất dữ liệu:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Lỗi khi sao lưu dữ liệu' };
    }
  });

  handle(IPC_CHANNELS.APP_IMPORT_DATA, async () => {
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Phục hồi dữ liệu từ file JSON',
        filters: [{ name: 'JSON Files', extensions: ['json'] }],
        properties: ['openFile'],
      });

      if (canceled || filePaths.length === 0) {
        return { success: false, canceled: true };
      }

      const filePath = filePaths[0];
      const stats = fs.statSync(filePath);
      if (!stats.isFile() || stats.size > MAX_IMPORT_BYTES) {
        return { success: false, error: 'File sao lưu vượt quá giới hạn dung lượng cho phép (50 MB).' };
      }

      const rawContent = fs.readFileSync(filePath, 'utf-8');
      const parsed: unknown = JSON.parse(rawContent);

      const res = db.importAllData(parsed);
      return { success: true, restoredCount: res.count };
    } catch (err: unknown) {
      console.error('Lỗi phục hồi dữ liệu:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Lỗi khi phục hồi dữ liệu' };
    }
  });
}
