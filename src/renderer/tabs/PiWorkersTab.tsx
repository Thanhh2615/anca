import React, { useCallback, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, RefreshCw, Workflow } from 'lucide-react';
import type { PiWorkerConfig, PiWorkerDashboard, PiWorkerRole, PiWorkerRunDetail, PiWorkerRunSummary } from '../../shared/pi-workers';
import { ModelTrialsPanel } from '../components/ModelTrialsPanel';
import { PiWorkflowGraph } from '../components/PiWorkflowGraph';

const roleLabels: Record<PiWorkerRole, string> = { coder: 'Coder', debugger: 'Debugger', explorer: 'Explorer' };
const field = 'w-full rounded-lg border border-canvas-border bg-canvas-subtle px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-brand-400 disabled:opacity-50';
const formatDuration = (seconds: number | null | undefined): string => seconds == null || !Number.isFinite(seconds)
  ? 'Chưa rõ' : seconds < 60 ? `${Math.floor(seconds)} giây` : `${Math.floor(seconds / 60)} phút ${Math.floor(seconds % 60)} giây`;
const formatTokens = (run: PiWorkerRunSummary): string => run.tokens
  ? `${run.tokens.total.toLocaleString('vi-VN')} token · vào ${run.tokens.input.toLocaleString('vi-VN')} · ra ${run.tokens.output.toLocaleString('vi-VN')}`
  : 'Token: chưa có dữ liệu';
const statusLabels: Record<string, string> = {
  running: 'Đang chạy', completed: 'Đã trả kết quả', failed: 'Thất bại', timeout: 'Hết thời gian',
  interrupted: 'Bị gián đoạn', unknown: 'Không rõ trạng thái',
};

function runningDuration(run: PiWorkerRunSummary): number | null {
  if (run.status !== 'running') return run.durationSeconds;
  const started = Date.parse(run.startedAt);
  return Number.isFinite(started) ? Math.max(0, (Date.now() - started) / 1000) : null;
}

