import { OmoHybridFlowTrace } from './OmoHybridFlowTrace';
import { OmoHybridProjectChecks } from './OmoHybridProjectChecks';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Boxes, Database, History, Play, RefreshCw, RotateCcw, Save, Workflow, SlidersHorizontal, Search, ChevronDown } from 'lucide-react';
import { hybridControlSnapshotSchema, hybridSelectionSchema, type HybridCatalog, type HybridControlSnapshot, type HybridFlow, type HybridOperation, type HybridPatch, type HybridPreview, type HybridSavedSnapshot, type HybridStorage } from '../../shared/omo-hybrid-control';
import type { OmniRouteModel } from '../../shared/types';
import { describeHybridChange, normalizeHybridPatch } from './omoHybridDraft';
import { useToast } from '../components/Toast';
import { OmoHybridRoleCard } from './OmoHybridRoleCard';
import { OmoHybridOperationCard } from './OmoHybridOperationCard';

interface Props { projectId: string; sessionId: string; projectLabel?: string; sessionLabel?: string; active?: boolean; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void; }
type Section = 'roles' | 'flow' | 'checks' | 'history' | 'data';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-canvas-border px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40';
const primaryButton = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-500 px-3.5 py-2 text-xs font-semibold text-white shadow-subtle transition-colors hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-40';
const field = 'w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-xs text-slate-100 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/20';
const MODEL_CLASSIFICATION_STORAGE_KEY = 'anca_omo_hybrid_model_classifications';
type ModelClassification = 'agent' | 'other';

function readModelClassifications(): Record<string, ModelClassification> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(MODEL_CLASSIFICATION_STORAGE_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, ModelClassification] =>
      typeof entry[0] === 'string' && (entry[1] === 'agent' || entry[1] === 'other'),
    ).slice(0, 1000));
  } catch {
    return {};
  }
}

interface ModelClassificationDialogProps {
  model: OmniRouteModel;
  roleTitle: string;
  onClassify: (classification: ModelClassification) => void;
  onCancel: () => void;
}

const ModelClassificationDialog: React.FC<ModelClassificationDialogProps> = ({ model, roleTitle, onClassify, onCancel }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onCancel(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="omo-model-classification-title" className="w-full max-w-md rounded-xl border border-canvas-border bg-canvas-panel p-4 shadow-modal">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="omo-model-classification-title" className="text-sm font-semibold text-white">Phân loại model OmniRoute</h3>
          <p className="mt-1 text-[11px] leading-4 text-slate-400">Model có trong OmniRoute nhưng runtime của vai trò không liệt kê. Chọn loại model trước khi gán cho {roleTitle}; bước này chưa đảm bảo runtime sẽ gọi được model.</p>
        </div>
        <button type="button" className="text-xs text-slate-400 hover:text-white" onClick={onCancel}>Đóng</button>
      </div>
      <div className="mt-3 rounded-lg border border-canvas-border bg-canvas-bg/60 p-3">
        <p className="truncate text-xs font-medium text-slate-200" title={model.name}>{model.name}</p>
        <p className="mt-1 break-all font-mono text-[10px] text-slate-500">{model.fullModel}</p>
      </div>
      <div className="mt-3 grid gap-2">
        <button type="button" className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] p-3 text-left hover:bg-emerald-500/[0.1]" onClick={() => onClassify('agent')}>
          <span className="block text-xs font-medium text-emerald-200">LLM hội thoại / dùng cho agent</span>
          <span className="mt-1 block text-[11px] text-slate-400">Cho phép chọn model này trong các vai trò và gán cho {roleTitle}.</span>
        </button>
        <button type="button" className="rounded-lg border border-canvas-border p-3 text-left hover:bg-white/[0.04]" onClick={() => onClassify('other')}>
          <span className="block text-xs font-medium text-slate-200">Embedding, media hoặc loại khác</span>
          <span className="mt-1 block text-[11px] text-slate-500">Không đưa model này vào lựa chọn agent.</span>
        </button>
      </div>
    </section>
  </div>
);
const roles: Record<string, { title: string; summary: string }> = {
  orchestrator: { title: 'Điều phối', summary: 'Chia việc và chuyển đúng vai trò.' },
  architect: { title: 'Architect / Plan', summary: 'Phân tích yêu cầu và lập hướng triển khai.' },
  coder: { title: 'Coder', summary: 'Thực thi thay đổi bằng OmO Native.' },
  debugger: { title: 'Debugger', summary: 'Tái hiện lỗi và tìm nguyên nhân bằng OmO Native.' },
  beast: { title: 'Beast', summary: 'Vai trò Native chuyên sâu.' },
  'opencode-coder': { title: 'Coder dự phòng', summary: 'Vai trò coder bổ sung trong Native.' },
  reviewer: { title: 'Reviewer', summary: 'Rà soát yêu cầu, lỗi và hồi quy.' },
  'critical-review': { title: 'Critical Reviewer', summary: 'Rà soát sâu các thay đổi rủi ro cao.' },
  utility: { title: 'Utility', summary: 'Tác vụ hỗ trợ ngắn và tiện ích.' },
  'opencode-plan': { title: 'Plan dự phòng', summary: 'Vai trò lập kế hoạch bổ sung.' },
};
const displayStatus: Record<string, string> = {
  queued: 'Đang chờ', running: 'Đang chạy', cancelling: 'Đang xác nhận dừng', cancelled: 'Đã hủy', timedOut: 'Hết thời gian',
  passed: 'Đạt kiểm tra', failed: 'Không đạt', incomplete: 'Chưa đủ bằng chứng', outcomeUnknown: 'Cần đối soát', completed: 'Đã hoàn tất batch',
  accepted: 'Được chấp nhận', acceptedByHuman: 'Chấp nhận thủ công', abandonedByHuman: 'Đã dừng thủ công', awaitingReview: 'Chờ Reviewer',
  awaitingCritical: 'Chờ Critical Review', awaitingEvaluation: 'Chờ kiểm tra độc lập', needsCorrection: 'Cần chỉnh sửa', implementing: 'Đang thực thi',
};
const sections: { id: Section; title: string; icon: React.ReactNode }[] = [
  { id: 'roles', title: 'Vai trò', icon: <Boxes className="h-4 w-4" /> },
  { id: 'flow', title: 'Flow', icon: <Workflow className="h-4 w-4" /> },
  { id: 'checks', title: 'Kiểm thử', icon: <Play className="h-4 w-4" /> },
  { id: 'history', title: 'Lịch sử', icon: <History className="h-4 w-4" /> },
  { id: 'data', title: 'Dữ liệu', icon: <Database className="h-4 w-4" /> },
];

function previewFieldLabel(fieldName: string): string {
  const role = roles[fieldName.replace(/^routes\./, '')];
  if (role) return role.title;
  if (fieldName.toLowerCase().includes('explore')) return 'Hỗ trợ Explore';
  if (fieldName.toLowerCase().includes('policy')) return 'Quy tắc flow';
  if (fieldName.toLowerCase().includes('orchestrator')) return 'Mặc định điều phối';
  return 'Cấu hình vai trò';
}

function formatDuration(milliseconds?: number): string {
  if (milliseconds === undefined) return 'Đang chạy';
  if (milliseconds < 60_000) return `${Math.max(1, Math.round(milliseconds / 1000))} giây`;
  return `${Math.floor(milliseconds / 60_000)} phút ${Math.round((milliseconds % 60_000) / 1000)} giây`;
}

