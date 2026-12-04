import React, { useCallback, useEffect, useRef, useState } from 'react';
import { OmoHybridControlPanel } from './OmoHybridControlPanel';
import { AlertTriangle, Cpu, Eye, PlugZap, RefreshCw, ServerCog, Settings2 } from 'lucide-react';
import type {
  OmoHybridAgent,
  OmoHybridEffectiveRoute,
  OmoHybridModelRef,
  OmoHybridRouteSource,
  OmoHybridSavedRoute,
  OmoHybridSession,
  OmoHybridSnapshot,
} from '../../shared/omo-hybrid';

const modelLabel = (model: OmoHybridModelRef): string =>
  `${model.providerID}/${model.id}${model.variant && model.variant !== 'default' ? `#${model.variant}` : ''}`;

const timeLabel = (value: number): string => new Date(value).toLocaleString('vi-VN');

const isSnapshot = (value: unknown): value is OmoHybridSnapshot => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<OmoHybridSnapshot>;
  return candidate.protocolVersion === 1
    && Boolean(candidate.opencode)
    && Array.isArray(candidate.projects)
    && Array.isArray(candidate.sessions)
    && Array.isArray(candidate.agents)
    && Array.isArray(candidate.savedRoutes)
    && Array.isArray(candidate.effectiveRoutes);
};

interface StatusChipProps {
  label: string;
  value: string;
  detail: string;
  tone: 'ok' | 'warn' | 'idle';
  icon: React.ReactNode;
}

const toneClass: Record<StatusChipProps['tone'], string> = {
  ok: 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300',
  warn: 'border-amber-500/30 bg-amber-500/5 text-amber-300',
  idle: 'border-canvas-border bg-canvas-subtle text-slate-400',
};

