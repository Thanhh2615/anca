import { spawn } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { createConnection } from 'net';
import os from 'os';
import path from 'path';
import { redactOmniRouteLogMessage } from './omniroute-server-logs';
import { prepareOmniRouteUpdate, OmniRouteUpdateResult, runOmniRouteUpdateCli } from './omniroute-update';
import { getOmniRouteStartupSnapshot, publishOmniRouteStartup } from './omniroute-startup-status';

const OMNIROUTE_URL = 'http://127.0.0.1:20130/';
const DEFAULT_PRESTART_ATTEMPTS = 120;
// A real cold boot on this machine was observed taking 75-155s (OmniRoute's own
// --ready-timeout default is 60s), so both prestart under PM2 and readiness polling need 180s.
const PM2_PRESTART_ATTEMPTS = 360;
const STARTUP_ATTEMPTS = 360;
const STARTUP_INTERVAL_MS = 500;
const DEFAULT_PM2_CONFIG_PATH = path.join(os.homedir(), '.omniroute', 'runtime-services.config.cjs');

export type OmniRouteStartResult = { success: true } | { success: false; error: string };

export interface OmniRouteStartOptions {
  sleep?: (ms: number) => Promise<void>;
  prepareUpdate?: (serverRunning: boolean) => Promise<OmniRouteUpdateResult>;
  log?: (message: string) => void;
  /** Maximum prestart polls before falling back or failing; defaults by management mode. */
  prestartAttempts?: number;
  /** Override whether Anca may spawn an unmanaged omniroute.mjs process if prestart expires. */
  allowSpawn?: boolean;
  /** Path to PM2 runtime-services config defining omniroute-local. */
  pm2ConfigPath?: string;
}

interface StartupPolicy {
  pm2Managed: boolean;
  allowSpawn: boolean;
  prestartAttempts: number;
}