export const OmoHybridControlPanel: React.FC<Props> = ({ projectId, sessionId, projectLabel, sessionLabel, active = true, onDirtyChange, onBusyChange }) => {
  const { showToast } = useToast();
  const notifySuccess = (message: string) => { if (message) showToast(message, 'success'); };
  const notifyFailure = (message: string) => { if (message) showToast(message, 'error'); };
  const [scope, setScope] = useState<'global' | 'session'>('global');
  const [section, setSection] = useState<Section>('roles');
  const [selectedRole, setSelectedRole] = useState('orchestrator');
  const [openRoles, setOpenRoles] = useState<string[]>([]);
  const openedInitialRole = useRef(false);
  const [historyTab, setHistoryTab] = useState<'operations' | 'flows' | 'snapshots'>('operations');
  const [snapshot, setSnapshot] = useState<HybridControlSnapshot | null>(null);
  const [patch, setPatch] = useState<HybridPatch>({});
  const [draftContext, setDraftContext] = useState('');
  const [preview, setPreview] = useState<HybridPreview | null>(null);
  const [catalog, setCatalog] = useState<HybridCatalog | null>(null);
  const [saved, setSaved] = useState<HybridSavedSnapshot[]>([]);
  const [operations, setOperations] = useState<HybridOperation[]>([]);
  const [flows, setFlows] = useState<HybridFlow[]>([]);
  const [expandedFlows, setExpandedFlows] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [deadline, setDeadline] = useState(120);
  const [level, setLevel] = useState<'response' | 'tools' | 'task' | 'flow'>('tools');
  const [baseline, setBaseline] = useState('');
  const [candidate, setCandidate] = useState('');
  const [budgetConfirmed, setBudgetConfirmed] = useState(false);
  const [decisionReason, setDecisionReason] = useState('');
  const [storage, setStorage] = useState<HybridStorage | null>(null);
  const [omniRouteModels, setOmniRouteModels] = useState<OmniRouteModel[]>([]);
  const [modelClassifications, setModelClassifications] = useState<Record<string, ModelClassification>>(readModelClassifications);
  const [pendingModelClassification, setPendingModelClassification] = useState<{ role: string; model: OmniRouteModel } | null>(null);
  const [manualModelRole, setManualModelRole] = useState('');
  const target = useMemo(() => scope === 'session' ? { scope, sessionID: sessionId } : { scope }, [scope, sessionId]);
  const common = useMemo(() => ({ projectId, sessionId }), [projectId, sessionId]);
  const currentContext = `${projectId}|${sessionId}|${scope}`;
  const valid = Boolean(projectId && sessionId);
  const selectedRoute = snapshot?.routes.find(route => route.role === selectedRole) ?? snapshot?.routes[0];
  const dirtyCount = (patch.routes?.length ?? 0) + Object.keys(patch.policy ?? {}).length + Number(Boolean(patch.explore)) + Number(Boolean(patch.syncInitialOrchestrator));
  const draftMatchesContext = !dirtyCount || draftContext === currentContext;
  useEffect(() => { onDirtyChange?.(dirtyCount > 0); }, [dirtyCount, onDirtyChange]);
  const running = operations.some(operation => ['queued', 'running', 'cancelling'].includes(operation.status)) || flows.some(flow => ['implementing', 'awaitingReview', 'awaitingCritical', 'awaitingEvaluation', 'needsCorrection'].includes(flow.state));
  const contextKey = `${projectId}|${sessionId}`;
  const requestContext = useRef(currentContext);
  requestContext.current = currentContext;
  const catalogRequest = useRef<{ context: string; promise: Promise<void> } | null>(null);

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); }
    catch (failure) { notifyFailure(failure instanceof Error ? failure.message : 'Thao tác chưa hoàn tất. Hãy đọc lại trạng thái trước khi thử lại.'); }
    finally { setBusy(false); }
  };
  const refresh = useCallback(async () => {
    if (!projectId || !sessionId) return;
    const requestedContext = `${projectId}|${sessionId}|${target.scope}`;
    const value = hybridControlSnapshotSchema.parse(await window.electronAPI.hybridControl('controlInspect', { projectId, sessionId, target }));
    if (requestContext.current !== requestedContext) return;
    setSnapshot(value);
    setPreview(null);
  }, [projectId, sessionId, target]);
  useEffect(() => {
    setSnapshot(null); setPreview(null);
    void refresh().catch(failure => showToast(failure instanceof Error ? failure.message : 'Chưa đọc được cấu hình.', 'error'));
  }, [refresh, showToast]);
  const loadCatalog = useCallback((force = false): Promise<void> => {
    if (!projectId || !sessionId) return Promise.resolve();
    if (catalogRequest.current?.context === contextKey) return catalogRequest.current.promise;
    setCatalogLoading(true); setCatalogError('');
    const promise = Promise.allSettled([
      window.electronAPI.hybridControl('catalog', { projectId, sessionId, refresh: force }),
      window.electronAPI.getOmniRouteModelCatalog(),
    ]).then(([runtime, omni]) => {
      if (!requestContext.current.startsWith(`${contextKey}|`)) return;
      if (runtime.status === 'fulfilled') setCatalog(runtime.value);
      if (omni.status === 'fulfilled') setOmniRouteModels(omni.value);
      const errors = [runtime, omni].flatMap(result => result.status === 'rejected' ? [result.reason instanceof Error ? result.reason.message : 'Nguồn model chưa phản hồi.'] : []);
      setCatalogError(errors.join(' '));
      if (force) showToast(errors.length ? 'Một nguồn model chưa sẵn sàng. Xem trạng thái danh sách bên dưới.' : 'Đã đồng bộ model và mức suy luận.', errors.length ? 'error' : 'success');
    }).finally(() => {
      if (catalogRequest.current?.promise === promise) { catalogRequest.current = null; setCatalogLoading(false); }
    });
    catalogRequest.current = { context: contextKey, promise };
    return promise;
  }, [projectId, sessionId, contextKey, showToast]);
  useEffect(() => { setCatalog(null); setOmniRouteModels([]); void loadCatalog(); }, [loadCatalog]);
  useEffect(() => { setSaved([]); setOperations([]); setFlows([]); }, [contextKey]);
  useEffect(() => {
    if (!valid || !active || !['checks', 'history'].includes(section)) return;
    const expectedContext = contextKey;
    const lifecycle = { disposed: false };
    void Promise.all([
      window.electronAPI.hybridControl('snapshots', common),
      window.electronAPI.hybridControl('operations', { ...common, limit: 20 }),
      window.electronAPI.hybridControl('flows', { ...common, limit: 20 }),
    ]).then(([snapshots, jobs, records]) => {
      if (lifecycle.disposed || !requestContext.current.startsWith(`${expectedContext}|`)) return;
      setSaved(snapshots); setOperations(jobs); setFlows(records);
    }).catch(failure => { if (!lifecycle.disposed) showToast(failure instanceof Error ? failure.message : 'Chưa đọc được lịch sử.', 'error'); });
    return () => { lifecycle.disposed = true; };
  }, [section, common, valid, active, contextKey, showToast]);
  useEffect(() => {
    if (snapshot && !snapshot.routes.some(route => route.role === selectedRole)) {
      setSelectedRole(snapshot.routes.find(route => route.role === 'orchestrator')?.role ?? snapshot.routes[0]?.role ?? 'orchestrator');
    }
  }, [snapshot, selectedRole]);
  useEffect(() => {
    if (!snapshot || openedInitialRole.current) return;
    const initialRole = snapshot.routes.find(route => route.role === selectedRole)?.role
      ?? snapshot.routes.find(route => route.role === 'orchestrator')?.role
      ?? snapshot.routes[0]?.role;
    if (!initialRole) return;
    openedInitialRole.current = true;
    setOpenRoles(previous => previous.includes(initialRole) ? previous : [...previous, initialRole]);
  }, [snapshot, selectedRole]);
  useEffect(() => {
    try { localStorage.setItem(MODEL_CLASSIFICATION_STORAGE_KEY, JSON.stringify(modelClassifications)); } catch { /* Storage is optional for model classification. */ }
  }, [modelClassifications]);
  useEffect(() => {
    if (!running || !active) return;
    const lifecycle = { disposed: false };
    const scheduled = { timer: 0 };
    const poll = async () => {
      if (lifecycle.disposed) return;
      if (document.hidden) { scheduled.timer = window.setTimeout(poll, 2500); return; }
      try {
        const [jobs, records] = await Promise.all([
        window.electronAPI.hybridControl('operations', { ...common, limit: 20 }),
        window.electronAPI.hybridControl('flows', { ...common, limit: 20 }),
        ]);
        if (lifecycle.disposed) return;
        setOperations(previous => JSON.stringify(previous) === JSON.stringify(jobs) ? previous : jobs);
        setFlows(previous => JSON.stringify(previous) === JSON.stringify(records) ? previous : records);
        scheduled.timer = window.setTimeout(poll, 2500);
      } catch { if (!lifecycle.disposed) showToast('Mất kết nối khi theo dõi. Bấm Làm mới lịch sử để thử đọc lại.', 'error'); }
    };
    scheduled.timer = window.setTimeout(poll, 2500);
    return () => { lifecycle.disposed = true; window.clearTimeout(scheduled.timer); };
  }, [running, common, active, showToast]);

  const updatePatch = (next: HybridPatch) => {
    const normalized = snapshot ? normalizeHybridPatch(next, snapshot) : next;
    setPatch(normalized);
    setDraftContext(Object.keys(normalized).length ? (draftContext || currentContext) : '');
    setPreview(null);
  };
  const changeRole = (role: string, selection: { model?: string; effort?: string }) => {
    const existing = patch.routes?.find(entry => entry.role === role);
    updatePatch({ ...patch, routes: [...(patch.routes ?? []).filter(entry => entry.role !== role), { role, action: 'set', selection: hybridSelectionSchema.parse({ ...existing?.selection, ...selection }) }] });
  };
  const selectRoleModel = (role: string, modelRef: string) => {
    if (modelRef === '__manual__') {
      setManualModelRole(role);
      return;
    }
    setManualModelRole('');
    const syncedModel = omniRouteModels.find(model => model.fullModel === modelRef);
    if (syncedModel) {
      const classification = modelClassifications[modelRef];
      if (classification === 'other') {
        notifySuccess('Model đã được phân loại là embedding/media/loại khác nên không thể gán cho agent. Có thể xóa phân loại đã lưu để chọn lại.');
        return;
      }
      const route = snapshot?.routes.find(item => item.role === role);
      const isRuntimeCatalogModel = catalog?.models.some(model => model.runtime === route?.backend && model.ref === modelRef) ?? false;
      if (classification !== 'agent' && !isRuntimeCatalogModel) {
        setPendingModelClassification({ role, model: syncedModel });
        return;
      }
    }
    const route = snapshot?.routes.find(item => item.role === role);
    const nextModel = catalog?.models.find(item => item.runtime === route?.backend && item.ref === modelRef);
    const currentEffort = patch.routes?.find(item => item.role === role)?.selection?.effort ?? route?.effort ?? 'default';
    const effort = modelRef === route?.model ? route.effort : nextModel?.efforts.includes(currentEffort) ? currentEffort : 'default';
    changeRole(role, { model: modelRef, effort });
  };
  const classifyPendingModel = (classification: ModelClassification) => {
    if (!pendingModelClassification) return;
    const { role, model } = pendingModelClassification;
    setModelClassifications(previous => Object.fromEntries([...Object.entries(previous), [model.fullModel, classification]].slice(-1000)));
    if (classification === 'agent') {
      changeRole(role, { model: model.fullModel, effort: 'default' });
      notifySuccess(`Đã xác nhận ${model.name} là LLM dùng cho agent và thêm vào bản nháp ${roles[role]?.title ?? role}.`);
    } else {
      notifySuccess(`Đã ghi nhớ ${model.name} thuộc nhóm embedding/media/khác; model này sẽ không xuất hiện trong lựa chọn agent.`);
    }
    setPendingModelClassification(null);
  };
  const probe = (role: string) => act(async () => {
    if (!snapshot) return;
    const operation = await window.electronAPI.hybridControl('startProbe', { ...common, target, role, level, expectedRevision: snapshot.revision, deadlineSeconds: deadline, operationId: crypto.randomUUID(), taskID: 'N02' });
    setOperations(previous => [operation, ...previous].slice(0, 20));
    notifySuccess('Đã nhận lượt kiểm tra. Kết quả sẽ xuất hiện trong Lịch sử; hệ thống không tự gửi lại.');
    setSection('history');
  });

  const resetDraft = () => { setPatch({}); setDraftContext(''); setPreview(null); notifySuccess('Đã bỏ các thay đổi chưa áp dụng.'); };
  const getPreview = () => act(async () => {
    if (!snapshot || !draftMatchesContext) return;
    setPreview(await window.electronAPI.hybridControl('preview', { ...common, target, expectedRevision: snapshot.revision, patch }));
  });
  const applyPreview = () => act(async () => {
    if (!snapshot || !preview || !draftMatchesContext) return;
    const result = await window.electronAPI.hybridControl('apply', { ...common, target, expectedRevision: snapshot.revision, patch, previewHash: preview.previewHash, operationId: crypto.randomUUID() });
    setSnapshot(result.snapshot);
    setPatch({});
    setDraftContext('');
    setPreview(null);
    notifySuccess(result.pendingReload ? 'Đã lưu và đọc lại cấu hình. Runtime đang chờ xác nhận hiệu lực sau reload.' : 'Đã lưu và đọc lại cấu hình. Các phase mới sẽ dùng thiết lập này.');
  });
  const saveConfiguration = () => act(async () => {
    const result = await window.electronAPI.hybridControl('saveSnapshot', { ...common, target, label: snapshotLabel.trim() || `Cấu hình ${new Date().toLocaleString('vi-VN')}` });
    setSaved(previous => [result, ...previous].slice(0, 50)); setSnapshotLabel('');
    notifySuccess('Đã lưu bản cấu hình. Có thể chọn bản này trong so sánh A/B.');
  });

  return <section className="rounded-xl border border-canvas-border bg-canvas-card shadow-subtle">
    <header className="border-b border-canvas-border px-4 py-3 md:px-5">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-semibold text-slate-500 shrink-0">Áp dụng cho:</span>
            <span className="truncate text-xs font-semibold text-slate-200" title={projectLabel ?? projectId}>{projectLabel ?? 'Project đang chọn'}</span>
            {scope === 'session' && <span className="truncate text-[11px] text-brand-300 font-mono">({sessionLabel ?? 'Phiên đang chọn'})</span>}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">{scope === 'global' ? 'Dùng làm mặc định cho phase mới; cấu hình riêng của phiên vẫn được ưu tiên.' : 'Chỉ áp dụng cho các phase tiếp theo của phiên đã chọn.'}{dirtyCount > 0 && ' Bỏ nháp trước khi đổi phạm vi.'}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-canvas-border bg-canvas-subtle p-1" role="group" aria-label="Phạm vi cấu hình">
            <button type="button" aria-pressed={scope === 'global'} className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs transition ${scope === 'global' ? 'bg-brand-500 text-white shadow-subtle' : 'text-slate-400 hover:text-white'}`} disabled={busy || dirtyCount > 0} onClick={() => setScope('global')}>Mặc định chung</button>
            <button type="button" aria-pressed={scope === 'session'} className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs transition ${scope === 'session' ? 'bg-brand-500 text-white shadow-subtle' : 'text-slate-400 hover:text-white'}`} disabled={busy || !sessionId || dirtyCount > 0} onClick={() => setScope('session')}>Riêng phiên này</button>
          </div>
          <button className={button} disabled={busy || !valid || dirtyCount > 0} onClick={() => void act(refresh)}><Activity className="h-3.5 w-3.5" />Đọc lại</button>
        </div>
      </div>
    </header>

    <nav className="flex gap-1.5 overflow-x-auto border-b border-canvas-border px-4 py-2 md:px-5" role="tablist" aria-label="Khu vực Hybrid OmO">
      {sections.map(item => <button key={item.id} type="button" role="tab" aria-selected={section === item.id} aria-controls={`omo-panel-${item.id}`} onClick={() => setSection(item.id)} className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${section === item.id ? 'bg-brand-500/15 text-brand-200' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'}`}>{item.icon}{item.title}{item.id === 'history' && running && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}</button>)}
    </nav>

    <fieldset disabled={busy} className="min-w-0 space-y-4 p-4 md:p-5" aria-busy={busy}>
      {!valid && <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-3 text-xs text-amber-200">Chọn project và phiên ở phía trên để quản lý đúng cấu hình.</div>}
      {!snapshot && <div className="rounded-lg border border-canvas-border bg-canvas-bg/40 p-5 text-center"><p className="text-sm font-medium text-slate-200">Chưa đọc được cấu hình</p><p className="mt-1 text-[11px] text-slate-500">Cần OpenCode Desktop và plugin điều khiển OmO v2 đang kết nối.</p><button className={`${button} mt-3`} disabled={busy || !valid} onClick={() => void act(refresh)}>Thử đọc lại</button></div>}

      {snapshot && section === 'roles' && <div id="omo-panel-roles" role="tabpanel" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h4 className="text-sm font-semibold text-slate-100">Vai trò và model</h4><p className="mt-0.5 text-[11px] text-slate-500">Mỗi vai trò đóng/mở độc lập. Chọn model hoặc combo và mức suy luận bên trong.</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <button className={button} onClick={() => setOpenRoles(snapshot.routes.map(route => route.role))}>Mở tất cả</button>
            <button className={button} onClick={() => setOpenRoles([])}>Đóng tất cả</button>
            <button className={button} disabled={catalogLoading} onClick={() => void loadCatalog(true)}><RefreshCw className={`h-3.5 w-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />Sync OmniRoute</button>
          </div>
        </div>
        {catalogError && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/20 p-2 text-[11px] text-amber-200"><span className="min-w-0 flex-1">Danh sách model tải chưa đầy đủ: {catalogError}</span><button className={button} disabled={catalogLoading} onClick={() => void loadCatalog(true)}>Thử lại</button></div>}
        <div className="grid items-start gap-2 xl:grid-cols-2">
          {snapshot.routes.map(route => <OmoHybridRoleCard key={route.role} route={route} title={roles[route.role]?.title ?? route.role} open={openRoles.includes(route.role)} draft={patch.routes?.find(item => item.role === route.role)} catalog={catalog} models={omniRouteModels} classifications={modelClassifications} loading={catalogLoading} busy={busy} canProbe={!busy && !running && dirtyCount === 0 && valid} manual={manualModelRole === route.role}
            onToggle={() => setOpenRoles(previous => previous.includes(route.role) ? previous.filter(role => role !== route.role) : [...previous, route.role])}
            onSelect={model => selectRoleModel(route.role, model)} onEffort={effort => changeRole(route.role, { effort })} onManual={model => selectRoleModel(route.role, model)}
            onReset={() => updatePatch({ ...patch, routes: [...(patch.routes ?? []).filter(entry => entry.role !== route.role), { role: route.role, action: 'reset' }] })} onProbe={() => void probe(route.role)} onReload={() => void loadCatalog(true)} />)}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-canvas-border pt-3"><input aria-label="Tên bản cấu hình" className={`${field} min-w-[180px] flex-1`} maxLength={100} placeholder="Tên để nhận biết cấu hình khi so sánh A/B…" value={snapshotLabel} onChange={event => setSnapshotLabel(event.target.value)} /><button className={button} disabled={busy || dirtyCount > 0 || !valid} onClick={() => void saveConfiguration()}><Save className="h-3.5 w-3.5" />Lưu bản cấu hình</button>{Object.keys(modelClassifications).length > 0 && <button className="text-[11px] text-slate-500 hover:text-slate-300" onClick={() => { setModelClassifications({}); localStorage.removeItem(MODEL_CLASSIFICATION_STORAGE_KEY); }}>Xóa phân loại đã nhớ</button>}</div>
      </div>}

      {snapshot && section === 'flow' && <div id="omo-panel-flow" role="tabpanel" className="space-y-4">
        {/* Pipeline Stepper Bar: Connected Steps */}
        <div className="rounded-xl border border-canvas-border bg-canvas-bg/50 p-4 shadow-subtle">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-300">Quy trình phối hợp OmO Hybrid</span>
            <span className="text-[11px] text-slate-400">4 giai đoạn tự động theo luồng</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" aria-label="Các bước của Hybrid OmO">
            {[
              { num: '01', title: 'Architect', role: 'Đọc yêu cầu & lập hướng' },
              { num: '02', title: 'Coder / Debugger', role: 'Thực thi trong Native' },
              { num: '03', title: 'Reviewer', role: 'Rà soát độc lập' },
              { num: '04', title: 'Kiểm tra', role: 'Evaluator & Audit' },
            ].map((step) => (
              <div key={step.num} className="flex items-start gap-3 rounded-xl border border-canvas-border bg-canvas-card/70 p-3 transition-colors hover:border-slate-600">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-500/15 text-xs font-bold text-brand-300 border border-brand-500/30">
                  {step.num}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-slate-100">{step.title}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-4">{step.role}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Configuration Columns: Giới hạn thực thi & Hỗ trợ Explore */}
        <div className="grid gap-4 xl:grid-cols-2">
          {/* Card 1: Giới hạn thực thi */}
          <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-4 sm:p-5 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-canvas-border/60 pb-3">
                <h5 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-brand-400" />
                  Giới hạn thực thi (Policy)
                </h5>
                <span className="text-[11px] text-slate-400 font-medium" title="Chỉ áp dụng cho flow mới">Áp dụng flow mới</span>
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Thời gian Native tối đa
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={1}
                      max={1800}
                      className={`${field} pr-12`}
                      value={patch.policy?.workerTimeoutSeconds ?? snapshot.policy.workerTimeoutSeconds}
                      onChange={event => updatePatch({ ...patch, policy: { ...patch.policy, workerTimeoutSeconds: Number(event.target.value) } })}
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 pointer-events-none">giây</span>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Số lần sửa tối đa
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={10}
                      className={`${field} pr-10`}
                      value={patch.policy?.maxCorrectionAttempts ?? snapshot.policy.maxCorrectionAttempts}
                      onChange={event => updatePatch({ ...patch, policy: { ...patch.policy, maxCorrectionAttempts: Number(event.target.value) } })}
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 pointer-events-none">lần</span>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  Chế độ Critical Review
                </label>
                <select
                  className={field}
                  value={patch.policy?.criticalReviewMode ?? snapshot.policy.criticalReviewMode}
                  onChange={event => updatePatch({ ...patch, policy: { ...patch.policy, criticalReviewMode: event.target.value === 'required' ? 'required' : 'conditional' } })}
                >
                  <option value="conditional">Chạy theo đánh giá rủi ro (Conditional)</option>
                  <option value="required">Bắt buộc rà soát trước khi chấp nhận flow (Required)</option>
                </select>
              </div>
            </div>

            <p className="mt-5 text-[11px] text-slate-500 border-t border-canvas-border/60 pt-3 leading-5">
              💡 Giới hạn tính riêng cho worker Native trong 1 flow; không tính thời gian cho Architect hoặc Reviewer.
            </p>
          </section>

          {/* Card 2: Hỗ trợ tìm hiểu mã (Explore) */}
          <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-4 sm:p-5 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-canvas-border/60 pb-3">
                <h5 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Search className="w-4 h-4 text-cyan-400" />
                  Hỗ trợ tìm hiểu mã (Explore)
                </h5>
                <span className="text-[11px] text-slate-400">Đọc source hỗ trợ agent</span>
              </div>

              {/* Checkbox pills for Explore roles */}
              <div>
                <span className="text-xs font-medium text-slate-300 block mb-2">Vai trò được bật Explore:</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    ['architect', 'Architect'],
                    ['opencode-plan', 'Plan'],
                    ['reviewer', 'Reviewer'],
                    ['critical-review', 'Critical'],
                  ].map(([role, title]) => {
                    const isChecked = (patch.policy?.exploreRoles ?? snapshot.policy.exploreRoles).includes(role);
                    return (
                      <button
                        key={role}
                        type="button"
                        onClick={() => {
                          const previous = patch.policy?.exploreRoles ?? snapshot.policy.exploreRoles;
                          updatePatch({
                            ...patch,
                            policy: {
                              ...patch.policy,
                              exploreRoles: isChecked ? previous.filter(val => val !== role) : [...previous, role]
                            }
                          });
                        }}
                        className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                          isChecked
                            ? 'bg-brand-500/15 border-brand-500/40 text-brand-200 shadow-sm'
                            : 'bg-canvas-subtle border-canvas-border text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${isChecked ? 'bg-brand-400' : 'bg-slate-600'}`} />
                        {title}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Parameters Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Độ dài kết quả
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={200}
                      max={8000}
                      className={`${field} pr-10`}
                      value={patch.policy?.exploreOutputCharacters ?? snapshot.policy.exploreOutputCharacters}
                      onChange={event => updatePatch({ ...patch, policy: { ...patch.policy, exploreOutputCharacters: Number(event.target.value) } })}
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-500 pointer-events-none">ký tự</span>
                  </div>
                </div>

                {scope === 'global' && (
                  <>
                    <div>
                      <label className="text-xs font-medium text-slate-300 block mb-1.5">
                        Số bước tối đa
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min={1}
                          max={50}
                          className={`${field} pr-10`}
                          value={patch.explore?.steps ?? snapshot.explore?.steps ?? 12}
                          onChange={event => updatePatch({ ...patch, explore: { ...patch.explore, action: 'set', steps: Number(event.target.value) } })}
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-500 pointer-events-none">bước</span>
                      </div>
                    </div>

                    <div>
                      <label className="text-xs font-medium text-slate-300 block mb-1.5">
                        Mức suy luận
                      </label>
                      <select
                        className={field}
                        value={patch.explore?.effort ?? snapshot.explore?.model?.split('#')[1] ?? 'default'}
                        onChange={event => updatePatch({ ...patch, explore: { ...patch.explore, action: 'set', effort: event.target.value } })}
                      >
                        {[...new Set([patch.explore?.effort ?? snapshot.explore?.model?.split('#')[1] ?? 'default', 'default', ...(catalog?.models.find(model => model.runtime === 'opencode' && model.ref === (patch.explore?.model ?? snapshot.explore?.model?.split('#')[0]))?.efforts ?? [])])].map(effort => (
                          <option key={effort} value={effort}>{effort === 'default' ? 'Mặc định model' : effort}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              {scope === 'global' && (
                <div className="grid sm:grid-cols-2 gap-3 pt-3 border-t border-canvas-border/60 items-center">
                  <div>
                    <label className="text-xs font-medium text-slate-300 block mb-1.5">
                      Model Explore (Toàn cục)
                    </label>
                    <input
                      className={field}
                      placeholder="ví dụ: 9router/utility"
                      value={patch.explore?.model ?? snapshot.explore?.model?.split('#')[0] ?? ''}
                      onChange={event => updatePatch({ ...patch, explore: { ...patch.explore, action: 'set', model: event.target.value } })}
                    />
                  </div>

                  <label className="flex items-center gap-2.5 rounded-lg border border-canvas-border bg-canvas-subtle/50 px-3 py-2 text-xs text-slate-300 cursor-pointer hover:border-slate-600 transition-colors mt-4 sm:mt-5">
                    <input
                      type="checkbox"
                      className="accent-brand-400 rounded"
                      checked={patch.syncInitialOrchestrator ?? false}
                      onChange={event => {
                        const { syncInitialOrchestrator: _sync, ...rest } = patch;
                        updatePatch(event.target.checked ? { ...rest, syncInitialOrchestrator: true } : rest);
                      }}
                    />
                    <span>Đặt Orchestrator mặc định phiên mới</span>
                  </label>
                </div>
              )}
            </div>

            <p className="mt-5 text-[11px] text-slate-500 border-t border-canvas-border/60 pt-3 leading-5">
              💡 Explore hỗ trợ agent định hướng cấu trúc source code; không can thiệp quyền hệ điều hành.
            </p>
          </section>
        </div>
      </div>}

      {snapshot && section === 'checks' && <div id="omo-panel-checks" role="tabpanel" className="space-y-4">
        {/* Compact Level Segmented Control */}
        <div className="rounded-xl border border-canvas-border bg-canvas-bg/60 p-3 shadow-subtle">
          <div className="flex items-center justify-between px-1 mb-2.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-300">Cấp độ kiểm thử (Probe Level)</span>
            <span className="text-[11px] text-slate-400">Chọn cấp độ để kiểm tra độ tin cậy của model</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5" role="group" aria-label="Cấp độ kiểm tra">
            {[
              { id: 'response', num: 'L1', title: 'Phản hồi', desc: 'Kiểm tra model trả về nội dung mong đợi' },
              { id: 'tools', num: 'L2', title: 'Đọc bằng tool', desc: 'Xác nhận model gọi tool đọc file/code' },
              { id: 'task', num: 'L3', title: 'Bài Node.js', desc: 'Chạy một bài code nhỏ qua flow thực tế' },
              { id: 'flow', num: 'L4', title: 'Flow thật', desc: 'Đi đầy đủ qua Architect, Native & Reviewer' },
            ].map(lvl => (
              <button
                key={lvl.id}
                type="button"
                aria-pressed={level === lvl.id}
                onClick={() => setLevel(lvl.id as any)}
                className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-all ${
                  level === lvl.id
                    ? 'border-brand-500/50 bg-brand-500/15 text-white shadow-sm ring-1 ring-brand-500/30'
                    : 'border-canvas-border bg-canvas-card/40 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                }`}
              >
                <span className={`flex h-7 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                  level === lvl.id ? 'bg-brand-500 text-white' : 'bg-canvas-subtle text-slate-400 border border-canvas-border'
                }`}>
                  {lvl.num}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold">{lvl.title}</p>
                  <p className="text-[11px] text-slate-400 mt-1 leading-4">{lvl.desc}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* 2 Main Testing Panels: Probe vs A/B Testing */}
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          {/* Panel 1: Chạy kiểm tra đơn lẻ (Probe) */}
          <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-4 sm:p-5 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-canvas-border/60 pb-3">
                <h5 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Play className="w-4 h-4 text-emerald-400" />
                  Chạy kiểm tra đơn lẻ (Probe)
                </h5>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-brand-500/10 border border-brand-500/20 text-brand-300 font-semibold uppercase">
                  {level}
                </span>
              </div>

              {/* Status info bar */}
              <div className="rounded-xl border border-canvas-border bg-canvas-card/60 p-3 text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span><span className="text-slate-500">Phạm vi:</span> <strong className="font-semibold text-slate-200">{scope === 'global' ? 'Mặc định chung' : `Phiên ${sessionLabel ?? 'đang chọn'}`}</strong></span>
                <span className="text-slate-600">·</span>
                <span className="truncate max-w-[240px]" title={selectedRoute?.model}><span className="text-slate-500">Model:</span> <span className="font-mono text-cyan-300 font-medium">{selectedRoute?.model}</span></span>
                <span className="text-slate-600">·</span>
                <span><span className="text-slate-500">Effort:</span> {selectedRoute?.effort}</span>
                {['task', 'flow'].includes(level) && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="text-amber-300/90 font-medium">Bài mẫu N02 (Phân quyền)</span>
                  </>
                )}
              </div>

              {/* Inputs & Launch Action */}
              <div className="grid grid-cols-[1fr_auto_auto] gap-3 items-end">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Vai trò kiểm tra
                  </label>
                  <select
                    className={field}
                    value={selectedRoute?.role ?? 'coder'}
                    onChange={event => setSelectedRole(event.target.value)}
                  >
                    {snapshot.routes.map(route => (
                      <option key={route.role} value={route.role}>
                        {roles[route.role]?.title ?? route.role} · {route.backend === 'native' ? 'OmO Native' : 'OpenCode'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Thời gian tối đa
                  </label>
                  <div className="relative w-32">
                    <input
                      type="number"
                      min={10}
                      max={600}
                      className={`${field} pr-10`}
                      value={deadline}
                      onChange={event => setDeadline(Number(event.target.value))}
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 pointer-events-none">giây</span>
                  </div>
                </div>

                <button
                  className={`${primaryButton} h-[38px] px-4 font-medium`}
                  disabled={busy || running || dirtyCount > 0 || !valid || !snapshot.routes.length}
                  onClick={() => selectedRoute && void probe(selectedRoute.role)}
                >
                  <Play className="h-4 w-4" />
                  Bắt đầu chạy
                </button>
              </div>
            </div>

            <p className="mt-5 text-[11px] text-amber-200/80 border-t border-canvas-border/60 pt-3 leading-5">
              ⚠ Gọi model thật (có thể tốn quota). Kết quả ghi nhận ngay vào tab Lịch sử mà không tự động spam gửi lại.
            </p>
          </section>

          {/* Panel 2: So sánh A/B */}
          <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-4 sm:p-5 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-canvas-border/60 pb-3">
                <h5 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-indigo-400" />
                  So sánh A/B (12 lượt flow)
                </h5>
                <span className="text-[11px] text-slate-400">Đánh giá 6 bài Node.js</span>
              </div>

              {/* Quick Save Snapshot */}
              <div className="flex items-center gap-2">
                <input
                  aria-label="Tên cấu hình kiểm thử"
                  className={`${field} min-w-0 flex-1`}
                  maxLength={100}
                  value={snapshotLabel}
                  placeholder="Lưu bản hiện tại, ví dụ: Bản A..."
                  onChange={event => setSnapshotLabel(event.target.value)}
                />
                <button
                  className={`${button} whitespace-nowrap h-[38px]`}
                  disabled={busy || dirtyCount > 0 || !valid}
                  onClick={() => void saveConfiguration()}
                >
                  <Save className="h-4 w-4" />
                  Lưu bản
                </button>
              </div>

              {/* Baseline vs Candidate Selectors */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Bản cấu hình A
                  </label>
                  <select
                    className={field}
                    value={baseline}
                    onChange={event => setBaseline(event.target.value)}
                  >
                    <option value="">Chọn bản A…</option>
                    {saved.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label} ({item.snapshot.routes.find(r => r.role === 'coder')?.model?.split('/').pop()})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1.5">
                    Bản cấu hình B
                  </label>
                  <select
                    className={field}
                    value={candidate}
                    onChange={event => setCandidate(event.target.value)}
                  >
                    <option value="">Chọn bản B…</option>
                    {saved.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label} ({item.snapshot.routes.find(r => r.role === 'coder')?.model?.split('/').pop()})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {saved.length < 2 && (
                <p className="text-[11px] text-amber-300/90 leading-4">
                  * Cần lưu tối thiểu 2 bản cấu hình đã áp dụng để tiến hành so sánh A/B.
                </p>
              )}
            </div>

            <div className="mt-5 pt-3 border-t border-canvas-border/60">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-brand-400 rounded"
                    checked={budgetConfirmed}
                    onChange={event => setBudgetConfirmed(event.target.checked)}
                  />
                  <span>Xác nhận chạy 12 lượt flow (nhiều token)</span>
                </label>

                <button
                  className={`${button} whitespace-nowrap text-brand-300 border-brand-500/30 hover:bg-brand-500/10 h-[34px] font-medium`}
                  disabled={busy || running || dirtyCount > 0 || !valid || !saved.some(item => item.id === baseline) || !saved.some(item => item.id === candidate) || baseline === candidate || !budgetConfirmed}
                  onClick={() => void act(async () => {
                    const operation = await window.electronAPI.hybridControl('startEvaluation', {
                      ...common,
                      target,
                      expectedRevision: snapshot.revision,
                      operationId: crypto.randomUUID(),
                      role: 'coder',
                      deadlineSeconds: deadline,
                      baselineID: baseline,
                      candidateID: candidate,
                      confirmBudget: true,
                    });
                    setOperations(previous => [operation, ...previous].slice(0, 20));
                    setSection('history');
                  })}
                >
                  <Activity className="h-4 w-4" />
                  Chạy so sánh A/B
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>}

      {snapshot && section === 'history' && <div id="omo-panel-history" role="tabpanel" className="space-y-4">
        {/* Header with Title and Refresh button */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-canvas-border pb-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-100">Lịch sử và tiến trình</h4>
            <p className="mt-0.5 text-[11px] text-slate-400">Xem lại kết quả kiểm tra probe, flow đã chạy và các bản cấu hình đã lưu.</p>
          </div>
          <button
            className={`${button} shrink-0`}
            disabled={busy || !valid}
            onClick={() => void act(async () => {
              const [jobs, records] = await Promise.all([
                window.electronAPI.hybridControl('operations', { ...common, limit: 20 }),
                window.electronAPI.hybridControl('flows', { ...common, limit: 20 })
              ]);
              setOperations(jobs);
              setFlows(records);
              notifySuccess('Đã làm mới dữ liệu lịch sử.');
            })}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            Làm mới lịch sử
          </button>
        </div>

        {/* Sub-tabs Switcher */}
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-canvas-bg/60 border border-canvas-border" role="tablist" aria-label="Phân loại lịch sử">
          <button
            type="button"
            role="tab"
            aria-selected={historyTab === 'operations'}
            onClick={() => setHistoryTab('operations')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
              historyTab === 'operations'
                ? 'bg-brand-500/15 border border-brand-500/30 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
            }`}
          >
            <Activity className="h-4 w-4 text-emerald-400" />
            <span>Lượt kiểm tra (Probe)</span>
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-semibold ${
              historyTab === 'operations' ? 'bg-brand-500/30 text-brand-200' : 'bg-canvas-subtle text-slate-500'
            }`}>
              {operations.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={historyTab === 'flows'}
            onClick={() => setHistoryTab('flows')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
              historyTab === 'flows'
                ? 'bg-brand-500/15 border border-brand-500/30 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
            }`}
          >
            <Workflow className="h-4 w-4 text-brand-400" />
            <span>Flow đã chạy</span>
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-semibold ${
              historyTab === 'flows' ? 'bg-brand-500/30 text-brand-200' : 'bg-canvas-subtle text-slate-500'
            }`}>
              {flows.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={historyTab === 'snapshots'}
            onClick={() => setHistoryTab('snapshots')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
              historyTab === 'snapshots'
                ? 'bg-brand-500/15 border border-brand-500/30 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
            }`}
          >
            <Save className="h-4 w-4 text-cyan-400" />
            <span>Cấu hình đã lưu</span>
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-semibold ${
              historyTab === 'snapshots' ? 'bg-brand-500/30 text-brand-200' : 'bg-canvas-subtle text-slate-500'
            }`}>
              {saved.length}
            </span>
          </button>
        </div>

        {/* Tab 1: Operations */}
        {historyTab === 'operations' && (
          <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h5 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-400" />
                  Danh sách lượt kiểm tra gần đây
                </h5>
                <p className="mt-0.5 text-[11px] text-slate-400">Hiển thị tối đa 20 lượt chạy probe hoặc so sánh A/B gần nhất.</p>
              </div>
            </div>

            <div className="space-y-2 mt-3">
              {operations.map(operation => (
                <OmoHybridOperationCard
                  key={operation.operationId}
                  operation={operation}
                  title={roles[operation.role ?? '']?.title ?? operation.role ?? 'Kiểm tra'}
                  statusLabel={displayStatus[operation.status] ?? operation.status}
                  busy={busy}
                  onCancel={() => void act(async () => {
                    const result = await window.electronAPI.hybridControl('cancelOperation', { ...common, operationId: operation.operationId });
                    setOperations(previous => previous.map(item => item.operationId === result.operationId ? result : item));
                  })}
                  onReconcile={() => void act(async () => {
                    const result = await window.electronAPI.hybridControl('reconcileOperation', { ...common, operationId: operation.operationId });
                    setOperations(previous => previous.map(item => item.operationId === result.operationId ? result : item));
                  })}
                  onPin={() => void act(async () => {
                    const result = await window.electronAPI.hybridControl('pinOperation', { ...common, operationId: operation.operationId, pinned: !operation.pinned });
                    setOperations(previous => previous.map(item => item.operationId === result.operationId ? result : item));
                  })}
                />
              ))}

              {operations.length === 0 && (
                <div className="rounded-xl border border-dashed border-canvas-border p-8 text-center">
                  <Activity className="h-8 w-8 text-slate-600 mx-auto mb-2 opacity-50" />
                  <p className="text-xs font-medium text-slate-300">Chưa có lượt kiểm tra nào được ghi nhận</p>
                  <p className="mt-1 text-[11px] text-slate-500">Chuyển sang tab "Kiểm thử" để khởi chạy probe hoặc bài mẫu.</p>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Tab 2: Flows */}
        {historyTab === 'flows' && (
          <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h5 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Workflow className="h-4 w-4 text-brand-400" />
                  Các flow đã thực thi
                </h5>
                <p className="mt-0.5 text-[11px] text-slate-400">Worker hoàn tất chưa có nghĩa là flow được chấp nhận. Bấm vào từng flow để xem chi tiết hoặc can thiệp thủ công.</p>
              </div>
            </div>

            <div className="space-y-2 mt-3">
              {flows.map(flow => {
                const isExpanded = expandedFlows.includes(flow.flowID);
                const isSuccess = ['accepted', 'acceptedByHuman'].includes(flow.state);
                const isFail = ['abandonedByHuman', 'needsCorrection', 'timedOut'].includes(flow.state);
                const isRunning = ['implementing', 'awaitingReview', 'awaitingCritical', 'awaitingEvaluation'].includes(flow.state);

                return (
                  <details
                    key={flow.flowID}
                    onToggle={event => {
                      const open = event.currentTarget.open;
                      setExpandedFlows(previous => open ? [...new Set([...previous, flow.flowID])] : previous.filter(id => id !== flow.flowID));
                    }}
                    className="rounded-xl border border-canvas-border bg-canvas-card/60 transition-colors hover:border-slate-600"
                  >
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 p-3.5 rounded-xl hover:bg-white/[0.02] transition-colors [&::-webkit-details-marker]:hidden">
                      <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${isExpanded ? '' : '-rotate-90'}`} />
                      <div className="min-w-[150px] flex-1">
                        <span className="text-xs font-semibold text-slate-200">Flow #{flow.flowID.slice(0, 8)}</span>
                        <span className="ml-2 text-[11px] text-slate-400">({flow.attempts.length} lượt worker)</span>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium border ${
                        isSuccess
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : isFail
                            ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                            : isRunning
                              ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-300 animate-pulse'
                              : 'bg-canvas-subtle border-canvas-border text-slate-400'
                      }`}>
                        {displayStatus[flow.state] ?? flow.state}
                      </span>
                    </summary>

                    {isExpanded && (
                      <div className="space-y-4 border-t border-canvas-border p-4 text-xs text-slate-300">
                        {/* Phases Grid */}
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">Các phase trong flow:</p>
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {flow.phases?.map((phase, index) => (
                              <div key={phase.messageID + index} className="rounded-lg border border-canvas-border bg-canvas-subtle/50 p-2.5">
                                <p className="font-semibold text-slate-200">{roles[phase.role]?.title ?? phase.role}</p>
                                <p className="mt-1 truncate font-mono text-[11px] text-cyan-300">{phase.model} · {phase.effort}</p>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Attempts history */}
                        {flow.attempts.length > 0 && (
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">Chi tiết lượt worker:</p>
                            <div className="space-y-1.5 rounded-lg border border-canvas-border bg-canvas-subtle/30 p-2.5">
                              {flow.attempts.map(attempt => (
                                <div key={attempt.attemptID} className="flex items-center justify-between text-[11px] text-slate-300 py-0.5">
                                  <span className="font-medium text-slate-200">{attempt.workerModel ?? 'Worker'}</span>
                                  <div className="flex items-center gap-2">
                                    <span className="rounded px-1.5 py-0.5 bg-canvas-subtle text-slate-400">{displayStatus[attempt.state] ?? attempt.state}</span>
                                    <span className="font-mono text-slate-400">{formatDuration(attempt.elapsedMs)}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Events Pills */}
                        {flow.events.length > 0 && (
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">Dòng sự kiện (Timeline):</p>
                            <div className="flex flex-wrap gap-1.5 text-[10px]">
                              {flow.events.map(event => (
                                <span key={event.sequence} className="rounded-md border border-canvas-border bg-canvas-subtle/70 px-2 py-1 text-slate-400">
                                  {new Date(event.time).toLocaleTimeString('vi-VN')} · {event.type}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Manual Decision Controls */}
                        <div className="rounded-xl border border-canvas-border bg-canvas-subtle/40 p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-200">Quyết định thủ công (Human Decision)</span>
                            <span className="text-[11px] text-slate-500">Chấp nhận thủ công và đạt evaluator là hai trạng thái riêng</span>
                          </div>
                          <div className="flex flex-col sm:flex-row items-center gap-2">
                            <input
                              aria-label="Lý do quyết định thủ công"
                              className={`${field} flex-1`}
                              placeholder="Nhập lý do quyết định thủ công (tối thiểu 5 ký tự)…"
                              value={decisionReason}
                              onChange={event => setDecisionReason(event.target.value)}
                            />
                            <div className="flex gap-2 w-full sm:w-auto">
                              <button
                                className={`${button} flex-1 sm:flex-none text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/10`}
                                disabled={busy || decisionReason.trim().length < 5 || ['implementing', 'accepted', 'acceptedByHuman', 'abandonedByHuman'].includes(flow.state)}
                                onClick={() => void act(async () => {
                                  const updated = await window.electronAPI.hybridControl('humanDecision', { ...common, flowID: flow.flowID, action: 'accept', reason: decisionReason });
                                  setFlows(previous => previous.map(item => item.flowID === updated.flowID ? updated : item));
                                  setDecisionReason('');
                                })}
                              >
                                Chấp nhận thủ công
                              </button>
                              <button
                                className={`${button} flex-1 sm:flex-none text-rose-300 border-rose-500/30 hover:bg-rose-500/10`}
                                disabled={busy || decisionReason.trim().length < 5 || ['implementing', 'accepted', 'acceptedByHuman', 'abandonedByHuman'].includes(flow.state)}
                                onClick={() => void act(async () => {
                                  const updated = await window.electronAPI.hybridControl('humanDecision', { ...common, flowID: flow.flowID, action: 'abandon', reason: decisionReason });
                                  setFlows(previous => previous.map(item => item.flowID === updated.flowID ? updated : item));
                                  setDecisionReason('');
                                })}
                              >
                                Dừng flow
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Flow Trace & Project Checks */}
                        <OmoHybridFlowTrace projectId={projectId} sessionId={sessionId} flowID={flow.flowID} />
                        <OmoHybridProjectChecks projectId={projectId} sessionId={sessionId} flow={flow} active={active} />
                      </div>
                    )}
                  </details>
                );
              })}

              {flows.length === 0 && (
                <div className="rounded-xl border border-dashed border-canvas-border p-8 text-center">
                  <Workflow className="h-8 w-8 text-slate-600 mx-auto mb-2 opacity-50" />
                  <p className="text-xs font-medium text-slate-300">Chưa có flow nào được ghi nhận</p>
                  <p className="mt-1 text-[11px] text-slate-500">Các lượt chạy flow phối hợp qua OpenCode và OmO Native sẽ hiển thị ở đây.</p>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Tab 3: Saved Snapshots */}
        {historyTab === 'snapshots' && (
          <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h5 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Save className="h-4 w-4 text-cyan-400" />
                  Bản cấu hình đã lưu
                </h5>
                <p className="mt-0.5 text-[11px] text-slate-400">Các snapshot được lưu dùng cho so sánh A/B hoặc tạo bản nháp để khôi phục cấu hình.</p>
              </div>
            </div>

            <div className="space-y-2 mt-3">
              {saved.map(item => (
                <div key={item.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-canvas-border bg-canvas-card/60 p-3.5 transition-colors hover:border-slate-600">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-200">{item.label}</p>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400 flex-wrap">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                        item.snapshot.target.scope === 'global'
                          ? 'bg-brand-500/10 border-brand-500/30 text-brand-300'
                          : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-300'
                      }`}>
                        {item.snapshot.target.scope === 'global' ? 'Mặc định chung' : 'Phiên riêng'}
                      </span>
                      <span>{new Date(item.createdAt).toLocaleString('vi-VN')}</span>
                      {item.snapshot.routes.find(r => r.role === 'coder') && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-cyan-300">Coder: {item.snapshot.routes.find(r => r.role === 'coder')?.model}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    className={`${button} shrink-0`}
                    disabled={busy || item.snapshot.target.scope !== scope || dirtyCount > 0}
                    onClick={() => void act(async () => {
                      updatePatch(await window.electronAPI.hybridControl('restorePatch', { ...common, target, snapshotID: item.id }));
                      setSection('roles');
                      notifySuccess('Đã tạo bản nháp khôi phục. Xem thay đổi rồi áp dụng.');
                    })}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Tạo nháp khôi phục
                  </button>
                </div>
              ))}

              {saved.length === 0 && (
                <div className="rounded-xl border border-dashed border-canvas-border p-8 text-center">
                  <Save className="h-8 w-8 text-slate-600 mx-auto mb-2 opacity-50" />
                  <p className="text-xs font-medium text-slate-300">Chưa có bản cấu hình nào được lưu</p>
                  <p className="mt-1 text-[11px] text-slate-500">Lưu bản cấu hình hiện tại ở tab "Vai trò" hoặc "Kiểm thử" để lưu giữ snapshot.</p>
                </div>
              )}
            </div>
          </section>
        )}
      </div>}

      {snapshot && section === 'data' && <div id="omo-panel-data" role="tabpanel" className="space-y-3">
        <div><h4 className="text-sm font-semibold text-slate-100">Dung lượng và báo cáo</h4><p className="mt-1 text-[11px] leading-4 text-slate-400">Xem dung lượng history, dọn fixture hết hạn hoặc xuất báo cáo cấu hình đã lọc.</p></div>
        <section className="rounded-xl border border-canvas-border bg-canvas-bg/40 p-3"><div className="flex flex-wrap gap-2"><button className={button} disabled={busy || !valid} onClick={() => void act(async () => setStorage(await window.electronAPI.hybridControl('storageInfo', common)))}>Đọc dung lượng</button><button className={button} disabled={busy || running || !valid} onClick={() => void act(async () => { const result = await window.electronAPI.hybridControl('pruneHistory', common); setStorage(result.storage); notifySuccess(`Đã dọn ${result.removedFixtures} fixture và ${result.removedSummaries} bản tóm tắt hết hạn.`); })}>Dọn dữ liệu hết hạn</button><button className={button} disabled={!snapshot} onClick={() => { const projection = { version: 1, exportedAt: Date.now(), config: snapshot, snapshots: saved, operations, flows, limits: ['Configuration snapshots are not full historical workload baselines.', 'Unknown billing/actual upstream remain unknown.', 'Evaluator independent, not access-isolated.'] }; const url = URL.createObjectURL(new Blob([JSON.stringify(projection, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = 'anca-omo-hybrid-report.json'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }}>Xuất báo cáo đã lọc</button></div>
          {storage && <div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-canvas-border bg-canvas-subtle/40 p-4"><p className="text-xs font-medium text-slate-200">Bản ghi</p><p className="mt-2 text-base font-semibold text-white">{(storage.records.bytes / 1_000_000).toFixed(1)} <span className="text-xs font-normal text-slate-500">/ {storage.recordQuotaBytes / 1_000_000} MB</span></p><p className="mt-1 text-[11px] text-slate-500">{storage.records.files} tệp · giới hạn {storage.records.complete ? 'đã đọc đầy đủ' : 'có thể chưa đầy đủ'}</p></div><div className="rounded-xl border border-canvas-border bg-canvas-subtle/40 p-4"><p className="text-xs font-medium text-slate-200">Fixture</p><p className="mt-2 text-base font-semibold text-white">{(storage.fixtures.bytes / 1_000_000).toFixed(1)} <span className="text-xs font-normal text-slate-500">/ {storage.fixtureQuotaBytes / 1_000_000} MB</span></p><p className="mt-1 text-[11px] text-slate-500">{storage.fixtures.files} tệp · {storage.canAdmit ? 'Có thể nhận lượt mới' : 'Cần kiểm tra giới hạn hoặc dữ liệu'}</p></div></div>}
          <p className="mt-3 rounded-xl border border-canvas-border p-3 text-[11px] leading-5 text-slate-500">Dọn dữ liệu chỉ xóa fixture đã hết hạn; giữ mục đã ghim và lượt chưa xác định. Native raw log do runtime riêng quản lý, báo cáo xuất không chứa credential hoặc transcript gốc.</p>
        </section>
      </div>}
    </fieldset>

    {dirtyCount > 0 && <footer className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-2 border-t border-brand-500/20 bg-canvas-panel/95 px-3 py-2 shadow-subtle"><div><p className="text-xs font-semibold text-slate-100">{dirtyCount} thay đổi chưa lưu</p><p className="mt-0.5 text-[10px] text-slate-500">{draftMatchesContext ? 'Xem diff trước khi áp dụng.' : 'Nháp thuộc lựa chọn project/phiên trước đó; bỏ nháp để tiếp tục.'}</p></div><div className="flex flex-wrap gap-1.5"><button className={button} disabled={busy} onClick={resetDraft}>Bỏ thay đổi</button><button className={button} disabled={busy || !snapshot || !draftMatchesContext} onClick={() => void getPreview()}>Xem thay đổi</button><button className={primaryButton} disabled={busy || !preview || !draftMatchesContext || snapshot?.pendingRecovery} onClick={() => void applyPreview()}>Áp dụng thay đổi</button></div></footer>}
    {pendingModelClassification && <ModelClassificationDialog model={pendingModelClassification.model} roleTitle={roles[pendingModelClassification.role]?.title ?? pendingModelClassification.role} onClassify={classifyPendingModel} onCancel={() => setPendingModelClassification(null)} />}
    {preview && <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-3" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setPreview(null); }} onKeyDown={event => { if (event.key === 'Escape' && !busy) setPreview(null); }}><section role="dialog" aria-modal="true" aria-labelledby="omo-preview-title" className="max-h-[85vh] w-full max-w-2xl overflow-auto rounded-xl border border-canvas-border bg-canvas-panel p-4 shadow-modal">
      <div className="flex items-start justify-between gap-3"><div><h4 id="omo-preview-title" className="text-sm font-semibold text-white">Xem lại thay đổi</h4><p className="mt-1 text-[11px] text-slate-400">{scope === 'global' ? 'Mặc định chung' : `Riêng phiên: ${sessionLabel ?? sessionId}`}</p></div><button autoFocus className={button} disabled={busy} onClick={() => setPreview(null)}>Đóng</button></div>
      <div className="mt-3 space-y-3">{preview.changes.map((change, index) => <section key={`${change.field}-${index}`} className="rounded-lg border border-canvas-border p-3"><h5 className="mb-2 text-xs font-semibold text-slate-200">{previewFieldLabel(change.field)}</h5>{describeHybridChange(change.before, change.after).map(row => <div key={row.label} className="grid gap-2 border-t border-canvas-border py-2 text-[11px] sm:grid-cols-[minmax(110px,0.8fr)_1fr_1fr]"><p className="text-slate-400">{row.label}</p><p className="break-all text-slate-400"><span className="mb-1 block text-[10px] text-slate-500">Trước</span>{row.before}</p><p className="break-all text-slate-100"><span className="mb-1 block text-[10px] text-brand-300">Sau</span>{row.after}</p></div>)}</section>)}</div>
      {preview.changes.length === 0 && <p className="mt-3 text-xs text-slate-400">Không có thay đổi để áp dụng.</p>}
      <p className="mt-3 text-[11px] leading-5 text-slate-500">{preview.pendingReload ? 'Thiết lập cần runtime xác nhận sau khi nạp lại. Phiên đang chạy được giữ nguyên.' : 'Áp dụng cho bước mới; worker đang chạy giữ cấu hình đã nhận.'}</p>
      <div className="mt-3 flex justify-end gap-2"><button className={button} disabled={busy} onClick={() => setPreview(null)}>Tiếp tục chỉnh</button><button className={primaryButton} disabled={busy || preview.changes.length === 0 || !draftMatchesContext || snapshot?.pendingRecovery} onClick={() => void applyPreview()}>Áp dụng {preview.changes.length} thay đổi</button></div>
    </section></div>}
  </section>;
};
