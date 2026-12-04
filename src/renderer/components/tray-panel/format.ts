import type { TrayQuotaLimit } from '../../../shared/tray-panel';

export const quotaStatuses = {
  OK: { label: 'Còn quota', color: 'text-emerald-400' },
  EXHAUSTED: { label: 'Hết quota', color: 'text-rose-400' },
  ERROR: { label: 'Lỗi kiểm tra', color: 'text-amber-400' },
  UNKNOWN: { label: 'Chưa xác minh', color: 'text-slate-400' },
};

export function formatQuotaRemaining(limit: TrayQuotaLimit): string {
  if (limit.unit === 'percent') return `${limit.remainingPercent.toFixed(1)}%`;
  if (limit.unit === 'usd') return `$${limit.remaining.toFixed(2)}`;
  return limit.remaining.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
}

export function formatPoolPercent(percent: number | null): string {
  if (percent === null || !Number.isFinite(percent)) return 'Chưa xác minh';
  return `${Number(percent.toFixed(1)).toLocaleString('vi-VN')}%`;
}
