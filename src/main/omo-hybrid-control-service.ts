import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { hybridControlInputs, hybridControlOutputs, hybridTargetSchema, type HybridControlMethod } from '../shared/omo-hybrid-control';
import { defaultRegistrationPath, loadServiceRegistration, requestOpenCode } from './opencode-client';
import { omoHybridProjectsSchema, omoHybridSessionsResponseSchema } from '../shared/omo-hybrid';

export interface HybridControlRequestOptions { registrationPath?: string; fetchImpl?: typeof fetch; indexRoot?: string; }

async function checkpointHybridProjection(root: string, method: HybridControlMethod, value: unknown): Promise<void> {
  const file = join(root, `${method}.v1.json`);
  const payload = JSON.stringify({ version: 1, method, projection: value });
  if (Buffer.byteLength(payload) > 4_000_000) throw new Error('OmO projection vượt giới hạn lưu trữ.');
  await mkdir(root, { recursive: true });
  const previous = await stat(file).catch(() => null);
  if (previous && previous.size <= 4_000_000 && await readFile(file, 'utf8') === payload) return;
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, payload, { flag: 'wx', mode: 0o600 }); await rename(temporary, file); }
  finally { await unlink(temporary).catch(() => undefined); }
}

export async function callHybridControl(method: HybridControlMethod, input: unknown, options: HybridControlRequestOptions = {}): Promise<unknown> {
  const parsed = hybridControlInputs[method].parse(input);
  const registration = await loadServiceRegistration(options.registrationPath ?? defaultRegistrationPath());
  if (!registration.ok) throw new Error(registration.reason);
  const projects = await requestOpenCode(registration.data, '/api/project', omoHybridProjectsSchema, { fetchImpl: options.fetchImpl });
  if (!projects.ok) throw new Error(projects.reason);
  const project = projects.data.find(candidate => candidate.id === parsed.projectId);
  if (!project) throw new Error('Project đã chọn không còn khả dụng.');
  const sessions = await requestOpenCode(registration.data, `/api/session?directory=${encodeURIComponent(project.canonical)}&limit=50`, omoHybridSessionsResponseSchema, { fetchImpl: options.fetchImpl });
  if (!sessions.ok) throw new Error(sessions.reason);
  if (!sessions.data.data.some(session => session.id === parsed.sessionId)) throw new Error('Phiên không thuộc project đã chọn hoặc không còn trong danh sách.');
  const { projectId: _projectId, sessionId, ...payload } = parsed;
  const request = ['catalog', 'startProbe', 'startEvaluation'].includes(method) ? { ...payload, sessionID: sessionId } : payload;
  const target = 'target' in parsed ? hybridTargetSchema.parse(parsed.target) : undefined;
  if (target?.scope === 'session' && target.sessionID !== sessionId) throw new Error('Scope phiên không khớp phiên đang chọn.');
  const result = await requestOpenCode(registration.data, `/api/rpc/omo-hybrid/${method}?directory=${encodeURIComponent(project.canonical)}`, z.object({ output: z.object({ protocolVersion: z.literal(2), result: z.unknown() }).strict() }).strict(), { fetchImpl: options.fetchImpl, method: 'POST', body: { input: request }, timeoutMs: method === 'catalog' ? 20000 : 10000 });
  if (!result.ok) throw new Error(`${result.reason} Hãy kiểm tra plugin control v2 đã được nạp.`);
  const projection = hybridControlOutputs[method].parse(result.data.output.result);
  if (options.indexRoot) {
    try { await checkpointHybridProjection(options.indexRoot, method, projection); }
    catch { console.warn('[OmOHybrid] Local projection checkpoint failed; the plugin operation remains authoritative.'); }
  }
  return projection;
}
