import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, rename, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PiWorkerConfig, PiWorkerDashboard, PiWorkerModel, PiWorkerRole, PiWorkerRunDetail, PiWorkerRunSummary, PiWorkerStatus } from '../shared/pi-workers';

const roles = ['coder', 'debugger', 'explorer'] as const;
const thinking = z.enum(['low', 'medium', 'high']);
const roleConfigSchema = z.object({ model: z.string().trim().min(1).max(240), thinking }).strict();
const configSchema = z.object({ version: z.literal(1), revision: z.number().int().min(0), roles: z.object({
  coder: roleConfigSchema, debugger: roleConfigSchema, explorer: roleConfigSchema,
}).strict() }).strict();
const idSchema = z.string().uuid();
const tokenCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const toolSchema = z.object({
  id: z.string().min(1).max(200), name: z.string().min(1).max(200), detail: z.string().max(2000),
  status: z.enum(['running', 'completed', 'failed']), durationSeconds: z.number().finite().min(0).nullable(),
}).strict();
const runSchema = z.object({
  version: z.literal(1), id: idSchema, workflowId: z.string().min(1).max(120), parentId: z.string().max(120).nullable(),
  title: z.string().min(1).max(200), role: z.enum(roles), model: z.string().min(1).max(240), thinking,
  project: z.string().max(2000), status: z.enum(['running', 'completed', 'failed', 'timeout', 'interrupted']),
  startedAt: z.iso.datetime(), finishedAt: z.iso.datetime().nullable(), durationSeconds: z.number().finite().min(0).nullable(),
  launcherPid: z.number().int().positive().nullable(), workerPid: z.number().int().positive().nullable(),
  configRevision: z.number().int().min(0).optional(),
  tokens: z.object({ input: tokenCount, output: tokenCount, cacheRead: tokenCount, cacheWrite: tokenCount, total: tokenCount }).strict().nullable(),
  tools: z.array(toolSchema).max(1000), summary: z.string().max(16000), error: z.string().max(16000).nullable(),
}).strict();
const modelsSchema = z.object({ providers: z.object({ omniroute: z.object({ models: z.array(z.unknown()).max(2000) }).passthrough() }).passthrough() }).passthrough();
const modelSchema = z.object({ id: z.string().trim().min(1).max(240), name: z.string().trim().min(1).max(200) });
const DEFAULT_CONFIG: PiWorkerConfig = {
  version: 1, revision: 0, roles: {
    coder: { model: 'coder', thinking: 'low' },
    debugger: { model: 'debugger', thinking: 'low' },
    explorer: { model: 'utility', thinking: 'low' },
  },
};
const MAX_FILE_BYTES = 256 * 1024;
const MAX_RUNS = 50;

function redact(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{4,}/gi, '[ẩn khóa]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [ẩn]')
    .replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s"'<>|]+/g, '[ẩn đường dẫn]')
    .replace(/(^|\s)\/(?:[^/\s]+\/)*[^/\s]+/g, '$1[ẩn đường dẫn]');
}

function sanitizeDetail(run: z.infer<typeof runSchema>, status: PiWorkerStatus = run.status): PiWorkerRunDetail {
  return {
    id: run.id, workflowId: run.workflowId, parentId: run.parentId, title: redact(run.title), role: run.role,
    model: redact(run.model), thinking: run.thinking, status, startedAt: run.startedAt, finishedAt: run.finishedAt,
    durationSeconds: run.durationSeconds, tokens: run.tokens, tools: run.tools.map(tool => ({
      ...tool, name: redact(tool.name), detail: redact(tool.detail),
    })), summary: redact(run.summary), error: run.error === null ? null : redact(run.error),
  };
}

function sanitizeSummary(run: z.infer<typeof runSchema>, status: PiWorkerStatus = run.status): PiWorkerRunSummary {
  return {
    id: run.id, workflowId: run.workflowId, parentId: run.parentId, title: redact(run.title), role: run.role,
    model: redact(run.model), thinking: run.thinking, status, startedAt: run.startedAt,
    finishedAt: run.finishedAt, durationSeconds: run.durationSeconds, tokens: run.tokens,
  };
}

async function readBoundedJson(filePath: string): Promise<unknown> {
  const metadata = await lstat(filePath);
  if (metadata.isSymbolicLink() || !metadata.isFile() || metadata.size > MAX_FILE_BYTES) throw new Error('Invalid file');
  const file = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.size > MAX_FILE_BYTES) throw new Error('Invalid file');
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_FILE_BYTES) throw new Error('Oversized file');
    return JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'));
  } finally { await file.close(); }
}

async function readRun(filePath: string, expectedId: string): Promise<z.infer<typeof runSchema>> {
  const run = runSchema.parse(await readBoundedJson(filePath));
  if (run.id !== expectedId) throw new Error('Mismatched run');
  return run;
}

async function readRegisteredModels(root: string): Promise<PiWorkerModel[]> {
  const parsed = modelsSchema.parse(await readBoundedJson(path.join(root, 'agent', 'models.json')));
  const seen = new Set<string>();
  return parsed.providers.omniroute.models.flatMap(value => {
    const result = modelSchema.safeParse(value);
    if (!result.success || seen.has(result.data.id)) return [];
    seen.add(result.data.id);
    return [{ id: result.data.id, name: result.data.name }];
  });
}

