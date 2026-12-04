export type PiWorkerRole = 'coder' | 'debugger' | 'explorer';
export type PiWorkerThinking = 'low' | 'medium' | 'high';
export type PiWorkerStatus = 'running' | 'completed' | 'failed' | 'timeout' | 'interrupted' | 'unknown';

export interface PiWorkerRoleConfig {
  model: string;
  thinking: PiWorkerThinking;
}

export interface PiWorkerConfig {
  version: 1;
  revision: number;
  roles: Record<PiWorkerRole, PiWorkerRoleConfig>;
}

export interface PiWorkerModel {
  id: string;
  name: string;
}

export interface PiWorkerTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

export interface PiWorkerTool {
  id: string;
  name: string;
  detail: string;
  status: 'running' | 'completed' | 'failed';
  durationSeconds: number | null;
}

export interface PiWorkerRunSummary {
  id: string;
  workflowId: string;
  parentId: string | null;
  title: string;
  role: PiWorkerRole;
  model: string;
  thinking: PiWorkerThinking;
  status: PiWorkerStatus;
  startedAt: string;
  finishedAt: string | null;
  durationSeconds: number | null;
  tokens: PiWorkerTokens | null;
}

export interface PiWorkerRunDetail extends PiWorkerRunSummary {
  tools: PiWorkerTool[];
  summary: string;
  error: string | null;
}

export interface PiWorkerDashboard {
  config: PiWorkerConfig;
  models: PiWorkerModel[];
  runs: PiWorkerRunSummary[];
  warnings: string[];
}
