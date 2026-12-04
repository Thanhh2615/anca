import { safeStorage } from 'electron';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { BrowserBinding, browserBindingsSchema } from './commandcode-session';

export function loadBrowserBindings(filePath: string): BrowserBinding[] {
  if (!existsSync(filePath)) return [];
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows chưa sẵn sàng bảo vệ kết nối trình duyệt.');
  return browserBindingsSchema.parse(JSON.parse(safeStorage.decryptString(readFileSync(filePath))));
}

export function saveBrowserBindings(filePath: string, bindings: BrowserBinding[]): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows chưa sẵn sàng bảo vệ kết nối trình duyệt.');
  writeFileSync(`${filePath}.tmp`, safeStorage.encryptString(JSON.stringify(bindings)));
  renameSync(`${filePath}.tmp`, filePath);
}