export const PiWorkersTab: React.FC = () => {
  const [view, setView] = useState('workflow');
  const [workflowId, setWorkflowId] = useState('');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<PiWorkerDashboard | null>(null);
  const [detail, setDetail] = useState<PiWorkerRunDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<PiWorkerConfig | null>(null);
  const dirty = useRef(false);
  const request = useRef(0);
  const detailRequest = useRef(0);
  const savingRef = useRef(false);
  const selectedId = useRef<string | null>(null);
  const selectedWorkflow = useRef('');
  const refreshFn = useRef<() => void>(() => {});
  const mounted = useRef(false);
  const polling = useRef<number | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (!mounted.current || inFlight.current) return;
    inFlight.current = true;
    const sequence = ++request.current;
    setRefreshing(true);
    try {
      const next = await window.electronAPI.getPiWorkerDashboard({ limit: 20 });
      if (sequence !== request.current) return;
      setDashboard(next);
      const currentWorkflow = next.runs.some(run => run.workflowId === selectedWorkflow.current)
        ? selectedWorkflow.current : next.runs[0]?.workflowId ?? '';
      selectedWorkflow.current = currentWorkflow;
      setWorkflowId(currentWorkflow);
      if (!dirty.current && !savingRef.current) setDraft(next.config);
      setError('');
      if (selectedId.current && !next.runs.some(run => run.id === selectedId.current && run.workflowId === currentWorkflow)) {
        selectedId.current = null; setSelectedRunId(null);
        setDetail(null);
        setLoadingDetail(false);
        detailRequest.current += 1;
      }
      const activeId = selectedId.current;
      if (activeId) {
        const detailSequence = ++detailRequest.current;
        const updated = await window.electronAPI.getPiWorkerRun(activeId);
        if (sequence === request.current && detailSequence === detailRequest.current && activeId === selectedId.current) {
          setDetail(updated); setLoadingDetail(false);
        }
      }
    } catch {
      if (sequence === request.current) { setError('Không tải được trạng thái Pi Workers.'); setLoadingDetail(false); }
    } finally {
      inFlight.current = false;
      if (sequence === request.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);
  refreshFn.current = () => { void refresh(); };

  const attachPolling = useCallback((node: HTMLDivElement | null) => {
    if (polling.current !== null) window.clearInterval(polling.current);
    polling.current = null;
    mounted.current = node !== null;
    if (!node) {
      request.current += 1;
      detailRequest.current += 1;
      return;
    }
    refreshFn.current();
    polling.current = window.setInterval(() => refreshFn.current(), 2000);
  }, []);

  const groups = useMemo(() => {
    const map = new Map<string, PiWorkerRunSummary[]>();
    for (const run of dashboard?.runs ?? []) map.set(run.workflowId, [...(map.get(run.workflowId) ?? []), run]);
    return [...map.values()];
  }, [dashboard]);

  const selectRun = useCallback(async (run: PiWorkerRunSummary) => {
    selectedId.current = run.id; setSelectedRunId(run.id);
    setDetail(null);
    setLoadingDetail(true);
    const sequence = ++detailRequest.current;
    try {
      const result = await window.electronAPI.getPiWorkerRun(run.id);
      if (sequence === detailRequest.current && selectedId.current === run.id) setDetail(result);
    } catch {
      if (sequence === detailRequest.current) setNotice('Không tải được kết quả lượt chạy.');
    } finally {
      if (mounted.current && sequence === detailRequest.current) setLoadingDetail(false);
    }
  }, []);

  const updateRole = (role: PiWorkerRole, key: 'model' | 'thinking', value: string) => {
    if (!draft) return;
    dirty.current = true;
    setNotice('');
    setDraft({ ...draft, roles: { ...draft.roles, [role]: { ...draft.roles[role], [key]: value } } });
  };

  const save = async () => {
    if (!draft || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setNotice('');
    try {
      const saved = await window.electronAPI.savePiWorkerConfig(draft);
      if (!mounted.current) return;
      setDraft(saved);
      dirty.current = false;
      setDashboard(previous => previous ? { ...previous, config: saved } : previous);
      setNotice('Đã áp dụng cho lượt chạy mới.');
    } catch (saveError) {
      setNotice(saveError instanceof Error && /revision/i.test(saveError.message)
        ? 'Cấu hình đã được thay đổi ở nơi khác. Làm mới rồi kiểm tra lại.' : 'Không lưu được cấu hình Pi Workers.');
    } finally { savingRef.current = false; if (mounted.current) setSaving(false); }
  };

  const activeGroup = groups.find(group => group[0].workflowId === workflowId) ?? groups[0] ?? [];
  const runs = dashboard?.runs ?? [];
  const models = dashboard?.models ?? [];
  const selected = (role: PiWorkerRole): string => draft?.roles[role].model ?? '';
  const modelChoice = (id: string) => models.find(model => model.id === id);

  return <div ref={attachPolling} className="space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-borderSubtle pb-2">
      <div className="flex items-center gap-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-md border border-canvas-border bg-canvas-panel text-slate-300"><Workflow className="h-4 w-4" /></div>
        <div><h2 className="text-sm font-semibold text-white">Pi Workers</h2><p className="text-[11px] text-slate-500">Theo dõi tiến độ và thay đổi model của worker.</p></div>
      </div>
      <button type="button" onClick={() => refreshFn.current()} disabled={refreshing} className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-border bg-canvas-card px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-600 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />Làm mới</button>
    </header>

    {error && <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-2.5 text-xs text-rose-300">{error}</div>}
    {notice && <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs text-amber-200">{notice}</div>}
    {dashboard?.warnings.map((warning, index) => <div key={index} role="status" className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs text-amber-200"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{warning}</div>)}

    <nav aria-label="Mục Pi Workers" className="flex gap-1 border-b border-canvas-borderSubtle pb-2">
      {[['workflow', 'Workflow'], ['models', 'Model worker'], ['trials', 'Kiểm thử model']].map(([id, label]) => <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => setView(id)} className={`rounded-lg px-4 py-2 text-xs font-medium ${view === id ? 'bg-brand-500/15 text-brand-300' : 'text-slate-400 hover:bg-canvas-card'}`}>{label}</button>)}
    </nav>
    <div hidden={view !== 'trials'}><ModelTrialsPanel models={models} /></div>
    <div hidden={view !== 'models'}>
    <details open className="rounded-xl border border-canvas-border bg-canvas-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-xs font-medium text-slate-200"><ChevronDown className="h-4 w-4 text-slate-400" />Model và effort cho lượt chạy mới</summary>
      <div className="space-y-3 border-t border-canvas-border p-3">
        <div className="grid gap-3 md:grid-cols-3">
          {(['coder', 'debugger', 'explorer'] as const).map(role => <section key={role} className="space-y-2 rounded-lg border border-canvas-border bg-canvas-bg/40 p-3">
            <h3 className="text-xs font-semibold text-slate-200">{roleLabels[role]}</h3>
            <label className="block text-[10px] text-slate-400">Model hoặc combo<select className={`${field} mt-1`} aria-label={`Model ${role}`} value={selected(role)} disabled={saving || loading || !draft} onChange={event => updateRole(role, 'model', event.target.value)}>
              {models.length === 0 && <option value={selected(role)}>{selected(role) || 'Chưa có model'}</option>}
              {models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
              {selected(role) && !modelChoice(selected(role)) && <option value={selected(role)}>{selected(role)} · chưa đăng ký</option>}
            </select></label>
            <label className="block text-[10px] text-slate-400">Mức suy luận<select className={`${field} mt-1`} aria-label={`Thinking ${role}`} value={draft?.roles[role].thinking ?? 'low'} disabled={saving || loading || !draft} onChange={event => updateRole(role, 'thinking', event.target.value)}>{['low', 'medium', 'high'].map(value => <option key={value}>{value}</option>)}</select></label>
          </section>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-canvas-border pt-3">
          <p className="text-[10px] text-slate-500">Cấu hình chỉ đổi lượt gọi tương lai; lượt đã chạy giữ nguyên model.</p>
          <button type="button" disabled={saving || !dirty.current} onClick={() => { dirty.current = false; setDraft(dashboard?.config ?? null); setNotice(''); }} className="rounded-lg border border-canvas-border px-3 py-2 text-xs text-slate-300 disabled:opacity-50">Bỏ thay đổi</button>
          <button type="button" onClick={() => void save()} disabled={saving || loading || !dirty.current || !draft} className="rounded-lg bg-brand-500 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Đang lưu…' : 'Áp dụng cho lượt chạy mới'}</button>
        </div>
      </div>
    </details>

    </div>
    <div hidden={view !== 'workflow'} className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        {[['Đang chạy', runs.filter(run => run.status === 'running').length], ['Đã trả kết quả', runs.filter(run => run.status === 'completed').length], ['Cần kiểm tra', runs.filter(run => !['running', 'completed'].includes(run.status)).length]].map(([label, count]) => <div key={label} className="rounded-xl border border-canvas-border bg-canvas-card px-4 py-3"><p className="text-[11px] text-slate-400">{label}</p><p className="mt-1 text-xl font-semibold text-slate-100">{count}</p></div>)}
      </div>
      <section className="space-y-3 rounded-xl border border-canvas-border bg-canvas-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-100">Sơ đồ workflow</h3><p className="mt-1 text-[11px] text-slate-500">Chọn worker để xem kết quả và công cụ đã gọi.</p></div>
          <select aria-label="Workflow đang xem" className={`${field} max-w-sm`} value={activeGroup[0]?.workflowId ?? ''} onChange={event => { selectedWorkflow.current = event.target.value; setWorkflowId(event.target.value); selectedId.current = null; setSelectedRunId(null); setDetail(null); setLoadingDetail(false); detailRequest.current += 1; }}>
            {groups.length === 0 && <option value="">Chưa có workflow</option>}
            {groups.map(group => <option key={group[0].workflowId} value={group[0].workflowId}>{group[0].title} · {group.length} lượt</option>)}
          </select>
        </div>
        {loading && !dashboard ? <p role="status" className="py-8 text-center text-xs text-slate-400">Đang tải workflow…</p> : <PiWorkflowGraph runs={activeGroup} selectedId={selectedRunId} onSelect={run => void selectRun(run)} />}
        <p className="text-[10px] text-slate-500">Đường nối theo lần giao thực tế. Đã trả kết quả chưa có nghĩa đã được Codex nghiệm thu.</p>
      </section>
    {selectedRunId && <section className="rounded-xl border border-canvas-border bg-canvas-card p-3">
      {detail ? <><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-xs font-semibold text-slate-100">{detail.title}</h3><p className="mt-1 text-[10px] text-slate-400">{roleLabels[detail.role]} · {detail.model} ({detail.thinking}) · {statusLabels[detail.status] ?? statusLabels.unknown}</p></div><p className="text-[10px] text-slate-400">{formatDuration(runningDuration(detail))} · {formatTokens(detail)}</p></div>
        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-slate-300">{detail.summary ? `${detail.summary.slice(0, 220)}${detail.summary.length > 220 ? '…' : ''}` : detail.error || 'Chưa có kết quả.'}</p>
        {detail.summary.length > 220 && <details className="mt-2"><summary className="cursor-pointer text-[11px] text-brand-300">Xem toàn bộ kết quả</summary><p className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-slate-400">{detail.summary}</p></details>}
        {detail.error && detail.summary && <p className="mt-1 whitespace-pre-wrap break-words text-[11px] text-rose-300">{detail.error}</p>}
        <details className="mt-3 border-t border-canvas-border pt-2"><summary className="cursor-pointer text-xs font-medium text-slate-300">Các công cụ đã gọi <span className="text-slate-500">({detail.tools.length})</span></summary>
          <ul className="mt-2 space-y-2">{detail.tools.map(tool => <li key={tool.id} className="rounded-lg border border-canvas-borderSubtle bg-canvas-bg/50 p-2"><div className="flex justify-between gap-2 text-[10px]"><span className="font-medium text-slate-200">{tool.name}</span><span className="text-slate-500">{tool.status === 'running' ? 'Đang chạy' : tool.status === 'failed' ? 'Thất bại' : 'Hoàn tất'}{tool.durationSeconds == null ? '' : ` · ${formatDuration(tool.durationSeconds)}`}</span></div>{tool.detail && <p className="mt-1 whitespace-pre-wrap break-words text-[10px] leading-4 text-slate-400">{tool.detail}</p>}</li>)}{detail.tools.length === 0 && <li className="text-[10px] text-slate-500">Chưa ghi nhận công cụ.</li>}</ul>
        </details><p className="mt-2 text-[10px] text-slate-500">Đã trả kết quả không có nghĩa Codex đã chấp nhận.</p>
      </> : <p className="text-xs text-slate-400">{loadingDetail ? 'Đang tải kết quả lượt chạy…' : 'Chưa đọc được bản ghi lượt chạy. Bấm Làm mới để thử lại.'}</p>}
    </section>}
    </div>
  </div>;
};
