import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type {
  OmoHybridAgent,
  OmoHybridEffectiveRoute,
  OmoHybridProject,
  OmoHybridSavedRoute,
  OmoHybridSession,
  OmoHybridSessionInspection,
  OmoHybridSnapshot,
} from '../shared/omo-hybrid';
import {
  OMO_HYBRID_AGENT_IDS,
  OMO_HYBRID_PROTOCOL_VERSION,
  OMO_HYBRID_ROLE_IDS,
  omoHybridAgentsResponseSchema,
  omoHybridPluginsResponseSchema,
  omoHybridProjectsSchema,
  omoHybridRoleSettingsSchema,
  omoHybridRpcInspectResponseSchema,
  omoHybridServerInfoSchema,
  omoHybridSessionsResponseSchema,
} from '../shared/omo-hybrid';
import {
  defaultRegistrationPath,
  loadServiceRegistration,
  requestOpenCode,
  type OpenCodeFailureState,
  type OpenCodeServiceRegistration,
} from './opencode-client';

const PROJECT_LIMIT = 50;
const SESSION_LIMIT = 20;
const SAVED_ROUTE_LIMIT = 20;
const EFFECTIVE_ROUTE_LIMIT = 20;
const AGENT_LIMIT = 20;
const OWNED_FIXTURE_ROOT = join(homedir(), '.config', 'opencode', 'workflows', 'hybrid', '.control', 'jobs', 'fixtures').replace(/\\/g, '/').toLowerCase() + '/';

const ROLE_ORDER = new Map<string, number>(OMO_HYBRID_ROLE_IDS.map((role, index) => [role, index]));
const AGENT_ORDER = new Map<string, number>(['hybrid', 'plan', 'build', 'debug', 'review', 'critical-review', 'quick-fix', 'explore'].map((id, index) => [id, index]));