const StatusChip: React.FC<StatusChipProps> = ({ label, value, detail, tone, icon }) => (
  <div title={detail} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-2.5 py-2 ${toneClass[tone]}`}>
    <div className="flex items-center gap-2 text-[11px] opacity-80">
      {icon}
      <span>{label}</span>
    </div>
    <p className="text-[11px] font-medium text-slate-100">{value}</p>
    {tone === 'warn' && <p className="w-full text-[10px] text-slate-400">{detail}</p>}
  </div>
);

const SessionsTable: React.FC<{ sessions: OmoHybridSession[] }> = ({ sessions }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-[11px]">
      <thead className="text-slate-500">
        <tr className="border-b border-canvas-border">
          <th className="py-2 pr-3 font-medium">Phiên</th>
          <th className="py-2 pr-3 font-medium">Agent</th>
          <th className="py-2 pr-3 font-medium">Model</th>
          <th className="py-2 font-medium">Cập nhật</th>
        </tr>
      </thead>
      <tbody>
        {sessions.map((session) => (
          <tr key={session.id} className="border-b border-canvas-borderSubtle/60 last:border-0">
            <td className="py-2 pr-3 max-w-[280px]">
              <p className="truncate text-slate-200" title={session.title}>{session.title}</p>
              <p className="mt-0.5 font-mono text-[10px] text-slate-500" title={session.id}>
                {session.id.slice(0, 12)}…{session.id.slice(-6)}
              </p>
            </td>
            <td className="py-2 pr-3 text-slate-300">{session.agent}</td>
            <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">{modelLabel(session.model)}</td>
            <td className="py-2 text-slate-400">{timeLabel(session.updatedAt)}</td>
          </tr>
        ))}
        {sessions.length === 0 && (
          <tr><td colSpan={4} className="py-6 text-center text-slate-500">Chưa có phiên nào tại project đã chọn.</td></tr>
        )}
      </tbody>
    </table>
  </div>
);

const AgentsTable: React.FC<{ agents: OmoHybridAgent[] }> = ({ agents }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-[11px]">
      <thead className="text-slate-500">
        <tr className="border-b border-canvas-border">
          <th className="py-2 pr-3 font-medium">Agent</th>
          <th className="py-2 pr-3 font-medium">Mode</th>
          <th className="py-2 pr-3 font-medium">Model default</th>
          <th className="py-2 font-medium">Steps</th>
        </tr>
      </thead>
      <tbody>
        {agents.map((agent) => (
          <tr key={agent.id} className="border-b border-canvas-borderSubtle/60 last:border-0">
            <td className="py-2 pr-3 text-slate-200">
              {agent.id}
              {agent.hidden && <span className="ml-2 text-[9px] text-slate-500">hidden</span>}
            </td>
            <td className="py-2 pr-3 text-slate-400">{agent.mode}</td>
            <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">{modelLabel(agent.model)}</td>
            <td className="py-2 text-slate-400">{agent.steps ?? '—'}</td>
          </tr>
        ))}
        {agents.length === 0 && (
          <tr><td colSpan={4} className="py-6 text-center text-slate-500">Không đọc được agent tại project đã chọn.</td></tr>
        )}
      </tbody>
    </table>
  </div>
);

const routeSourceLabel: Record<OmoHybridRouteSource, string> = {
  'session-override': 'Override phiên',
  'global-saved': 'Đã lưu toàn cục',
  default: 'Mặc định resolver',
};

const routeSourceClass: Record<OmoHybridRouteSource, string> = {
  'session-override': 'border-amber-500/30 bg-amber-500/5 text-amber-300',
  'global-saved': 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300',
  default: 'border-canvas-border bg-canvas-subtle text-slate-400',
};

const EffectiveRoutesTable: React.FC<{ routes: OmoHybridEffectiveRoute[]; empty: string }> = ({ routes, empty }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-[11px]">
      <thead className="text-slate-500">
        <tr className="border-b border-canvas-border">
          <th className="py-2 pr-3 font-medium">Role</th>
          <th className="py-2 pr-3 font-medium">Backend</th>
          <th className="py-2 pr-3 font-medium">Model</th>
          <th className="py-2 pr-3 font-medium">Effort</th>
          <th className="py-2 font-medium">Nguồn</th>
        </tr>
      </thead>
      <tbody>
        {routes.map((route) => (
          <tr key={route.role} className="border-b border-canvas-borderSubtle/60 last:border-0">
            <td className="py-2 pr-3 text-slate-200">{route.role}</td>
            <td className="py-2 pr-3 text-slate-400">{route.backend}</td>
            <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">{route.model}</td>
            <td className="py-2 pr-3 text-slate-400">{route.effort}</td>
            <td className="py-2">
              <span className={`rounded border px-1.5 py-0.5 text-[9px] ${routeSourceClass[route.source]}`}>
                {routeSourceLabel[route.source]}
              </span>
            </td>
          </tr>
        ))}
        {routes.length === 0 && (
          <tr><td colSpan={5} className="py-6 text-center text-slate-500">{empty}</td></tr>
        )}
      </tbody>
    </table>
  </div>
);

const SavedRoutesTable: React.FC<{ routes: OmoHybridSavedRoute[] }> = ({ routes }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-[11px]">
      <thead className="text-slate-500">
        <tr className="border-b border-canvas-border">
          <th className="py-2 pr-3 font-medium">Role</th>
          <th className="py-2 pr-3 font-medium">Backend</th>
          <th className="py-2 pr-3 font-medium">Model</th>
          <th className="py-2 pr-3 font-medium">Effort</th>
          <th className="py-2 font-medium">Nguồn</th>
        </tr>
      </thead>
      <tbody>
        {routes.map((route) => (
          <tr key={route.role} className="border-b border-canvas-borderSubtle/60 last:border-0">
            <td className="py-2 pr-3 text-slate-200">{route.role}</td>
            <td className="py-2 pr-3 text-slate-400">{route.backend ?? '—'}</td>
            <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">{route.model ?? '—'}</td>
            <td className="py-2 pr-3 text-slate-400">{route.effort ?? '—'}</td>
            <td className="py-2">
              <span className="rounded border border-canvas-border bg-canvas-subtle px-1.5 py-0.5 text-[9px] text-slate-400">
                Đã lưu — chưa chắc hiệu lực
              </span>
            </td>
          </tr>
        ))}
        {routes.length === 0 && (
          <tr><td colSpan={5} className="py-6 text-center text-slate-500">Chưa có role nào được lưu trong role-settings.json.</td></tr>
        )}
      </tbody>
    </table>
  </div>
);

export const OmoHybridTab: React.FC = () => {
  const [view, setView] = useState<'control' | 'observe'>('control');
  const [dirty, setDirty] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const requestSequence = useRef(0);
  const [snapshot, setSnapshot] = useState<OmoHybridSnapshot | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (projectId?: string, sessionId?: string) => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setError(null);
    try {
      const input = projectId || sessionId
        ? { ...(projectId ? { projectId } : {}), ...(sessionId ? { sessionId } : {}) }
        : undefined;
      const data = await window.electronAPI.getOmoHybridSnapshot(input);
      if (sequence !== requestSequence.current) return;
      if (!isSnapshot(data)) {
        setSnapshot(null);
        setError('Phản hồi IPC không đúng cấu trúc snapshot.');
        return;
      }
      setSnapshot(data);
      setSelectedProjectId(data.selectedProjectId ?? '');
      setSelectedSessionId(data.selectedSessionId ?? '');
    } catch (loadError) {
      if (sequence !== requestSequence.current) return;
      setSnapshot(null);
      setError(loadError instanceof Error ? loadError.message : 'Không đọc được trạng thái Hybrid OmO.');
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const opencode = snapshot?.opencode;
  const connected = opencode?.state === 'connected';
  const plugin = snapshot?.hybridPlugin;
  const rpcRegistered = plugin?.rpc === 'registered';
  const pluginValue = !plugin?.present
    ? 'Không thấy plugin'
    : rpcRegistered
      ? 'Kết nối Hybrid sẵn sàng'
      : plugin.rpc === 'error'
        ? 'RPC inspect lỗi'
        : 'RPC chưa đăng ký';
  const pluginDetail = !plugin?.present
    ? plugin?.rpcReason ?? 'Kiểm tra omo-hybrid trong OpenCode plugins.'
    : rpcRegistered
      ? 'Control v2 được kiểm tra riêng trong bảng quản lý bên dưới.'
      : plugin.rpcReason ?? 'Cần reload OpenCode để plugin đăng ký RPC inspect.';

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-canvas-borderSubtle pb-1">
        <div className="flex items-center space-x-2.5 min-w-0">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <Cpu className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2">Hybrid OmO</h2>
            <p className="text-[11px] text-slate-500">Quản lý vai trò, flow và kiểm thử giữa OpenCode với OmO Native.</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="hidden text-[10px] text-slate-500 sm:inline">{snapshot ? `Cập nhật ${timeLabel(snapshot.fetchedAt)}` : 'Chưa có dữ liệu'}</span>
          <button type="button" onClick={() => void load(selectedProjectId || undefined, selectedSessionId || undefined)} disabled={loading || dirty || controlBusy} className="flex items-center gap-1.5 rounded-lg border border-canvas-border bg-canvas-card px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
          </button>
        </div>
      </header>

      <div className="grid gap-2 sm:grid-cols-2">
        <StatusChip label="OpenCode Desktop" value={connected ? `Đã kết nối${opencode?.version ? ` · ${opencode.version}` : ''}` : error ? 'Lỗi đọc dữ liệu' : 'Chưa kết nối'} detail={connected ? `PID ${opencode?.pid ?? '—'} · local service` : opencode?.reason ?? error ?? 'Đang kiểm tra service.'} tone={connected ? 'ok' : 'warn'} icon={<ServerCog className="h-3.5 w-3.5" />} />
        <StatusChip label="Plugin điều khiển OmO" value={pluginValue} detail={pluginDetail} tone={plugin?.present && rpcRegistered ? 'ok' : 'warn'} icon={<PlugZap className="h-3.5 w-3.5" />} />
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!connected && opencode?.reason && !error && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{opencode.reason}</span>
        </div>
      )}

      <section aria-label="Phạm vi dữ liệu đang xem" className="rounded-xl border border-canvas-border bg-canvas-card p-3.5 shadow-subtle">
        <div className="grid gap-3.5 md:grid-cols-2">
          <label htmlFor="omo-hybrid-project" className="min-w-0 text-xs font-medium text-slate-300">
            Project
            <select
              id="omo-hybrid-project"
              value={selectedProjectId}
              onChange={(event) => {
                const projectId = event.target.value;
                setSelectedProjectId(projectId);
                setSelectedSessionId('');
                void load(projectId || undefined);
              }}
              disabled={loading || dirty || controlBusy || !snapshot?.projects.length}
              className="mt-1.5 w-full rounded-lg border border-canvas-border bg-canvas-subtle px-3 py-2 text-xs text-slate-200 outline-none transition focus:border-brand-400 disabled:opacity-50"
            >
              {!snapshot?.projects.length && <option value="">Chưa có project</option>}
              {snapshot?.projects.map((project) => (
                <option key={project.id} value={project.id}>{project.canonical}</option>
              ))}
            </select>
          </label>
          <label htmlFor="omo-hybrid-session" className="min-w-0 text-xs font-medium text-slate-300">
            Session để kiểm tra route riêng
            <select
              id="omo-hybrid-session"
              value={selectedSessionId}
              onChange={(event) => {
                const sessionId = event.target.value;
                setSelectedSessionId(sessionId);
                void load(selectedProjectId || undefined, sessionId || undefined);
              }}
              disabled={loading || dirty || controlBusy || !snapshot?.sessions.length}
              className="mt-1.5 w-full rounded-lg border border-canvas-border bg-canvas-subtle px-3 py-2 text-xs text-slate-200 outline-none transition focus:border-brand-400 disabled:opacity-50"
            >
              {!snapshot?.sessions.length && <option value="">Chưa có session</option>}
              {snapshot?.sessions.map((session) => (
                <option key={session.id} value={session.id}>{session.title}</option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <nav role="tablist" aria-label="Chế độ Hybrid OmO" className="flex flex-wrap gap-1.5 border-b border-canvas-border pb-2">
        <button type="button" role="tab" aria-selected={view === 'control'} aria-controls="omo-control-view" onClick={() => setView('control')} className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium ${view === 'control' ? 'bg-brand-500/15 text-brand-200' : 'text-slate-400 hover:bg-white/5'}`}><Settings2 className="h-4 w-4" />Điều khiển Hybrid OmO</button>
        <button type="button" role="tab" aria-selected={view === 'observe'} aria-controls="omo-observe-view" onClick={() => setView('observe')} className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium ${view === 'observe' ? 'bg-brand-500/15 text-brand-200' : 'text-slate-400 hover:bg-white/5'}`}><Eye className="h-4 w-4" />Quan sát OpenCode</button>
      </nav>
      <div id="omo-control-view" role="tabpanel" hidden={view !== 'control'}>
        <OmoHybridControlPanel projectId={selectedProjectId} sessionId={selectedSessionId} projectLabel={snapshot?.projects.find(project => project.id === selectedProjectId)?.canonical} sessionLabel={snapshot?.sessions.find(session => session.id === selectedSessionId)?.title} active={view === 'control'} onDirtyChange={setDirty} onBusyChange={setControlBusy} />
      </div>
      {view === 'observe' && <section id="omo-observe-view" role="tabpanel" aria-label="Quan sát OpenCode" className="space-y-3">
          <details className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-3">
            <summary className="cursor-pointer text-xs font-medium text-slate-300">Phiên gần nhất <span className="ml-1 text-slate-500">(tối đa 20)</span></summary>
            <p className="mb-2 mt-2 text-[11px] leading-5 text-slate-500">Model ở đây là model hiện tại của phiên, không nhất thiết là route sẽ được chọn cho phase tiếp theo.</p>
            <SessionsTable sessions={snapshot?.sessions ?? []} />
          </details>

          <details className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-3">
            <summary className="cursor-pointer text-xs font-medium text-slate-300">Route hiệu lực <span className="ml-1 text-slate-500">(resolver)</span></summary>
            <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
              <section className="rounded-xl border border-canvas-border bg-canvas-card p-3">
                <h3 className="text-xs font-semibold text-slate-300">Toàn cục</h3>
                <p className="mb-2 mt-1 text-[11px] leading-5 text-slate-500">Plugin resolver trả về qua RPC inspect.</p>
                <EffectiveRoutesTable routes={snapshot?.effectiveRoutes ?? []} empty={rpcRegistered ? 'Resolver không trả về role nào.' : plugin?.rpcReason ?? 'Cần RPC inspect để xác nhận route hiệu lực.'} />
              </section>
              <section className="rounded-xl border border-canvas-border bg-canvas-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-300">Của phiên đang chọn</h3>
                  {snapshot?.sessionInspection?.phaseRole && <span className="rounded border border-brand-500/30 bg-brand-500/5 px-2 py-0.5 text-[10px] text-brand-300">Phase: {snapshot.sessionInspection.phaseRole}</span>}
                </div>
                <p className="mb-2 mt-1 text-[11px] leading-5 text-slate-500">
                  {snapshot?.sessionInspection ? `${snapshot.sessionInspection.overrides.length} override phiên đang áp dụng.` : 'Chọn session phía trên để kiểm tra route riêng.'}
                </p>
                <EffectiveRoutesTable routes={snapshot?.sessionInspection?.routes ?? []} empty={selectedSessionId ? 'RPC inspect chưa trả về route cho phiên này.' : 'Chưa chọn phiên.'} />
              </section>
            </div>
          </details>

          <details className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-3">
            <summary className="cursor-pointer text-xs font-medium text-slate-300">Agent và route đã lưu</summary>
            <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
              <section className="rounded-xl border border-canvas-border bg-canvas-card p-3">
                <h3 className="text-xs font-semibold text-slate-300">Agent tại project</h3>
                <p className="mb-2 mt-1 text-[11px] leading-5 text-slate-500">Default OpenCode; không nhất thiết là route resolver chọn cho phase.</p>
                <AgentsTable agents={snapshot?.agents ?? []} />
              </section>
              <section className="rounded-xl border border-canvas-border bg-canvas-card p-3">
                <h3 className="text-xs font-semibold text-slate-300">Route global đã lưu</h3>
                <p className="mb-2 mt-1 text-[11px] leading-5 text-slate-500">Giá trị trong role-settings.json; trạng thái lưu chưa chứng minh route đang hiệu lực.</p>
                <SavedRoutesTable routes={snapshot?.savedRoutes ?? []} />
              </section>
            </div>
          </details>

          <details className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-3">
            <summary className="cursor-pointer text-xs font-medium text-slate-300">Giới hạn dữ liệu</summary>
            <ul className="mt-2 space-y-1 text-[11px] leading-5 text-slate-400">
              {(snapshot?.observations ?? ['Chưa tải được snapshot.']).map((observation) => <li key={observation}>{observation}</li>)}
            </ul>
          </details>
      </section>}
    </div>
  );
};
