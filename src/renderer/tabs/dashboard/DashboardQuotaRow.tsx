import { Check, Copy } from 'lucide-react';
import type { QuotaAccount } from '../../../shared/types';
import { formatRelativeTime } from '../../utils/timeFormat';
import {
  type DashboardQuotaWindow,
  formatResetCountdown,
  getMonthlyQuotaWindow,
  getQuotaSnapshot,
} from './selectors';

const PROVIDER_TAGS: Record<string, { label: string; className: string }> = {
  commandcode: {
    label: 'Command Code',
    className: 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20',
  },
  opencode: {
    label: 'OpenCode',
    className: 'bg-purple-500/10 text-purple-400 border border-purple-500/20',
  },
  codex: {
    label: 'Codex',
    className: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20',
  },
  claude: {
    label: 'Claude',
    className: 'bg-amber-500/10 text-amber-400 border border-amber-500/20',
  },
};

const getAccountStatusInfo = (status?: string | null) => {
  switch (status) {
    case 'OK':
      return { label: 'Hoạt động', dotClass: 'bg-emerald-400', textClass: 'text-emerald-400' };
    case 'EXHAUSTED':
      return { label: 'Hết quota', dotClass: 'bg-rose-400', textClass: 'text-rose-400' };
    case 'ERROR':
      return { label: 'Lỗi auth', dotClass: 'bg-amber-400', textClass: 'text-amber-400' };
    default:
      return { label: 'Chưa check', dotClass: 'bg-slate-500', textClass: 'text-slate-400' };
  }
};

const DashboardQuotaCell = ({
  window,
  provider,
  accountStatus,
  nowMs,
}: {
  window: DashboardQuotaWindow | undefined;
  provider: string;
  accountStatus: string | undefined;
  nowMs: number;
}) => {
  if (!window || window.cap <= 0) {
    if (accountStatus === 'ERROR') {
      return (
        <div className="flex items-center justify-center py-0.5" title="Chưa đọc được hạn mức do lỗi xác thực hoặc kết nối">
          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 text-amber-400/90 border border-amber-500/20">
            Lỗi auth
          </span>
        </div>
      );
    }
    return (
      <div className="flex items-center justify-center py-0.5" title="Chưa có dữ liệu hạn mức">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/40 border border-dashed border-slate-700/50 text-[10px] font-medium text-slate-500/80 select-none">
          <span className="w-1 h-1 rounded-full bg-slate-600/70 shrink-0" />
          <span>chưa có dữ liệu</span>
        </span>
      </div>
    );
  }

  const remaining = Math.max(0, window.cap - window.used);
  const remainingPct = window.cap > 0 ? Math.min(100, Math.max(0, (remaining / window.cap) * 100)) : 0;
  const isExceeded = window.exceeded === true || window.used >= window.cap || remaining <= 0;
  const isOpenCode = provider === 'opencode';

  const textClass = isExceeded
    ? 'text-rose-400 font-bold'
    : remainingPct <= 25
    ? 'text-amber-400 font-semibold'
    : 'text-emerald-400 font-semibold';

  const barClass = isExceeded
    ? 'bg-gradient-to-r from-rose-600 to-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.35)]'
    : remainingPct <= 25
    ? 'bg-gradient-to-r from-amber-500 to-orange-400 shadow-[0_0_8px_rgba(245,158,11,0.3)]'
    : 'bg-gradient-to-r from-emerald-500 to-teal-400 shadow-[0_0_8px_rgba(16,185,129,0.3)]';

  // OpenCode meters represent usage allowance in % (not raw dollar microcents).
  const remainingLabel = isOpenCode
    ? `${remainingPct.toFixed(0)}%`
    : window.unit === 'percent'
    ? `${Math.round(remaining)}%`
    : `$${remaining.toFixed(2)}`;

  const capLabel = isOpenCode
    ? '100%'
    : window.unit === 'percent'
    ? `${Math.round(window.cap)}%`
    : `$${window.cap.toFixed(2)}`;

  const countdown = formatResetCountdown(window.resetAt, nowMs);

  const tooltip = isOpenCode
    ? `OpenCode Quota: còn ${remainingPct.toFixed(1)}% (đã dùng ${(100 - remainingPct).toFixed(1)}%)${countdown ? ` · Reset: ${countdown}` : ''}`
    : `Còn lại: ${remainingLabel} / ${capLabel} (${remainingPct.toFixed(0)}%)${countdown ? ` · Reset: ${countdown}` : ''}`;

  return (
    <div
      className="flex items-center justify-center gap-2 py-0.5 cursor-default group/cell"
      title={tooltip}
    >
      <span className={`text-xs font-mono font-tabular text-right w-11 sm:w-12 shrink-0 ${textClass}`}>
        {remainingLabel}
      </span>
      <div className="w-11 sm:w-14 h-1.5 rounded-full bg-slate-900/90 border border-white/[0.08] shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)] overflow-hidden shrink-0">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barClass}`}
          style={{ width: `${isExceeded ? 0 : Math.round(remainingPct)}%` }}
        />
      </div>
    </div>
  );
};

export const DashboardQuotaRow = ({
  account,
  copiedId,
  onNavigate,
  onCopy,
}: {
  account: QuotaAccount;
  copiedId: string | null;
  onNavigate: () => void;
  onCopy: () => void;
}) => {
  const snapshot = getQuotaSnapshot(account);
  const monthlyWindow = getMonthlyQuotaWindow(snapshot);
  const provTag = PROVIDER_TAGS[account.provider] || {
    label: account.provider,
    className: 'bg-slate-500/10 text-slate-300 border border-slate-500/20',
  };
  const statusInfo = getAccountStatusInfo(account.lastStatus);

  return (
    <div className="grid grid-cols-[minmax(0,2.2fr)_repeat(3,minmax(0,1fr))] items-center gap-2 px-3.5 py-2 hover:bg-canvas-cardHover/60 transition-all group">
      <div className="min-w-0 pr-1 pl-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onNavigate}
            className="text-xs font-medium text-slate-200 hover:text-cyan-300 transition-colors truncate text-left"
            title={`Mở trang kiểm tra quota cho ${account.name}`}
          >
            {account.name}
          </button>
          <button
            type="button"
            onClick={onCopy}
            className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-slate-200 transition-all p-0.5 shrink-0"
            title="Sao chép tên / email"
          >
            {copiedId === `quota-${account.id}` ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>
        </div>
        <div className="flex items-center gap-1.5 mt-0.5 text-[10px]">
          <span className={`px-1.5 py-0.2 rounded text-[9px] font-medium leading-none ${provTag.className}`}>
            {provTag.label}
          </span>
          <span className="text-slate-600">·</span>
          <span
            className={`inline-flex items-center gap-1 font-medium ${statusInfo.textClass}`}
            title={account.lastCheckedAt ? `Check gần nhất: ${formatRelativeTime(account.lastCheckedAt)}` : 'Chưa check'}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotClass}`} />
            <span>{statusInfo.label}</span>
          </span>
        </div>
      </div>

      <DashboardQuotaCell window={snapshot?.fiveHour} provider={account.provider} accountStatus={account.lastStatus} nowMs={Date.now()} />
      <DashboardQuotaCell window={snapshot?.weekly} provider={account.provider} accountStatus={account.lastStatus} nowMs={Date.now()} />
      <DashboardQuotaCell window={monthlyWindow} provider={account.provider} accountStatus={account.lastStatus} nowMs={Date.now()} />
    </div>
  );
};