export interface OmoHybridSnapshotOptions {
  projectId?: string;
  sessionId?: string;
  registrationPath?: string;
  roleSettingsPath?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export function defaultRoleSettingsPath(homeDirectory = homedir()): string {
  return join(homeDirectory, '.config', 'opencode', 'workflows', 'hybrid', 'role-settings.json');
}

function emptySnapshot(fetchedAt: number, state: OmoHybridSnapshot['opencode']['state'], reason?: string): OmoHybridSnapshot {
  return {
    protocolVersion: OMO_HYBRID_PROTOCOL_VERSION,
    fetchedAt,
    opencode: { state, reason },
    projects: [],
    sessions: [],
    agents: [],
    savedRoutes: [],
    effectiveRoutes: [],
    hybridPlugin: { present: false, serverFeature: false, rpc: 'not-registered' },
    observations: [],
  };
}

function observationForFailure(state: OpenCodeFailureState, reason: string): string[] {
  return [reason, state === 'unauthorized'
    ? 'Kiểm tra OpenCode Desktop đang chạy và service registration còn hiệu lực.'
    : 'Không có dữ liệu runtime; các giá trị bên dưới chỉ là cấu hình đã lưu.'];
}

function projectFrom(raw: { id: string; canonical: string; vcs?: string; time: { active: number } }): OmoHybridProject {
  return { id: raw.id, canonical: raw.canonical, vcs: raw.vcs, activeAt: raw.time.active };
}

function agentFrom(raw: { id: string; mode: string; model: { providerID: string; id: string; variant?: string }; steps?: number; hidden?: boolean }): OmoHybridAgent {
  return { id: raw.id, mode: raw.mode, model: raw.model, steps: raw.steps, hidden: raw.hidden ?? false };
}

function sessionFrom(raw: { id: string; title?: string; agent: string; model: { providerID: string; id: string; variant?: string }; time: { updated: number } }): OmoHybridSession {
  return { id: raw.id, title: raw.title?.trim() || '(không có tiêu đề)', agent: raw.agent, model: raw.model, updatedAt: raw.time.updated };
}

function compareByOrder(order: Map<string, number>, left: string, right: string): number {
  return (order.get(left) ?? Number.MAX_SAFE_INTEGER) - (order.get(right) ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right);
}

function sortEffectiveRoutes(routes: OmoHybridEffectiveRoute[]): OmoHybridEffectiveRoute[] {
  return [...routes]
    .sort((left, right) => compareByOrder(ROLE_ORDER, left.role, right.role))
    .slice(0, EFFECTIVE_ROUTE_LIMIT);
}

interface HybridInspection {
  state: 'registered' | 'error';
  routes: OmoHybridEffectiveRoute[];
  session?: OmoHybridSessionInspection;
  reason?: string;
}

async function inspectHybridRoutes(
  registration: OpenCodeServiceRegistration,
  sessionId: string | undefined,
  fetchImpl?: typeof fetch,
): Promise<HybridInspection> {
  const result = await requestOpenCode(
    registration,
    '/api/rpc/omo-hybrid/inspect',
    omoHybridRpcInspectResponseSchema,
    {
      fetchImpl,
      method: 'POST',
      body: { input: sessionId ? { sessionID: sessionId } : {} },
    },
  );
  if (!result.ok) return { state: 'error', routes: [], reason: result.reason };
  const output = result.data.output;
  return {
    state: 'registered',
    routes: sortEffectiveRoutes(output.globalRoutes),
    session: output.session
      ? {
        ...output.session,
        overrides: sortEffectiveRoutes(output.session.overrides),
        routes: sortEffectiveRoutes(output.session.routes),
      }
      : undefined,
  };
}

export async function readSavedRoleRoutes(
  roleSettingsPath = defaultRoleSettingsPath(),
): Promise<{ routes: OmoHybridSavedRoute[]; observation?: string }> {
  let raw: string;
  try {
    raw = await readFile(roleSettingsPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { routes: [], observation: 'Chưa có role-settings.json; các role đang dùng mặc định của resolver.' };
    }
    return { routes: [], observation: 'Không đọc được role-settings.json; bỏ qua giá trị đã lưu.' };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { routes: [], observation: 'role-settings.json không phải JSON hợp lệ; bỏ qua giá trị đã lưu.' };
  }
  const parsed = omoHybridRoleSettingsSchema.safeParse(value);
  if (!parsed.success) {
    return { routes: [], observation: 'role-settings.json không tương thích; bỏ qua giá trị đã lưu.' };
  }
  const routes = Object.entries(parsed.data.roles)
    .map(([role, selection]): OmoHybridSavedRoute => ({
      role,
      backend: selection.backend,
      model: selection.model,
      effort: selection.effort,
      provenance: 'saved-not-effective',
    }))
    .sort((left, right) => compareByOrder(ROLE_ORDER, left.role, right.role))
    .slice(0, SAVED_ROUTE_LIMIT);
  return { routes };
}

async function loadAgents(
  registration: OpenCodeServiceRegistration,
  directory: string,
  fetchImpl?: typeof fetch,
): Promise<{ agents: OmoHybridAgent[]; observation?: string }> {
  const result = await requestOpenCode(
    registration,
    `/api/agent?directory=${encodeURIComponent(directory)}`,
    omoHybridAgentsResponseSchema,
    { fetchImpl },
  );
  if (!result.ok) return { agents: [], observation: `${result.reason} Không đọc được agent tại project đã chọn.` };
  const agents = result.data.data
    .filter((agent) => OMO_HYBRID_AGENT_IDS.has(agent.id))
    .map(agentFrom)
    .sort((left, right) => compareByOrder(AGENT_ORDER, left.id, right.id))
    .slice(0, AGENT_LIMIT);
  return { agents };
}

async function loadSessions(
  registration: OpenCodeServiceRegistration,
  directory: string,
  fetchImpl?: typeof fetch,
): Promise<{ sessions: OmoHybridSession[]; observation?: string }> {
  const result = await requestOpenCode(
    registration,
    `/api/session?directory=${encodeURIComponent(directory)}&limit=${SESSION_LIMIT}`,
    omoHybridSessionsResponseSchema,
    { fetchImpl },
  );
  if (!result.ok) return { sessions: [], observation: `${result.reason} Không đọc được session tại project đã chọn.` };
  const sessions = result.data.data
    .map(sessionFrom)
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, SESSION_LIMIT);
  return { sessions };
}