/** Returns true when a non-commented `omniroute-local` entry exists in PM2 runtime config. */
export function isPm2ManagedOmniRoute(configPath: string = DEFAULT_PM2_CONFIG_PATH): boolean {
  try {
    if (!existsSync(configPath)) return false;
    const raw = readFileSync(configPath, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    return /\bname\s*:\s*['"]omniroute-local['"]/.test(raw);
  } catch {
    return false;
  }
}

function resolveStartupPolicy(options: OmniRouteStartOptions): StartupPolicy {
  const pm2Managed = isPm2ManagedOmniRoute(options.pm2ConfigPath);
  const allowSpawn = options.allowSpawn ?? !pm2Managed;
  const defaultPrestart = pm2Managed ? PM2_PRESTART_ATTEMPTS : DEFAULT_PRESTART_ATTEMPTS;
  return {
    pm2Managed,
    allowSpawn,
    prestartAttempts: options.prestartAttempts ?? defaultPrestart,
  };
}

let pendingStartup: Promise<OmniRouteStartResult> | null = null;
let launchFailure: string | null = null;

export function ensureOmniRouteServer(
  request: typeof fetch = fetch,
  launch: () => boolean | Promise<boolean> = launchOmniRouteServer,
  portIsListening: () => Promise<boolean> = isOmniRoutePortListening,
  options: OmniRouteStartOptions = {},
): Promise<OmniRouteStartResult> {
  if (pendingStartup) return pendingStartup;
  pendingStartup = startOmniRouteServer(request, launch, portIsListening, options)
    .catch((error: unknown): OmniRouteStartResult => {
      const message = error instanceof Error ? error.message : 'Không thể kiểm tra trạng thái OmniRoute.';
      publishOmniRouteStartup({
        phase: 'failed',
        message: `Không khởi chạy được OmniRoute: ${message}`,
        launched: getOmniRouteStartupSnapshot().launched,
        reused: false,
        finished: true,
      });
      return { success: false, error: message };
    })
    .finally(() => { pendingStartup = null; });
  return pendingStartup;
}

async function adoptRunningServer(options: OmniRouteStartOptions): Promise<OmniRouteStartResult> {
  if (options.prepareUpdate || options.log) {
    publishOmniRouteStartup({ phase: 'checking-update', message: 'Đang kiểm tra cập nhật OmniRoute…', launched: false, reused: false, finished: false });
    reportUpdate(options.log, await (options.prepareUpdate ?? defaultPrepareUpdate)(true));
  }
  return reportReady(true);
}

async function startOmniRouteServer(
  request: typeof fetch,
  launch: () => boolean | Promise<boolean>,
  portIsListening: () => Promise<boolean>,
  options: OmniRouteStartOptions,
): Promise<OmniRouteStartResult> {
  launchFailure = null;
  const policy = resolveStartupPolicy(options);
  publishOmniRouteStartup({ phase: 'checking-service', message: 'Đang kiểm tra OmniRoute…', launched: false, reused: false, finished: false });
  if (await isOmniRouteAvailable(request)) return adoptRunningServer(options);

  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // Let PM2 (omniroute-local) or another Windows Startup entry finish booting before starting anything else.
  publishOmniRouteStartup({
    phase: 'waiting-for-startup-entry',
    message: policy.pm2Managed
      ? 'Đang chờ dịch vụ PM2 (omniroute-local) khởi động…'
      : 'Đang chờ OmniRoute khởi động từ Windows Startup…',
    launched: false,
    reused: false,
    finished: false,
  });
  for (let attempt = 0; attempt < policy.prestartAttempts; attempt += 1) {
    await sleep(STARTUP_INTERVAL_MS);
    if (await isOmniRouteAvailable(request)) return adoptRunningServer(options);
  }

  // An HTTP timeout or 5xx does not mean the server process is absent.
  const existingService = await portIsListening();
  if (!existingService && !policy.allowSpawn) {
    return reportFailure(
      'Dịch vụ PM2 omniroute-local chưa mở cổng 127.0.0.1:20130. Anca giữ PM2 làm chủ cổng nên không tự khởi chạy bản riêng; kiểm tra pm2 status hoặc pm2 start omniroute-local.',
      false,
    );
  }

  // Update before a cold launch only; a running server is checked and left untouched so its
  // files are never replaced underneath a live process.
  publishOmniRouteStartup({ phase: 'checking-update', message: 'Đang kiểm tra và cập nhật OmniRoute…', launched: false, reused: false, finished: false });
  const update = await (options.prepareUpdate ?? defaultPrepareUpdate)(existingService);
  reportUpdate(options.log, update);
  let launchedHere = false;
  if (update.status === 'failed' && !existingService) return reportFailure(update.error, false);
  if (!existingService) {
    publishOmniRouteStartup({ phase: 'launching', message: 'Đang khởi chạy OmniRoute…', launched: false, reused: false, finished: false });
    try {
      if (!await launch()) return reportFailure('Không thể tạo tiến trình OmniRoute.', false);
      launchedHere = true;
    } catch (error: unknown) {
      return reportFailure(error instanceof Error ? error.message : 'Không thể khởi động OmniRoute.', false);
    }
    publishOmniRouteStartup({ phase: 'waiting-ready', message: 'Đang chờ OmniRoute sẵn sàng…', launched: true, reused: false, finished: false });
  }

  for (let attempt = 0; attempt < STARTUP_ATTEMPTS; attempt += 1) {
    await sleep(STARTUP_INTERVAL_MS);
    if (await isOmniRouteAvailable(request)) return reportReady(!launchedHere);
    // Another launcher can win the port between our check and spawning the CLI.
    if (!existingService && launchFailure && !await portIsListening()) return reportFailure(launchFailure, launchedHere);
  }

  if (await portIsListening()) {
    return reportFailure('Cổng 20130 đang có dịch vụ chạy nhưng chưa phản hồi HTTP bình thường. Anca không khởi chạy thêm tiến trình. Kiểm tra Log CMD rồi thử kết nối lại.', launchedHere);
  }
  return reportFailure(launchFailure || 'Hết thời gian chờ OmniRoute tại 127.0.0.1:20130. Kiểm tra Log CMD rồi thử lại.', launchedHere);
}

function reportReady(reused: boolean): OmniRouteStartResult {
  publishOmniRouteStartup({
    phase: 'ready',
    message: reused ? 'OmniRoute đã chạy sẵn và sẵn sàng.' : 'OmniRoute đã khởi chạy và sẵn sàng.',
    launched: !reused,
    reused,
    finished: true,
  });
  return { success: true };
}

function reportFailure(error: string, launched: boolean): OmniRouteStartResult {
  publishOmniRouteStartup({
    phase: 'failed',
    message: `Không khởi chạy được OmniRoute: ${error}`,
    launched,
    reused: false,
    finished: true,
  });
  return { success: false, error };
}

function defaultPrepareUpdate(serverRunning: boolean): Promise<OmniRouteUpdateResult> {
  return prepareOmniRouteUpdate({ serverRunning, serverIsRunning: isOmniRoutePortListening, run: runOmniRouteUpdateCli });
}

/** App-startup entry point: warms OmniRoute without a user action and without blocking the window. */
export function startOmniRouteOnAppLaunch(log: (message: string) => void): void {
  void ensureOmniRouteServer(fetch, launchOmniRouteServer, isOmniRoutePortListening, { log });
}

function reportUpdate(log: OmniRouteStartOptions['log'], update: OmniRouteUpdateResult): void {
  if (!log) return;
  switch (update.status) {
    case 'up-to-date': log('OmniRoute đang ở bản mới nhất.'); break;
    case 'updated': log('Đã cập nhật OmniRoute trước khi khởi động.'); break;
    case 'pending': log('Có bản cập nhật OmniRoute mới; hoãn cài vì OmniRoute đang chạy.'); break;
    case 'failed': log(`Cập nhật OmniRoute thất bại: ${update.error}`); break;
    case 'unavailable': log(`Không kiểm tra được cập nhật OmniRoute: ${update.error}`); break;
  }
}

async function isOmniRoutePortListening(): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port: 20130 });
    socket.setTimeout(750);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => {
      socket.destroy();
      reject(new Error('Không xác định được trạng thái cổng 20130. Anca chưa khởi chạy thêm tiến trình.'));
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      socket.destroy();
      if (error.code === 'ECONNREFUSED') resolve(false);
      else reject(new Error(`Không kiểm tra được cổng 20130: ${error.message}`));
    });
  });
}

