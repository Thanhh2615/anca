import React, { useMemo, useState } from 'react';
import { ChevronDown, Play, RotateCcw } from 'lucide-react';
import type { HybridCatalog, HybridControlSnapshot, HybridPatch } from '../../shared/omo-hybrid-control';
import type { OmniRouteModel } from '../../shared/types';
import { HybridModelPicker, type HybridModelChoice } from './HybridModelPicker';

type Route = HybridControlSnapshot['routes'][number];
interface Props {
  route: Route; title: string; open: boolean; draft?: NonNullable<HybridPatch['routes']>[number];
  catalog: HybridCatalog | null; models: OmniRouteModel[]; classifications: Record<string, string>; loading: boolean;
  busy: boolean; canProbe: boolean; manual: boolean;
  onToggle: () => void; onSelect: (model: string) => void; onEffort: (effort: string) => void;
  onManual: (model: string) => void; onReset: () => void; onProbe: () => void; onReload: () => void;
}
const field = 'w-full rounded-lg border border-canvas-border bg-canvas-bg px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-brand-400';
const sourceLabels = { 'session-override': 'Riêng phiên', 'global-saved': 'Đã lưu chung', default: 'Mặc định OpenCode' };

export const OmoHybridRoleCard: React.FC<Props> = ({ route, title, open, draft, catalog, models, classifications, loading, busy, canProbe, manual, onToggle, onSelect, onEffort, onManual, onReset, onProbe, onReload }) => {
  const model = draft?.selection?.model ?? route.model;
  const [manualValue, setManualValue] = useState(model);
  const effort = draft?.selection?.effort ?? route.effort;
  const choices = useMemo(() => {
    if (!open) return [];
    const runtime = catalog?.models.filter(item => item.runtime === route.backend) ?? [];
    const combined = new Map<string, HybridModelChoice>(runtime.map(item => [item.ref, { ref: item.ref, name: item.name, group: route.backend === 'native' ? 'OmO Native' : 'OpenCode' }]));
    for (const item of models) {
      if (!item.available || classifications[item.fullModel] === 'other' || combined.has(item.fullModel)) continue;
      combined.set(item.fullModel, { ref: item.fullModel, name: item.name, group: `OmniRoute · ${item.provider}` });
    }
    return [...combined.values()];
  }, [open, catalog, models, classifications, route.backend]);
  const capability = catalog?.models.find(item => item.runtime === route.backend && item.ref === model);
  const supportedEfforts = capability?.efforts ?? [];
  const effortOptions = [...new Set(['default', ...supportedEfforts, effort])];
  return <section className={`min-w-0 self-start rounded-lg border ${open ? 'border-brand-500/30 bg-canvas-bg/35' : 'border-canvas-border bg-canvas-bg/20'}`}>
    <button type="button" aria-label={`Vai trò ${route.role}`} aria-expanded={open} aria-controls={`omo-role-${route.role}`} onClick={onToggle} className="flex w-full items-center gap-2 px-3 py-2.5 text-left">
      <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${open ? '' : '-rotate-90'}`} />
      <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-1.5"><span className="text-xs font-medium text-slate-100">{title}</span><span className={`rounded px-1.5 py-0.5 text-[9px] ${route.backend === 'native' ? 'bg-violet-500/10 text-violet-300' : 'bg-sky-500/10 text-sky-300'}`}>{route.backend === 'native' ? 'OmO Native' : 'OpenCode'}</span>{draft && <span className="text-[10px] text-amber-200">Chưa lưu</span>}</span><span className="mt-1 block truncate text-[11px] text-slate-500" title={model}>{model} · {effort}</span></span>
    </button>
    {open && <div id={`omo-role-${route.role}`} className="space-y-3 border-t border-canvas-border p-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
        <div className="min-w-0"><p className="mb-1.5 text-xs font-medium text-slate-200">Model hoặc combo</p><HybridModelPicker role={route.role} value={model} choices={choices} loading={loading} onSelect={value => { if (value === '__manual__') setManualValue(model); onSelect(value); }} onRetry={onReload} />{manual && <div className="mt-2 flex gap-2"><input aria-label={`Nhập model ${route.role}`} className={`${field} min-w-0 flex-1`} maxLength={240} value={manualValue} placeholder="provider/model" onChange={event => setManualValue(event.target.value)} /><button type="button" className="shrink-0 text-[11px] text-brand-300 disabled:opacity-40" disabled={!/^[a-zA-Z0-9_-]+\/[^\s#:\x00-\x1f]+$/.test(manualValue.trim())} onClick={() => onManual(manualValue.trim())}>Chọn model</button></div>}</div>
        <label className="text-xs font-medium text-slate-200">Mức suy luận<select aria-label={`Effort ${route.role}`} className={`${field} mt-1.5`} value={effort} disabled={loading && !capability} onChange={event => onEffort(event.target.value)}>{effortOptions.map(value => <option key={value} value={value}>{value === 'default' ? 'Mặc định model' : value}</option>)}</select></label>
      </div>
      <p className="text-[10px] leading-4 text-slate-500">{loading ? 'Đang tải danh sách model và mức suy luận…' : !capability ? 'Chưa có thông tin suy luận từ runtime cho model này. Có thể dùng mức mặc định.' : supportedEfforts.filter(value => value !== 'default').length ? `Mức suy luận do ${route.backend === 'native' ? 'OmO Native' : 'OpenCode'} công bố.` : 'Runtime không công bố mức suy luận tùy chỉnh cho model này.'}</p>
      <div className="flex flex-wrap items-center gap-2 border-t border-canvas-border pt-2 text-[11px]"><button type="button" disabled={busy} onClick={onReset} className="inline-flex items-center gap-1.5 text-slate-300 disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5" />Dùng cấu hình kế thừa</button><button type="button" disabled={!canProbe} onClick={onProbe} className="ml-auto inline-flex items-center gap-1.5 text-brand-300 disabled:opacity-40"><Play className="h-3.5 w-3.5" />Thử vai trò</button><span className="w-full text-[10px] text-slate-500">{draft?.action === 'reset' ? 'Sẽ xóa thiết lập riêng sau khi áp dụng.' : sourceLabels[route.source]}</span></div>
    </div>}
  </section>;
};