export async function getOmoHybridReadOnlySnapshot(options: OmoHybridSnapshotOptions = {}): Promise<OmoHybridSnapshot> {
  const fetchedAt = (options.now ?? Date.now)();
  const registration = await loadServiceRegistration(options.registrationPath ?? defaultRegistrationPath());
  if (!registration.ok) return { ...emptySnapshot(fetchedAt, registration.state, registration.reason), observations: observationForFailure(registration.state, registration.reason) };

  const info = await requestOpenCode(registration.data, '/api/info', omoHybridServerInfoSchema, { fetchImpl: options.fetchImpl });
  if (!info.ok) return { ...emptySnapshot(fetchedAt, info.state, info.reason), observations: observationForFailure(info.state, info.reason) };

  const observations: string[] = [];
  const [projectsResult, pluginsResult] = await Promise.all([
    requestOpenCode(registration.data, '/api/project', omoHybridProjectsSchema, { fetchImpl: options.fetchImpl }),
    requestOpenCode(registration.data, '/api/plugin', omoHybridPluginsResponseSchema, { fetchImpl: options.fetchImpl }),
  ]);

  const projects = projectsResult.ok
    ? projectsResult.data.filter(project => !project.canonical.replace(/\\/g, '/').toLowerCase().startsWith(OWNED_FIXTURE_ROOT)).map(projectFrom).sort((left, right) => right.activeAt - left.activeAt).slice(0, PROJECT_LIMIT)
    : [];
  if (!projectsResult.ok) observations.push(`${projectsResult.reason} Không có danh sách project.`);

  const hybridPlugin = pluginsResult.ok
    ? pluginsResult.data.data.find((plugin) => plugin.id === 'omo-hybrid')
    : undefined;
  if (!pluginsResult.ok) observations.push(`${pluginsResult.reason} Không đọc được danh sách plugin.`);

  const selected = options.projectId
    ? projects.find((project) => project.id === options.projectId)
    : projects[0];
  if (options.projectId && !selected) observations.push('Project đã chọn không còn trong danh sách; hãy chọn lại.');
  if (!selected) observations.push('OpenCode chưa có project nào để đọc session/agent.');

  const [agents, sessions, saved] = await Promise.all([
    selected ? loadAgents(registration.data, selected.canonical, options.fetchImpl) : Promise.resolve<{ agents: OmoHybridAgent[]; observation?: string }>({ agents: [] }),
    selected ? loadSessions(registration.data, selected.canonical, options.fetchImpl) : Promise.resolve<{ sessions: OmoHybridSession[]; observation?: string }>({ sessions: [] }),
    readSavedRoleRoutes(options.roleSettingsPath ?? defaultRoleSettingsPath()),
  ]);
  if (agents.observation) observations.push(agents.observation);
  if (sessions.observation) observations.push(sessions.observation);
  if (saved.observation) observations.push(saved.observation);

  const selectedSession = options.sessionId
    ? sessions.sessions.find((session) => session.id === options.sessionId)
    : sessions.sessions[0];
  if (options.sessionId && !selectedSession) observations.push('Session đã chọn không còn trong danh sách; hãy chọn lại.');

  const inspection = await inspectHybridRoutes(registration.data, selectedSession?.id, options.fetchImpl);
  const effectiveRoutes = inspection.routes;
  let sessionInspection = selectedSession ? inspection.session : undefined;
  const rpcState = inspection.state;
  const rpcReason = inspection.reason;
  observations.push(inspection.state === 'registered'
    ? 'Route hiệu lực được đọc từ RPC inspect read-only của plugin omo-hybrid.'
    : `${inspection.reason ?? 'RPC inspect không khả dụng.'} Chưa thể xác nhận route hiệu lực.`);
  if (pluginsResult.ok && !hybridPlugin && inspection.state !== 'registered') {
    observations.push('Không thấy plugin omo-hybrid trong danh sách plugin đang hoạt động.');
  }
  if (selectedSession && inspection.state === 'registered' && !inspection.session) {
    observations.push('RPC inspect không trả về dữ liệu cho session đã chọn; chỉ hiển thị route toàn cục.');
  }
  if (selectedSession && inspection.session && inspection.session.id !== selectedSession.id) {
    sessionInspection = undefined;
    observations.push('RPC inspect trả về session khác với session đã chọn; bỏ qua override phiên.');
  }

  observations.push('OmO Native và OmniRoute chưa được kiểm tra trong slice read-only này.');
  observations.push('Agent model bên dưới là default của OpenCode, không phải route resolver chọn cho phase.');

  return {
    protocolVersion: OMO_HYBRID_PROTOCOL_VERSION,
    fetchedAt,
    opencode: {
      state: 'connected',
      version: info.data.version,
      pid: info.data.pid,
      defaultDirectory: selected?.canonical,
    },
    projects,
    selectedProjectId: selected?.id,
    sessions: sessions.sessions,
    selectedSessionId: selectedSession?.id,
    agents: agents.agents,
    savedRoutes: saved.routes,
    effectiveRoutes,
    sessionInspection,
    hybridPlugin: {
      present: Boolean(hybridPlugin) || rpcState === 'registered',
      serverFeature: hybridPlugin?.features?.server === true,
      rpc: rpcState,
      rpcReason,
    },
    observations,
  };
}
