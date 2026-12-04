import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { OmoHybridRuntimeState } from '../shared/omo-hybrid';

export interface OpenCodeServiceRegistration {
  url: string;
  password: string;
  version: string;
  pid: number;
}

export type OpenCodeFailureState = Exclude<OmoHybridRuntimeState, 'connected'>;

export type OpenCodeResult<T> =
  | { ok: true; data: T }
  | { ok: false; state: OpenCodeFailureState; reason: string };

const registrationSchema = z.object({
  id: z.string().min(1).max(120),
  version: z.string().min(1).max(100),
  url: z.url().max(2048),
  pid: z.number().int().positive(),
  password: z.string().min(8).max(512),
}).strict();

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

export function defaultRegistrationPath(homeDirectory = homedir()): string {
  return join(homeDirectory, '.local', 'state', 'opencode', 'service.json');
}

export function parseServiceRegistration(value: unknown): OpenCodeServiceRegistration {
  const parsed = registrationSchema.safeParse(value);
  if (!parsed.success) throw new Error('OpenCode service registration không đúng cấu trúc.');
  const endpoint = new URL(parsed.data.url);
  if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') {
    throw new Error('OpenCode service URL phải dùng http hoặc https.');
  }
  if (!LOCAL_HOSTS.has(endpoint.hostname)) throw new Error('OpenCode service URL phải trỏ tới máy cục bộ.');
  if (endpoint.username || endpoint.password) throw new Error('OpenCode service URL không được chứa credential.');
  if (endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
    throw new Error('OpenCode service URL không được chứa path, query hoặc fragment.');
  }
  return {
    url: endpoint.origin,
    password: parsed.data.password,
    version: parsed.data.version,
    pid: parsed.data.pid,
  };
}

export function toBasicAuth(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`, 'utf8').toString('base64')}`;
}

export async function loadServiceRegistration(
  registrationPath = defaultRegistrationPath(),
): Promise<OpenCodeResult<OpenCodeServiceRegistration>> {
  let raw: string;
  try {
    raw = await readFile(registrationPath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { ok: false, state: 'unavailable', reason: 'Không tìm thấy OpenCode service registration. Hãy mở OpenCode Desktop.' };
    }
    return { ok: false, state: 'unavailable', reason: 'Không đọc được OpenCode service registration.' };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, state: 'incompatible', reason: 'OpenCode service registration không phải JSON hợp lệ.' };
  }
  try {
    return { ok: true, data: parseServiceRegistration(value) };
  } catch {
    return { ok: false, state: 'incompatible', reason: 'OpenCode service registration không tương thích.' };
  }
}

export interface OpenCodeRequestOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  method?: 'GET' | 'POST';
  body?: unknown;
}

export async function requestOpenCode<T>(
  registration: OpenCodeServiceRegistration,
  path: string,
  schema: z.ZodType<T>,
  options: OpenCodeRequestOptions = {},
): Promise<OpenCodeResult<T>> {
  if (!path.startsWith('/api/')) throw new Error('OpenCode request path không hợp lệ.');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const hasBody = options.body !== undefined;
  let response: Response;
  try {
    response = await fetchImpl(`${registration.url}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        authorization: toBasicAuth(registration.password),
        accept: 'application/json',
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { ok: false, state: 'unavailable', reason: `OpenCode không phản hồi trong ${Math.round(timeoutMs / 1000)} giây.` };
    }
    return { ok: false, state: 'unavailable', reason: 'Không kết nối được OpenCode Desktop.' };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, state: 'unauthorized', reason: 'OpenCode từ chối credential của service registration.' };
  }
  if (!response.ok) {
    return { ok: false, state: 'unavailable', reason: `OpenCode trả HTTP ${response.status}.` };
  }
  const text = await response.text();
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, state: 'incompatible', reason: 'Phản hồi OpenCode không phải JSON hợp lệ.' };
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, state: 'incompatible', reason: `Phản hồi OpenCode không đúng cấu trúc cho ${path.split('?')[0]}.` };
  }
  return { ok: true, data: parsed.data };
}
