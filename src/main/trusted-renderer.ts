import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

function normalizeRendererFilePath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Validates that an IPC sender URL belongs to the configured dev origin or bundled renderer HTML. */
export function isTrustedRendererUrl(url: string): boolean {
  try {
    const parsedUrl = new URL(url);
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (devServerUrl) return parsedUrl.origin === new URL(devServerUrl).origin;
    if (parsedUrl.protocol !== 'file:') return false;
    return normalizeRendererFilePath(fileURLToPath(parsedUrl)) ===
      normalizeRendererFilePath(path.join(__dirname, '../../dist/index.html'));
  } catch {
    return false;
  }
}
