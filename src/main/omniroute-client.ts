import { createHmac } from 'crypto';
import { readFile } from 'node:fs/promises';
import path from 'path';
import os from 'os';
import { machineId } from 'node-machine-id';
import { z } from 'zod';
import type { OmniRouteModel } from '../shared/types';

export const OMNIROUTE_ORIGIN = 'http://127.0.0.1:20130';
const providerSchema = z.object({
  id: z.string().min(1).max(200), provider: z.string(), email: z.string().nullable().optional(),
  name: z.string().nullable().optional(), displayName: z.string().nullable().optional(),
  testStatus: z.string().nullable().optional(), isActive: z.boolean().optional(),
  authType: z.string().optional(),
  providerSpecificData: z.record(z.string(), z.unknown()).nullable().optional(),
});
const providersSchema = z.object({ connections: z.array(providerSchema).max(1000) });
const modelCatalogSchema = z.object({
  models: z.array(z.object({
    provider: z.string().min(1).max(200),
    model: z.string().min(1).max(500),
    fullModel: z.string().max(800).optional(),
    name: z.string().max(300).optional(),
    alias: z.string().max(500).optional(),
    available: z.boolean().optional(),
    supportsVision: z.boolean().optional(),
  })).max(5000),
});
const cooldownLockoutSchema = z.object({
  model: z.string().min(1).max(500),
  reason: z.string().max(200).optional().default(''),
  remainingMs: z.number().nonnegative(),
});
const connectionCooldownSchema = z.object({
  id: z.string().min(1).max(200),
  provider: z.string().min(1).max(200),
  name: z.string().nullable().optional(),
  authType: z.string().optional(),
  priority: z.number().optional(),
  isActive: z.boolean().optional(),
  status: z.string().optional(),
  testStatus: z.string().nullable().optional(),
  rateLimitedUntil: z.string().nullable().optional(),
  cooldownRemainingMs: z.number().nonnegative().optional().default(0),
  backoffLevel: z.number().nonnegative().optional().default(0),
  errorCode: z.string().nullable().optional(),
  lastErrorType: z.string().nullable().optional(),
  lastErrorAt: z.string().nullable().optional(),
  lockouts: z.array(cooldownLockoutSchema).max(1000).optional().default([]),
});
const cooldownsResponseSchema = z.object({
  connections: z.array(connectionCooldownSchema).max(2000),
});

export interface OmniModelLockout {
  model: string;
  reason: string;
  remainingMs: number;
}

export interface OmniConnectionCooldown {
  id: string;
  provider: string;
  name: string | null;
  authType?: string;
  priority?: number;
  isActive?: boolean;
  status?: string;
  testStatus: string | null;
  rateLimitedUntil: string | null;
  cooldownRemainingMs: number;
  backoffLevel: number;
  errorCode: string | null;
  lastErrorType: string | null;
  lastErrorAt: string | null;
  lockouts: OmniModelLockout[];
}

export interface OmniConnection {
  id: string;
  provider: string;
  email: string | null;
  name: string | null;
  display_name: string | null;
  test_status: string | null;
  provider_specific_data: string | null;
  active?: boolean;
  authType?: string;
}

export interface OmniUsageResponse { httpStatus: number; body: unknown; fetchedAt: string; }
export interface OmniRouteAccess {
  getConnections: () => Promise<OmniConnection[]>;
  getUsage: (connectionId: string) => Promise<OmniUsageResponse>;
}

const machineIdentityState: { pending?: Promise<string> } = {};

function readMachineIdentity(): Promise<string> {
  if (machineIdentityState.pending) return machineIdentityState.pending;
  machineIdentityState.pending = machineId(true).catch((error: unknown) => {
    machineIdentityState.pending = undefined;
    throw error;
  });
  return machineIdentityState.pending;
}

async function getLocalCliHeaders(): Promise<Record<string, string>> {
  const saltFile = path.join(os.homedir(), '.omniroute', 'cli-token-salt.json');
  // Use OmniRoute's documented local CLI identity; never expose this credential to the renderer.
  const salt = process.env.OMNIROUTE_CLI_SALT || z.object({ salt: z.string().regex(/^[a-f0-9]{64}$/) }).parse(JSON.parse(await readFile(saltFile, 'utf8'))).salt;
  return { Accept: 'application/json', 'x-omniroute-cli-token': createHmac('sha256', await readMachineIdentity()).update(salt).digest('hex') };
}

export class OmniRouteClient implements OmniRouteAccess {
  private readonly pending = new Map<string, Promise<OmniUsageResponse>>();
  private readonly cache = new Map<string, OmniUsageResponse>();

  constructor(
    private readonly request: typeof fetch = ((...args: Parameters<typeof fetch>) => {
      if (typeof globalThis.fetch !== 'function') {
        return Promise.reject(new Error('Fetch API is not available in this context.'));
      }
      return globalThis.fetch(...args);
    }) as typeof fetch,
    private readonly getHeaders: () => Record<string, string> | Promise<Record<string, string>> = getLocalCliHeaders,
  ) {}

