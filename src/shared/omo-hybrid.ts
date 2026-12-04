import { z } from 'zod';

export const OMO_HYBRID_PROTOCOL_VERSION = 1 as const;

export type OmoHybridRuntimeState = 'connected' | 'unavailable' | 'unauthorized' | 'incompatible';

export interface OmoHybridModelRef {
  providerID: string;
  id: string;
  variant?: string;
}

export interface OmoHybridProject {
  id: string;
  canonical: string;
  vcs?: string;
  activeAt: number;
}

export interface OmoHybridSession {
  id: string;
  title: string;
  agent: string;
  model: OmoHybridModelRef;
  updatedAt: number;
}

export interface OmoHybridAgent {
  id: string;
  mode: string;
  model: OmoHybridModelRef;
  steps?: number;
  hidden: boolean;
}

export interface OmoHybridSavedRoute {
  role: string;
  backend?: string;
  model?: string;
  effort?: string;
  provenance: 'saved-not-effective';
}

export type OmoHybridRouteSource = 'session-override' | 'global-saved' | 'default';
export type OmoHybridRpcState = 'registered' | 'not-registered' | 'error';

export interface OmoHybridEffectiveRoute {
  role: string;
  backend: 'native' | 'opencode';
  model: string;
  effort: string;
  source: OmoHybridRouteSource;
}

export interface OmoHybridSessionInspection {
  id: string;
  phaseRole?: string;
  overrides: OmoHybridEffectiveRoute[];
  routes: OmoHybridEffectiveRoute[];
}

export interface OmoHybridSnapshot {
  protocolVersion: typeof OMO_HYBRID_PROTOCOL_VERSION;
  fetchedAt: number;
  opencode: {
    state: OmoHybridRuntimeState;
    version?: string;
    pid?: number;
    defaultDirectory?: string;
    reason?: string;
  };
  projects: OmoHybridProject[];
  selectedProjectId?: string;
  sessions: OmoHybridSession[];
  selectedSessionId?: string;
  agents: OmoHybridAgent[];
  savedRoutes: OmoHybridSavedRoute[];
  effectiveRoutes: OmoHybridEffectiveRoute[];
  sessionInspection?: OmoHybridSessionInspection;
  hybridPlugin: {
    present: boolean;
    serverFeature: boolean;
    rpc: OmoHybridRpcState;
    rpcReason?: string;
  };
  observations: string[];
}

export const omoHybridSnapshotInputSchema = z.object({
  projectId: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(),
  sessionId: z.string().trim().min(1).max(200).optional(),
}).strict().optional();

export const omoHybridModelRefSchema = z.object({
  providerID: z.string().min(1).max(200),
  id: z.string().min(1).max(300),
  variant: z.string().min(1).max(100).optional(),
});

export const omoHybridAgentsResponseSchema = z.object({
  data: z.array(z.object({
    id: z.string().min(1).max(100),
    mode: z.string().min(1).max(50),
    model: omoHybridModelRefSchema,
    steps: z.number().int().positive().optional(),
    hidden: z.boolean().optional(),
  })).max(500),
});

export const omoHybridSessionsResponseSchema = z.object({
  data: z.array(z.object({
    id: z.string().min(1).max(200),
    title: z.string().max(500).optional(),
    agent: z.string().min(1).max(100),
    model: omoHybridModelRefSchema,
    time: z.object({ updated: z.number() }),
    location: z.object({ directory: z.string().max(4096) }).optional(),
  })).max(500),
});

export const omoHybridProjectsSchema = z.array(z.object({
  id: z.string().min(1).max(200),
  canonical: z.string().min(1).max(4096),
  vcs: z.string().max(50).optional(),
  time: z.object({ active: z.number() }),
})).max(500);

export const omoHybridPluginsResponseSchema = z.object({
  data: z.array(z.object({
    id: z.string().min(1).max(200),
    features: z.object({ server: z.boolean().optional() }).optional(),
    state: z.object({ status: z.string().max(50) }).optional(),
  })).max(500),
});

export const omoHybridServerInfoSchema = z.object({
  version: z.string().min(1).max(100),
  pid: z.number().int().positive(),
});

export const omoHybridEffectiveRouteSchema = z.object({
  role: z.string().min(1).max(60),
  backend: z.enum(['native', 'opencode']),
  model: z.string().min(3).max(300),
  effort: z.string().min(1).max(20),
  source: z.enum(['session-override', 'global-saved', 'default']),
}).strict();

export const omoHybridSessionInspectionSchema = z.object({
  id: z.string().min(1).max(200),
  phaseRole: z.string().min(1).max(60).optional(),
  overrides: z.array(omoHybridEffectiveRouteSchema).max(20),
  routes: z.array(omoHybridEffectiveRouteSchema).min(1).max(20),
}).strict();

export const omoHybridRpcInspectResponseSchema = z.object({
  output: z.object({
    protocolVersion: z.literal(OMO_HYBRID_PROTOCOL_VERSION),
    globalRoutes: z.array(omoHybridEffectiveRouteSchema).min(1).max(20),
    session: omoHybridSessionInspectionSchema.optional(),
  }).strict(),
}).strict();

const savedSelectionSchema = z.object({
  backend: z.string().max(20).optional(),
  model: z.string().max(240).optional(),
  effort: z.string().max(20).optional(),
}).strict();

export const omoHybridRoleSettingsSchema = z.object({
  version: z.literal(1),
  roles: z.record(z.string().min(1).max(60), savedSelectionSchema),
}).strict();

export const OMO_HYBRID_ROLE_IDS = [
  'orchestrator',
  'architect',
  'coder',
  'debugger',
  'reviewer',
  'critical-review',
  'utility',
  'explore',
] as const;

export const OMO_HYBRID_AGENT_IDS = new Set<string>([
  'hybrid',
  'plan',
  'build',
  'debug',
  'review',
  'critical-review',
  'quick-fix',
  'explore',
]);
