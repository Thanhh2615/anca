import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { z } from 'zod';
import type { HybridOperation } from '../../shared/omo-hybrid-control';

interface Props { operation: HybridOperation; title: string; statusLabel: string; busy: boolean; onCancel: () => void; onReconcile: () => void; onPin: () => void; }
const comparisonVariant = z.object({ assigned: z.number(), accepted: z.number(), timedOut: z.number(), cancelled: z.number(), unknown: z.number(), tokensPerAccepted: z.number().nullable() });
const comparisonSchema = z.object({ A: comparisonVariant, B: comparisonVariant, pairedAccepted: z.number(), medianWallDeltaMs: z.number().nullable(), conclusion: z.string() });
const reasons: Record<string, string> = { cancelled: 'Lượt chạy đã dừng.', user: 'Bạn đã yêu cầu dừng.', deadline: 'Đã hết thời gian cho phép.', ownerShutdown: 'Plugin được nạp lại hoặc đóng.', transportTimeout: 'Runtime chưa phản hồi trong thời gian cho phép.', runtimeFailure: 'Runtime không hoàn tất lượt chạy.' };
const levels: Record<string, string> = { response: 'Phản hồi', tools: 'Đọc bằng tool', task: 'Bài Node.js', flow: 'Flow đầy đủ' };
const button = 'rounded-lg border border-canvas-border px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-slate-500 hover:bg-white/[0.04] transition-colors disabled:opacity-40';

const getStatusBadgeClass = (status: string, active: boolean) => {
  if (status === 'passed') return 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300';
  if (status === 'timedOut' || status === 'failed') return 'bg-rose-500/15 border border-rose-500/30 text-rose-300';
  if (status === 'incomplete' || status === 'outcomeUnknown') return 'bg-amber-500/15 border border-amber-500/30 text-amber-300';
  if (status === 'cancelled') return 'bg-slate-700/50 border border-slate-600 text-slate-400';
  if (active) return 'bg-sky-500/15 border border-sky-500/30 text-sky-300 animate-pulse';
  return 'bg-canvas-subtle border border-canvas-border text-slate-400';
};

export const OmoHybridOperationCard: React.FC<Props> = ({ operation, title, statusLabel, busy, onCancel, onReconcile, onPin }) => {
  const [open, setOpen] = useState(false);
  const active = ['queued', 'running', 'cancelling'].includes(operation.status);
  const comparison = comparisonSchema.safeParse(operation.comparison);
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="rounded-xl border border-canvas-border bg-canvas-card/60 transition-colors hover:border-slate-600">
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 p-3 rounded-xl hover:bg-white/[0.02] transition-colors [&::-webkit-details-marker]:hidden">
      <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${open ? '' : '-rotate-90'}`} />
      <span className="min-w-0 flex-1 text-xs font-semibold text-slate-200">{operation.kind === 'evaluation' ? 'So sánh A/B' : `${title} · ${levels[operation.level ?? ''] ?? 'Kiểm tra'}`}</span>
      <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${getStatusBadgeClass(operation.status, active)}`}>{statusLabel}</span>
      <span className="text-[11px] font-mono text-slate-400 px-2 py-0.5 rounded bg-canvas-subtle border border-canvas-border/50">{operation.elapsedMs === undefined ? 'Đang chạy' : `${Math.round(operation.elapsedMs / 1000)} giây`}</span>
    </summary>
    {open && <div className="space-y-3 border-t border-canvas-border p-3 text-[11px] text-slate-400">
      <p>{operation.reason ? reasons[operation.reason] ?? operation.reason : active ? 'Đang chờ runtime trả kết quả.' : 'Xem các kiểm tra và cấu hình bên dưới.'}{operation.cancellationReason ? ` ${reasons[operation.cancellationReason] ?? operation.cancellationReason}` : ''}</p>
      {operation.checks?.map(check => <p key={check.name}><span className={check.passed ? 'text-emerald-300' : 'text-amber-200'}>{check.passed ? 'Đạt' : 'Chưa đạt'}</span> · {check.name}</p>)}
      {comparison.success && <section className="space-y-2"><div className="grid gap-2 sm:grid-cols-2">{(['A', 'B'] as const).map(key => { const value = comparison.data[key]; return <div key={key} className="rounded-lg border border-canvas-border p-3"><p className="text-xs font-semibold text-slate-200">Cấu hình {key}: {value.accepted}/{value.assigned} bài đạt</p><p className="mt-1">Hết giờ: {value.timedOut} · Đã hủy: {value.cancelled} · Chưa rõ: {value.unknown}</p><p className="mt-1">Token / bài đạt: {value.tokensPerAccepted === null ? 'Chưa đủ dữ liệu' : Math.round(value.tokensPerAccepted).toLocaleString('vi-VN')}</p></div>; })}</div><p>{comparison.data.pairedAccepted} cặp cùng đạt. {comparison.data.medianWallDeltaMs === null ? 'Chưa đủ dữ liệu để so thời gian.' : `B chênh ${Math.round(comparison.data.medianWallDeltaMs / 1000)} giây so với A (trung vị; số âm là nhanh hơn).`}</p><p>{comparison.data.conclusion === 'qualityRegression' ? 'Có bài A đạt nhưng B không đạt: chất lượng bị giảm.' : 'Chưa đủ bằng chứng để kết luận cấu hình nào tốt hơn.'}</p></section>}
      <p>Token: {operation.usageCoverage === 'reported-partial' ? 'Có báo cáo một phần; chưa đại diện toàn bộ flow.' : 'Chưa có báo cáo đầy đủ.'} Chi phí thực tế: chưa xác định.</p>
      <div className="flex gap-2">{active && <button className={button} disabled={busy} onClick={onCancel}>Dừng lượt này</button>}{operation.status === 'outcomeUnknown' && <button className={button} disabled={busy} onClick={onReconcile}>Đối soát kết quả</button>}{!active && operation.status !== 'outcomeUnknown' && <button className={button} disabled={busy} onClick={onPin}>{operation.pinned ? 'Bỏ ghim bằng chứng' : 'Ghim bằng chứng'}</button>}</div>
      <details className="rounded-lg border border-canvas-border p-2"><summary className="cursor-pointer text-slate-300">Cấu hình và thông tin chẩn đoán</summary><div className="mt-2 space-y-2"><p>Mã lượt chạy (dùng để tra log): <span className="break-all font-mono">{operation.operationId}</span></p><p>Bắt đầu: {new Date(operation.startedAt).toLocaleString('vi-VN')}{operation.finishedAt ? ` · Kết thúc: ${new Date(operation.finishedAt).toLocaleString('vi-VN')}` : ''}</p><p>Phạm vi: {operation.configSnapshot.target.scope === 'global' ? 'Mặc định chung' : 'Riêng phiên'} · Phiên bản cấu hình: <span className="break-all font-mono">{operation.configSnapshot.revision}</span></p><div className="grid gap-1 sm:grid-cols-2">{operation.configSnapshot.routes.map(route => <p key={route.role} className="break-all">{route.role}: {route.model} · {route.effort}</p>)}</div><p>Phiên thực thi liên quan: {operation.ownedSessionIDs.length ? operation.ownedSessionIDs.join(', ') : 'Chưa ghi nhận.'}</p></div></details>
    </div>}
  </details>;
};