async function isOmniRouteAvailable(request: typeof fetch): Promise<boolean> {
  try {
    const response = await request(OMNIROUTE_URL, { signal: AbortSignal.timeout(1500) });
    const ready = response.status < 500;
    await response.body?.cancel();
    return ready;
  } catch {
    return false;
  }
}

async function launchOmniRouteServer(): Promise<boolean> {
  const appDataPath = process.env.APPDATA;
  if (!appDataPath) throw new Error('Không tìm thấy thư mục APPDATA để khởi động OmniRoute.');

  const nodePath = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe');
  const cliPath = path.join(appDataPath, 'npm', 'node_modules', 'omniroute', 'bin', 'omniroute.mjs');
  if (!existsSync(nodePath)) throw new Error(`Không tìm thấy Node.js: ${nodePath}`);
  if (!existsSync(cliPath)) throw new Error(`Không tìm thấy OmniRoute CLI: ${cliPath}`);

  // Anca owns the tray UI; OmniRoute's additional tray worker can exit before readiness.
  const child = spawn(nodePath, [cliPath, 'serve', '--port', '20130', '--no-open', '--no-tray', '--log'], {
    cwd: os.homedir(),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output = { stderr: '' };
  child.stdout?.on('data', () => {});
  child.stderr?.on('data', (chunk: Buffer) => { output.stderr = (output.stderr + chunk.toString()).slice(-4000); });
  child.on('exit', (code, signal) => {
    launchFailure = redactOmniRouteLogMessage(output.stderr.replace(/\u001b\[[0-9;]*m/g, '').trim()) || `OmniRoute đã dừng (exit: ${code ?? signal ?? 'unknown'}).`;
  });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
  return true;
}
