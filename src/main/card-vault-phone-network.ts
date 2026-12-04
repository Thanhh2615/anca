import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { normalizePhoneOrigin, PhoneNetworkStatus } from '../shared/card-vault-phone';

const executeFile = promisify(execFile);
const tailscaleStatusSchema = z.object({
  BackendState: z.string(),
  Self: z.object({ DNSName: z.string(), Online: z.boolean().optional() }).optional(),
});
const tailscaleServeSchema = z.object({
  TCP: z.record(z.string(), z.object({ HTTPS: z.boolean().optional() })).optional(),
  Web: z.record(z.string(), z.object({
    Handlers: z.record(z.string(), z.object({ Proxy: z.string().optional() })).optional(),
  })).optional(),
  AllowFunnel: z.record(z.string(), z.boolean()).optional(),
});

async function readTailscaleJson(args: string[]): Promise<unknown> {
  const installedPath = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
  const executable = process.platform === 'win32' && existsSync(installedPath) ? installedPath : 'tailscale';
  const { stdout } = await executeFile(executable, args, { timeout: 3_000, windowsHide: true, maxBuffer: 512 * 1024 });
  return JSON.parse(stdout);
}

function isPhoneBridgeProxy(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)
      && url.port === '51890' && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Discovers only the private HTTPS root route forwarding to Anca's phone bridge. */
export async function resolvePhoneNetwork(options: {
  configuredOrigin?: string;
  readTailscaleJson?: (args: string[]) => Promise<unknown>;
} = {}): Promise<PhoneNetworkStatus> {
  if (options.configuredOrigin?.trim()) {
    const origin = normalizePhoneOrigin(options.configuredOrigin);
    return { origin, state: origin ? 'READY' : 'NETWORK_SETUP_REQUIRED' };
  }
  const readConfig = options.readTailscaleJson ?? readTailscaleJson;
  const [statusResult, serveResult] = await Promise.allSettled([readConfig(['status', '--json']), readConfig(['serve', 'status', '--json'])]);
  const status = tailscaleStatusSchema.safeParse(statusResult.status === 'fulfilled' ? statusResult.value : null);
  if (!status.success) return { state: 'NETWORK_SETUP_REQUIRED', origin: null };
  if (status.data.BackendState !== 'Running' || status.data.Self?.Online === false) return { state: 'TAILSCALE_OFFLINE', origin: null };
  const hostname = status.data.Self?.DNSName.replace(/\.$/, '').toLowerCase();
  const origin = hostname ? normalizePhoneOrigin(`https://${hostname}`) : null;
  if (!origin || !hostname?.endsWith('.ts.net') || new URL(origin).hostname !== hostname) return { state: 'NETWORK_SETUP_REQUIRED', origin: null };
  const serve = tailscaleServeSchema.safeParse(serveResult.status === 'fulfilled' ? serveResult.value : null);
  const authority = `${hostname}:443`;
  if (!serve.success || !serve.data.TCP?.['443']?.HTTPS || serve.data.AllowFunnel?.[authority]
    || !isPhoneBridgeProxy(serve.data.Web?.[authority]?.Handlers?.['/']?.Proxy)) return { state: 'HTTPS_NOT_READY', origin: null };
  return { state: 'READY', origin };
}
