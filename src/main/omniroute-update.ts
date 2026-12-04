import { execFile } from 'child_process';
import { existsSync } from 'fs';
import os from 'os';
import path from 'path';
import { redactOmniRouteLogMessage } from './omniroute-server-logs';

export type OmniRouteUpdateResult =
  | { status: 'up-to-date' }
  | { status: 'updated' }
  | { status: 'pending'; reason: 'server-running' }
  | { status: 'failed'; error: string }
  | { status: 'unavailable'; error: string };

export interface OmniRouteUpdateDeps {
  serverRunning: boolean;
  serverIsRunning?: () => Promise<boolean>;
  /** Runs one upstream CLI invocation and resolves its exit code; rejects only when the CLI cannot run. */
  run: (args: string[], timeoutMs: number) => Promise<{ exitCode: number; stdout: string }>;
}

const UPDATE_CHECK_ARGS = ['update', '--check'];
const UPDATE_APPLY_ARGS = ['update', '--apply', '--yes'];
const CHECK_TIMEOUT_MS = 30_000;
const APPLY_TIMEOUT_MS = 300_000;

/**
 * Uses the installed OmniRoute CLI to check for and (only while it is not serving) install an update.
 * Registry check failure permits a local launch. Apply failure does not imply rollback
 * and must block launching a potentially incomplete installation.
 */
export async function prepareOmniRouteUpdate({ serverRunning, run, serverIsRunning }: OmniRouteUpdateDeps): Promise<OmniRouteUpdateResult> {
  const check = await runBounded(run, UPDATE_CHECK_ARGS, CHECK_TIMEOUT_MS);
  if (check.error !== null) return { status: 'unavailable', error: check.error };
  if (check.exitCode === 0) return { status: 'up-to-date' };
  if (check.exitCode !== 1 || !/Update available:\s*\d+\.\d+\.\d+\s*→\s*\d+\.\d+\.\d+/.test(check.stdout)) return { status: 'unavailable', error: `Không xác định được bản cập nhật (exit ${check.exitCode}).` };
  if (serverRunning) return { status: 'pending', reason: 'server-running' };
  try {
    if (await serverIsRunning?.()) return { status: 'pending', reason: 'server-running' };
  } catch {
    return { status: 'unavailable', error: 'Không xác nhận được OmniRoute đã dừng; hoãn cập nhật.' };
  }

  const applied = await runBounded(run, UPDATE_APPLY_ARGS, APPLY_TIMEOUT_MS);
  if (applied.error !== null) return { status: 'failed', error: applied.error };
  if (applied.exitCode !== 0) return { status: 'failed', error: `Cập nhật OmniRoute thất bại (exit ${applied.exitCode}). Kiểm tra bản cài hiện tại trước khi thử lại.` };
  return { status: 'updated' };
}

async function runBounded(
  run: OmniRouteUpdateDeps['run'],
  args: string[],
  timeoutMs: number,
): Promise<{ exitCode: number; stdout: string; error: null } | { exitCode: null; stdout: string; error: string }> {
  try {
    const result = await run(args, timeoutMs);
    return Number.isInteger(result.exitCode) ? { ...result, error: null } : { exitCode: null, stdout: '', error: 'CLI OmniRoute trả về mã thoát không hợp lệ.' };
  } catch (error: unknown) {
    return { exitCode: null, stdout: '', error: error instanceof Error ? error.message : 'Không chạy được CLI OmniRoute.' };
  }
}

/** Default runner: the same installed CLI the launcher uses, bounded by execFile timeout. */
export function runOmniRouteUpdateCli(args: string[], timeoutMs: number): ReturnType<OmniRouteUpdateDeps['run']> {
  const appDataPath = process.env.APPDATA;
  if (!appDataPath) return Promise.reject(new Error('Không tìm thấy thư mục APPDATA để cập nhật OmniRoute.'));

  const nodePath = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe');
  const cliPath = path.join(appDataPath, 'npm', 'node_modules', 'omniroute', 'bin', 'omniroute.mjs');
  if (!existsSync(nodePath)) return Promise.reject(new Error(`Không tìm thấy Node.js: ${nodePath}`));
  if (!existsSync(cliPath)) return Promise.reject(new Error(`Không tìm thấy OmniRoute CLI: ${cliPath}`));

  return new Promise<{ exitCode: number; stdout: string }>((resolve, reject) => {
    execFile(nodePath, [cliPath, ...args], { timeout: timeoutMs, windowsHide: true, cwd: os.homedir() }, (error, stdout, stderr) => {
      if (!error) { resolve({ exitCode: 0, stdout }); return; }
      if (error.killed) { reject(new Error('Hết thời gian cập nhật OmniRoute; chưa xác nhận tiến trình npm con đã dừng.')); return; }
      if (typeof error.code === 'number') { resolve({ exitCode: error.code, stdout }); return; }
      const detail = redactOmniRouteLogMessage(String(stderr || error.message).replace(/\u001b\[[0-9;]*m/g, '').trim());
      reject(new Error(detail.slice(-500) || 'Không chạy được CLI OmniRoute.'));
    });
  });
}