  async getConnections(): Promise<OmniConnection[]> {
    const response = await this.request(`${OMNIROUTE_ORIGIN}/api/providers`, { headers: await this.getHeaders(), redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Không đọc được kết nối OmniRoute (HTTP ${response.status}).`);
    const parsed = providersSchema.parse(await response.json());
    return parsed.connections.map((connection) => {
      const providerFields = connection.providerSpecificData ? JSON.stringify(connection.providerSpecificData) : null;
      return { id: connection.id, provider: connection.provider, email: connection.email ?? null,
        name: connection.name ?? null, display_name: connection.displayName ?? null,
        test_status: connection.testStatus ?? null, provider_specific_data: providerFields,
        active: connection.isActive, authType: connection.authType };
    });
  }

  async getModelCatalog(): Promise<OmniRouteModel[]> {
    const response = await this.request(`${OMNIROUTE_ORIGIN}/api/models`, { headers: await this.getHeaders(), redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Không đọc được danh sách model OmniRoute (HTTP ${response.status}).`);
    const parsed = modelCatalogSchema.parse(await response.json());
    return parsed.models.map((model) => ({
      provider: model.provider,
      model: model.model,
      fullModel: model.fullModel ?? `${model.provider}/${model.model}`,
      name: model.name ?? model.model,
      alias: model.alias ?? null,
      available: model.available ?? true,
      supportsVision: model.supportsVision ?? false,
    }));
  }

  getUsage(connectionId: string): Promise<OmniUsageResponse> {
    const id = z.string().min(1).max(200).parse(connectionId);
    const cached = this.cache.get(id);
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < 30000) return Promise.resolve(cached);
    const pending = this.pending.get(id);
    if (pending) return pending;
    const operation = this.fetchUsage(id).finally(() => this.pending.delete(id));
    this.pending.set(id, operation);
    return operation;
  }

  private async fetchUsage(id: string): Promise<OmniUsageResponse> {
    const response = await this.request(`${OMNIROUTE_ORIGIN}/api/usage/${encodeURIComponent(id)}`, { headers: await this.getHeaders(), redirect: 'error', signal: AbortSignal.timeout(45000) });
    const result = { httpStatus: response.status, body: await response.json(), fetchedAt: new Date().toISOString() };
    if (response.ok) this.cache.set(id, result);
    if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value ?? '');
    return result;
  }

  async getCooldowns(): Promise<OmniConnectionCooldown[]> {
    const response = await this.request(`${OMNIROUTE_ORIGIN}/api/resilience/cooldowns`, { headers: await this.getHeaders(), redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Không đọc được trạng thái cooldown OmniRoute (HTTP ${response.status}).`);
    const parsed = cooldownsResponseSchema.parse(await response.json());
    return parsed.connections.map((item) => ({
      id: item.id, provider: item.provider, name: item.name ?? null,
      authType: item.authType, priority: item.priority, isActive: item.isActive,
      status: item.status, testStatus: item.testStatus ?? null,
      rateLimitedUntil: item.rateLimitedUntil ?? null,
      cooldownRemainingMs: item.cooldownRemainingMs, backoffLevel: item.backoffLevel,
      errorCode: item.errorCode ?? null, lastErrorType: item.lastErrorType ?? null,
      lastErrorAt: item.lastErrorAt ?? null, lockouts: item.lockouts,
    }));
  }

  async clearCooldowns(connectionIds: string[]): Promise<void> {
    const ids = z.array(z.string().min(1).max(200)).min(1).max(500).parse(connectionIds);
    const headers = { ...(await this.getHeaders()), 'Content-Type': 'application/json' };
    const response = await this.request(`${OMNIROUTE_ORIGIN}/api/resilience/cooldowns`, {
      method: 'POST', headers, body: JSON.stringify({ connectionIds: ids }), redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Không xoá được cooldown OmniRoute (HTTP ${response.status}).`);
  }

  async clearModelCooldown(provider: string, model: string): Promise<void> {
    const payload = { provider: z.string().min(1).max(200).parse(provider), model: z.string().min(1).max(500).parse(model) };
    const headers = { ...(await this.getHeaders()), 'Content-Type': 'application/json' };
    const response = await this.request(`${OMNIROUTE_ORIGIN}/api/resilience/model-cooldowns`, {
      method: 'DELETE', headers, body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Không xoá được khóa model OmniRoute (HTTP ${response.status}).`);
  }

  async ensureFastRecoverySettings(): Promise<void> {
    const headers = { ...(await this.getHeaders()), 'Content-Type': 'application/json' };
    const settingsRes = await this.request(`${OMNIROUTE_ORIGIN}/api/settings`, {
      method: 'PATCH', headers, redirect: 'error', signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        modelLockout: { baseCooldownMs: 5000, maxCooldownMs: 15000, maxBackoffSteps: 2, useExponentialBackoff: true },
      }),
    });
    if (!settingsRes.ok) throw new Error(`Không cập nhật được cấu hình modelLockout OmniRoute (HTTP ${settingsRes.status}).`);
    const resilienceRes = await this.request(`${OMNIROUTE_ORIGIN}/api/resilience`, {
      method: 'PATCH', headers, redirect: 'error', signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        connectionCooldown: {
          oauth: { baseCooldownMs: 5000, useUpstreamRetryHints: false, maxBackoffSteps: 2 },
          apikey: { baseCooldownMs: 3000, useUpstreamRetryHints: false, maxBackoffSteps: 2 },
        },
      }),
    });
    if (!resilienceRes.ok) throw new Error(`Không cập nhật được cấu hình resilience OmniRoute (HTTP ${resilienceRes.status}).`);
  }
}