async function loadConfig(configPath: string): Promise<PiWorkerConfig> {
  try { return configSchema.parse(await readBoundedJson(configPath)); }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return DEFAULT_CONFIG;
    throw new Error('Không đọc được cấu hình Pi Workers hợp lệ.');
  }
}

async function launcherStatus(pid: number | null, status: PiWorkerStatus): Promise<PiWorkerStatus> {
  if (status !== 'running') return status;
  if (pid === null) return 'unknown';
  try { process.kill(pid, 0); return status; }
  catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null;
    return code === 'ESRCH' ? 'interrupted' : 'unknown';
  }
}

async function latestRunFiles(runsPath: string): Promise<Array<{ name: string; mtimeMs: number }>> {
  try {
    const directoryInfo = await lstat(runsPath);
    if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) throw new Error('Invalid runs directory');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  const directory = await opendir(runsPath);
  const recent: Array<{ name: string; mtimeMs: number }> = [];
  for await (const entry of directory) {
    if (!entry.name.endsWith('.json') || !idSchema.safeParse(entry.name.slice(0, -5)).success) continue;
    try {
      const metadata = await lstat(path.join(runsPath, entry.name));
      if (metadata.isSymbolicLink() || !metadata.isFile()) continue;
      recent.push({ name: entry.name, mtimeMs: metadata.mtimeMs });
      recent.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
      if (recent.length > MAX_RUNS) recent.pop();
    } catch { /* concurrent removal; skip it */ }
  }
  return recent;
}

export function createPiWorkersService(storageRoot = path.join(os.homedir(), '.pi')) {
  const configPath = path.join(storageRoot, 'agent', 'workers.json');
  const runsPath = path.join(storageRoot, 'worker-runs');
  const saving = { queue: Promise.resolve() };

  const getPiWorkerDashboard = async (input?: { limit?: number }): Promise<PiWorkerDashboard> => {
    const limit = Math.min(MAX_RUNS, Math.max(1, Math.floor(input?.limit ?? 20)));
    const config = await loadConfig(configPath);
    const warnings: string[] = [];
    const models = await readRegisteredModels(storageRoot).catch(() => {
      warnings.push('Không đọc được danh sách model Omniroute đã đăng ký.');
      return [];
    });
    const files = await latestRunFiles(runsPath).catch(() => {
      warnings.push('Không đọc được danh sách lượt chạy Pi Workers.');
      return [];
    });
    const runs = await Promise.all(files.map(async file => {
      try {
        const id = file.name.slice(0, -5);
        const run = await readRun(path.join(runsPath, file.name), id);
        return { raw: run, status: await launcherStatus(run.launcherPid, run.status) };
      } catch {
        warnings.push('Đã bỏ qua bản ghi lượt chạy Pi không hợp lệ.');
        return null;
      }
    }));
    const validRuns = runs.filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => Date.parse(b.raw.startedAt) - Date.parse(a.raw.startedAt) || a.raw.id.localeCompare(b.raw.id))
      .slice(0, limit).map(({ raw, status }) => sanitizeSummary(raw, status));
    return { config, models, runs: validRuns, warnings: [...new Set(warnings)] };
  };

  const savePiWorkerConfig = (input: unknown): Promise<PiWorkerConfig> => {
    const save = async (): Promise<PiWorkerConfig> => {
      const submitted = configSchema.parse(input);
      const current = await loadConfig(configPath);
      if (submitted.revision !== current.revision) throw new Error('Pi Workers config revision changed; reload before saving.');
      const models = await readRegisteredModels(storageRoot);
      const modelIds = new Set(models.map(model => model.id));
      for (const role of roles) {
        if (!modelIds.has(submitted.roles[role].model)) throw new Error(`Model is not registered for Pi Workers: ${role}.`);
      }
      const next = configSchema.parse({ ...submitted, revision: current.revision + 1 });
      await mkdir(path.dirname(configPath), { recursive: true });
      const temporaryPath = `${configPath}.${randomUUID()}.tmp`;
      try {
        await open(configPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).then(file => file.close()).catch(error => {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
        });
        const tempFile = await open(temporaryPath, 'wx', 0o600);
        try { await tempFile.writeFile(`${JSON.stringify(next, null, 2)}\n`, 'utf8'); await tempFile.sync(); }
        finally { await tempFile.close(); }
        await rename(temporaryPath, configPath);
      } catch (error) {
        await unlink(temporaryPath).catch(() => {});
        throw error;
      }
      return next;
    };
    const pending = saving.queue.then(save, save);
    saving.queue = pending.then(() => undefined, () => undefined);
    return pending;
  };

  const getPiWorkerRun = async (id: string): Promise<PiWorkerRunDetail | null> => {
    if (!idSchema.safeParse(id).success) return null;
    try {
      const run = await readRun(path.join(runsPath, `${id}.json`), id);
      return sanitizeDetail(run, await launcherStatus(run.launcherPid, run.status));
    } catch { return null; }
  };

  return { getPiWorkerDashboard, savePiWorkerConfig, getPiWorkerRun };
}

