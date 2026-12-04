import { Cpu, Workflow } from 'lucide-react';
import type { PiWorkerRunSummary } from '../../shared/pi-workers';

const roleLabels = { coder: 'Coder', debugger: 'Debugger', explorer: 'Explorer' };
const statusLabels = { running: 'Đang chạy', completed: 'Đã trả kết quả', failed: 'Thất bại', timeout: 'Hết thời gian', interrupted: 'Bị gián đoạn', unknown: 'Chưa rõ' };
const statusColors = { running: 'text-sky-300 border-sky-500/40', completed: 'text-emerald-300 border-emerald-500/30', failed: 'text-rose-300 border-rose-500/40', timeout: 'text-amber-300 border-amber-500/40', interrupted: 'text-amber-300 border-amber-500/40', unknown: 'text-slate-400 border-canvas-border' };

function duration(run: PiWorkerRunSummary): string {
  const seconds = run.status === 'running' ? (Date.now() - Date.parse(run.startedAt)) / 1000 : run.durationSeconds;
  if (seconds === null || !Number.isFinite(seconds)) return 'Chưa có thời gian';
  return seconds < 60 ? `${Math.max(0, Math.floor(seconds))} giây` : `${Math.floor(seconds / 60)}p ${Math.floor(seconds % 60)}s`;
}

// Parent edges are drawn only when the manifest contains that parent in this workflow.
function layoutRuns(runs: PiWorkerRunSummary[]) {
  const byId = new Map(runs.map(run => [run.id, run]));
  const depthOf = (run: PiWorkerRunSummary, seen: Set<string>): number => {
    if (!run.parentId || !byId.has(run.parentId) || seen.has(run.id)) return 0;
    seen.add(run.id);
    const parent = byId.get(run.parentId);
    return parent ? 1 + depthOf(parent, seen) : 0;
  };
  return runs.map((run, index) => ({ run, x: 300 + depthOf(run, new Set()) * 280, y: 28 + index * 126 }));
}

export function PiWorkflowGraph({ runs, selectedId, onSelect }: {
  runs: PiWorkerRunSummary[]; selectedId: string | null; onSelect: (run: PiWorkerRunSummary) => void;
}) {
  const nodes = layoutRuns(runs);
  const width = Math.max(620, ...nodes.map(node => node.x + 270));
  const height = Math.max(260, runs.length * 126 + 40);
  const center = Math.min(height, 500) / 2;
  return <div aria-label="Sơ đồ workflow Pi" className="max-h-[500px] overflow-auto rounded-xl border border-canvas-border bg-canvas-bg"
    style={{ backgroundImage: 'radial-gradient(#33415566 1px, transparent 1px)', backgroundSize: '20px 20px' }}>
    <div className="relative mx-auto" style={{ width, height }}>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0" width={width} height={height}>
        <defs><marker id="pi-edge-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7" fill="#64748b" /></marker></defs>
        {nodes.map(node => {
          const parent = nodes.find(candidate => candidate.run.id === node.run.parentId);
          if (node.run.parentId && !parent) return null;
          const startX = parent ? parent.x + 244 : 248;
          const startY = parent ? parent.y + 50 : center;
          const endY = node.y + 50;
          return <path key={node.run.id} d={`M${startX},${startY} C${startX + 28},${startY} ${node.x - 28},${endY} ${node.x - 4},${endY}`}
            fill="none" stroke={node.run.status === 'running' ? '#38bdf8' : '#64748b'} strokeWidth="1.5" markerEnd="url(#pi-edge-arrow)" />;
        })}
      </svg>
      <div className="absolute w-56 rounded-xl border border-brand-400/40 bg-canvas-panel p-4 shadow-lg" style={{ left: 24, top: center - 55 }}>
        <div className="flex items-center gap-2 text-sm font-semibold text-white"><Workflow className="h-4 w-4 text-brand-300" />Codex</div>
        <p className="mt-1 text-xs text-slate-300">Điều phối · Review · Nghiệm thu</p>
        <p className="mt-2 text-[11px] text-slate-500">{runs.length ? `${runs.length} lượt giao worker` : 'Chưa giao worker'}</p>
      </div>
      {nodes.map(({ run, x, y }) => <button key={run.id} type="button" aria-pressed={selectedId === run.id} onClick={() => onSelect(run)}
        className={`absolute h-[104px] w-[244px] rounded-xl border bg-canvas-card p-3 text-left shadow-md transition hover:bg-canvas-cardHover ${selectedId === run.id ? 'ring-2 ring-brand-400 border-brand-400' : statusColors[run.status]}`}
        style={{ left: x, top: y }}>
        <div className="flex items-center justify-between gap-2 text-[11px]"><span className="flex items-center gap-1.5 font-semibold text-slate-100"><Cpu className="h-3.5 w-3.5" />{roleLabels[run.role]}</span><span className={statusColors[run.status]}>{statusLabels[run.status]}</span></div>
        <p className="mt-1 truncate text-xs text-slate-200" title={run.title}>{run.title}</p>
        <p className="mt-1 truncate text-[11px] text-slate-400" title={run.model}>{run.model} · {run.thinking}</p>
        <div className="mt-1 flex justify-between text-[10px] text-slate-500"><span>{duration(run)}</span><span>{run.parentId && !runs.some(parent => parent.id === run.parentId) ? 'Thiếu bản ghi cha' : run.tokens ? `${run.tokens.total.toLocaleString('vi-VN')} token` : 'Chưa có token'}</span></div>
      </button>)}
      {runs.length === 0 && <div className="absolute left-[300px] top-[90px] w-64 text-xs leading-5 text-slate-400">Các lượt Codex giao sẽ xuất hiện tại đây cùng model, trạng thái và thời gian thực tế.</div>}
    </div>
  </div>;
}
