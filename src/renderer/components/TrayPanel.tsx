import React, { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  Gauge,
  Keyboard,
  Loader2,
  Maximize2,
  Minus,
  Power,
  RefreshCw,
  Server,
  Square,
  X,
} from 'lucide-react';
import type {
  TrayQuotaAccount,
  TrayQuotaLimit,
} from '../../shared/tray-panel';
import type { CockpitControlSnapshot } from '../../shared/cockpit';
import { formatRelativeTime } from '../utils/timeFormat';
import ancaLogo from '../../../assets/anca.png';
import { QuickAccountLookup } from './QuickAccountLookup';
import { formatPoolPercent, formatQuotaRemaining, quotaStatuses } from './tray-panel/format';
import { RecentCallRow, TrayAccountQuotaMicro, TrayCockpitPoolMicro, TrayRecentCallMicro } from './tray-panel/TrayPanelViews';
import { useTrayPanelController } from './tray-panel/useTrayPanelController';
import type { TrayProviderFilter } from './tray-panel/useTrayPanelController';

const providerLabels = {
  commandcode: 'Command Code',
  opencode: 'OpenCode',
  codex: 'ChatGPT Codex',
  claude: 'Claude (Claude2Api)',
};

// Electron supports this window property beyond the browser CSS type definitions.
interface WindowRegionStyle extends CSSProperties {
  WebkitAppRegion: 'drag' | 'no-drag';
}
const headerDragStyle: WindowRegionStyle = { WebkitAppRegion: 'drag' };
const closeButtonStyle: WindowRegionStyle = { WebkitAppRegion: 'no-drag' };
const resizeHandleStyle: WindowRegionStyle = { WebkitAppRegion: 'no-drag' };


function QuotaLimit({ limit }: { limit: TrayQuotaLimit }) {
  const color =
    limit.remainingPercent <= 0
      ? 'bg-rose-400'
      : limit.remainingPercent < 25
      ? 'bg-amber-400'
      : 'bg-emerald-400';
  const resetLabel = limit.resetAt
    ? new Date(limit.resetAt).toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
      })
    : null;
  return (
    <div className="min-w-0" title={resetLabel ? `Reset: ${resetLabel}` : 'Chưa có lịch reset'}>
      <div className="mb-1 flex items-center justify-between gap-1 text-[10px]">
        <span className="font-medium text-slate-400">{limit.label}</span>
        <span className="font-semibold tabular-nums text-slate-100">
          {formatQuotaRemaining(limit)}
        </span>
      </div>
      <div
        className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden"
        role="meter"
        aria-label={`Quota ${limit.label} còn lại`}
        aria-valuenow={limit.remainingPercent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full ${color} transition-[width] duration-300 shadow-sm`}
          style={{ width: `${limit.remainingPercent}%` }}
        />
      </div>
      {resetLabel && (
        <div className="mt-1 truncate text-[9px] text-slate-400">Reset {resetLabel}</div>
      )}
    </div>
  );
}

function QuotaAccountCard({
  account,
  recentlyUsed,
  checking,
  onCheck,
  compact = false,
  active = false,
  cardRef,
  onClick,
}: {
  account: TrayQuotaAccount;
  recentlyUsed: boolean;
  checking: boolean;
  onCheck: () => void;
  compact?: boolean;
  active?: boolean;
  cardRef?: (node: HTMLElement | null) => void;
  onClick?: () => void;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyResetTimer = useRef<number | null>(null);
  const email = account.name.trim();
  const hasEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const status = quotaStatuses[account.status];
  useEffect(
    () => () => {
      if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
    },
    []
  );
  const copyEmail = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (!hasEmail) return;
    try {
      await navigator.clipboard.writeText(email);
      setCopyState('copied');
      if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
      copyResetTimer.current = window.setTimeout(() => setCopyState('idle'), 1200);
    } catch {
      setCopyState('error');
    }
  };
  return (
    <article
      ref={cardRef}
      tabIndex={-1}
      onClick={onClick}
      className={`rounded-xl border outline-none transition-all duration-200 ${
        onClick ? 'cursor-pointer' : ''
      } ${compact ? 'p-2.5' : 'p-3'} ${
        active
          ? 'border-indigo-500/70 bg-gradient-to-b from-[#1a1d28] to-[#151821] shadow-[0_0_14px_rgba(94,106,210,0.18)] ring-1 ring-indigo-500/30'
          : recentlyUsed
          ? 'border-indigo-500/40 bg-[#151821] hover:border-indigo-500/60 hover:bg-[#1a1d28]'
          : 'border-[#252936] bg-[#151821] hover:border-[#373e52] hover:bg-[#1a1d28]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="min-w-0 truncate text-[11px] font-semibold text-slate-100"
              title={account.name}
            >
              {account.name}
            </span>
            {hasEmail && (
              <button
                type="button"
                onClick={copyEmail}
                aria-label={`${copyState === 'copied' ? 'Đã sao chép' : 'Sao chép'} email ${email}`}
                title={copyState === 'copied' ? 'Đã sao chép email' : 'Sao chép email'}
                className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-white/5 hover:text-indigo-300"
              >
                {copyState === 'copied' ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
          <div className="mt-0.5 text-[9px] text-slate-400">
            {providerLabels[account.provider]}
            {recentlyUsed && <span className="ml-1.5 text-indigo-300">Vừa tra cứu</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onCheck();
            }}
            disabled={checking}
            aria-label={`${checking ? 'Đang kiểm tra quota' : 'Kiểm tra quota'} ${account.name}`}
            title={checking ? 'Đang kiểm tra quota...' : `Kiểm tra quota ${account.name}`}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/5 hover:text-indigo-300 disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
          </button>
          <span className={`text-[9px] font-semibold ${status.color}`}>{status.label}</span>
        </div>
      </div>
      {copyState === 'error' && (
        <p role="status" className="mt-1 text-[9px] text-amber-400">
          Không sao chép được email. Vui lòng thử lại.
        </p>
      )}
      {account.limits.length > 0 ? (
        <div
          className={`${compact ? 'mt-2.5 gap-2.5' : 'mt-3 gap-3'} grid ${
            account.limits.length === 1
              ? 'grid-cols-1'
              : account.limits.length === 2
              ? 'grid-cols-2'
              : 'grid-cols-3'
          } ${account.status === 'ERROR' || account.status === 'UNKNOWN' ? 'opacity-50' : ''}`}
        >
          {account.limits.map((limit) => (
            <QuotaLimit key={limit.label} limit={limit} />
          ))}
        </div>
      ) : (
        <div className="mt-2 text-[10px] text-slate-400">
          {account.status === 'ERROR'
            ? 'Mở Quota để xem lỗi hoặc kết nối lại.'
            : 'Chưa có dữ liệu hạn mức.'}
        </div>
      )}
      <div
        className={`${compact ? 'mt-1.5' : 'mt-2'} flex items-center gap-1 text-[9px] text-slate-400`}
      >
        <Clock3 className="h-2.5 w-2.5" />
        {account.checkedAt
          ? `Đã kiểm tra ${formatRelativeTime(account.checkedAt)}`
          : 'Chưa kiểm tra'}
      </div>
    </article>
  );
}

function TrayCockpitPoolCard({
  pool,
  refreshing,
  onRefresh,
  onOpenCockpit,
  compact = false,
}: {
  pool: CockpitControlSnapshot['pool'] | null;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenCockpit: () => void;
  compact?: boolean;
}) {
  if (!pool || !pool.configured) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 px-4 py-3 text-center text-[11px] text-slate-500">
        Chưa có cấu hình API pool trong Cockpit.
        <button
          type="button"
          onClick={onOpenCockpit}
          className="mt-2 block w-full text-indigo-400 hover:text-indigo-300"
        >
          Mở Cockpit Tools <ChevronRight className="inline h-3 w-3" />
        </button>
      </div>
    );
  }

  const quota = pool.quota;
  const connectionLabels: Record<string, { label: string; color: string }> = {
    ONLINE: { label: 'Đang trực tuyến', color: 'text-emerald-400 bg-emerald-500/10' },
    OFFLINE: { label: 'Ngoại tuyến', color: 'text-amber-400 bg-amber-500/10' },
    DISABLED: { label: 'Đã tắt', color: 'text-slate-400 bg-white/5' },
    UNAVAILABLE: { label: 'Chưa xác minh', color: 'text-amber-400 bg-amber-500/10' },
  };
  const conn = connectionLabels[pool.connection] ?? {
    label: pool.connection,
    color: 'text-slate-400 bg-white/5',
  };

  const fiveHourRemaining = quota?.fiveHourRemainingPercent ?? null;
  const fiveHourCap = quota?.fiveHourCapacityPercent ?? null;
  const fiveHourBarPercent =
    fiveHourRemaining !== null && fiveHourCap !== null && fiveHourCap > 0
      ? Math.min(100, Math.max(0, (fiveHourRemaining / fiveHourCap) * 100))
      : 0;
  const fiveHourColor =
    fiveHourBarPercent <= 0
      ? 'bg-rose-400'
      : fiveHourBarPercent < 25
      ? 'bg-amber-400'
      : 'bg-emerald-400';

  const weeklyRemaining = quota?.weeklyRemainingPercent ?? null;
  const weeklyCap = quota?.weeklyCapacityPercent ?? null;
  const weeklyBarPercent =
    weeklyRemaining !== null && weeklyCap !== null && weeklyCap > 0
      ? Math.min(100, Math.max(0, (weeklyRemaining / weeklyCap) * 100))
      : 0;
  const weeklyColor =
    weeklyBarPercent <= 0
      ? 'bg-rose-400'
      : weeklyBarPercent < 25
      ? 'bg-amber-400'
      : 'bg-emerald-400';

  const updateDate = quota?.updatedAt ? new Date(quota.updatedAt) : null;
  const updateLabel = updateDate
    ? updateDate.toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : null;

  return (
    <article
      className={`rounded-xl border bg-[#151821] ${
        compact ? 'p-2.5' : 'p-3'
      } border-[#252936] shadow-subtle`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-100">
              Quota Pool
            </span>
            <span className={`rounded px-1.5 py-0.5 text-[8px] font-medium ${conn.color}`}>
              {conn.label}
            </span>
          </div>
          {quota ? (
            <p className="mt-0.5 truncate text-[9px] text-slate-400">
              {quota.availableAccountCount} khả dụng · {quota.abnormalAccountCount} bất thường ·{' '}
              {quota.cooldownAccountCount} chờ phục hồi · {quota.missingAccountCount} thiếu dữ liệu
            </p>
          ) : (
            <p className="mt-0.5 text-[9px] text-slate-400">
              {pool.memberCount} tài khoản trong pool
              {pool.pausedCount > 0 ? ` · ${pool.pausedCount} tạm dừng` : ''}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Yêu cầu Cockpit kiểm tra"
            title={refreshing ? 'Đang gửi yêu cầu...' : 'Yêu cầu Cockpit kiểm tra'}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/5 hover:text-indigo-300 disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 2 Meters */}
      {quota ? (
        <div className={`${compact ? 'mt-2.5 gap-2.5' : 'mt-3 gap-3'} grid grid-cols-2`}>
          {/* 5 giờ */}
          <div className="min-w-0">
            <div className="mb-1 flex items-baseline justify-between gap-1 text-[10px]">
              <span className="font-medium text-slate-400">5 giờ</span>
              <span className="font-semibold tabular-nums text-slate-100 text-[9px]">
                {quota.stale
                  ? 'Chưa xác minh'
                  : `${formatPoolPercent(fiveHourRemaining)} / ${formatPoolPercent(fiveHourCap)}`}
              </span>
            </div>
            <div
              className="h-1 rounded-full bg-white/[0.12] overflow-hidden"
              role="meter"
              aria-label="Quota pool 5 giờ"
              aria-valuenow={fiveHourBarPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`h-full rounded-full ${fiveHourColor} transition-[width] duration-300`}
                style={{ width: `${fiveHourBarPercent}%` }}
              />
            </div>
            <div className="mt-1 truncate text-[9px] text-slate-400">
              {quota.stale ? 'Dữ liệu cũ' : `${formatPoolPercent(fiveHourRemaining)} còn lại`}
            </div>
          </div>

          {/* Tuần */}
          <div className="min-w-0">
            <div className="mb-1 flex items-baseline justify-between gap-1 text-[10px]">
              <span className="font-medium text-slate-400">Tuần</span>
              <span className="font-semibold tabular-nums text-slate-100 text-[9px]">
                {quota.stale
                  ? 'Chưa xác minh'
                  : `${formatPoolPercent(weeklyRemaining)} / ${formatPoolPercent(weeklyCap)}`}
              </span>
            </div>
            <div
              className="h-1 rounded-full bg-white/[0.12] overflow-hidden"
              role="meter"
              aria-label="Quota pool tuần"
              aria-valuenow={weeklyBarPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`h-full rounded-full ${weeklyColor} transition-[width] duration-300`}
                style={{ width: `${weeklyBarPercent}%` }}
              />
            </div>
            <div className="mt-1 truncate text-[9px] text-slate-400">
              {quota.stale ? 'Dữ liệu cũ' : `${formatPoolPercent(weeklyRemaining)} còn lại`}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-2 text-[10px] text-slate-400">
          Chưa có tổng quota được Cockpit xác nhận. Dịch vụ có thể thiếu key đủ quyền hoặc chưa kết nối.
        </div>
      )}

      {/* Footer */}
      <div
        className={`${compact ? 'mt-2' : 'mt-2.5'} flex items-center justify-between text-[9px] text-slate-500`}
      >
        <div className="flex items-center gap-1">
          <Clock3 className="h-2.5 w-2.5" />
          <span>{updateLabel ? `Cập nhật: ${updateLabel}` : 'Chưa có ngày cập nhật'}</span>
          {quota?.stale && <span className="text-amber-400">· Dữ liệu lưu đã cũ</span>}
        </div>
        <button
          type="button"
          onClick={onOpenCockpit}
          className="text-indigo-400 hover:text-indigo-300 text-[9px]"
        >
          Mở Cockpit <ChevronRight className="inline h-2.5 w-2.5" />
        </button>
      </div>
    </article>
  );
}


class TrayPanelErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[TrayPanel] UI render error caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="flex h-screen w-screen flex-col items-center justify-center p-4 bg-[#0c0d11] text-slate-300 border border-[#252936] select-none">
          <div className="text-xs font-semibold text-rose-400 mb-1">Giao diện gặp sự cố khi hiển thị</div>
          <div className="text-[10px] text-slate-500 max-w-[280px] text-center truncate mb-3">
            {this.state.error?.message || 'Lỗi không xác định'}
          </div>
          <button
            type="button"
            style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
            onClick={() => this.setState({ hasError: false, error: null })}
            className="rounded bg-indigo-600 px-3 py-1 text-[11px] text-white font-medium hover:bg-indigo-500"
          >
            Thử tải lại giao diện
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

function TrayPanelInner() {
  const {
    snapshot, checkingAccountIds, isHovered, quotaTab, cockpitRefreshing,
    translucent, panelMode, collapsed, quotaList, mainRef, wrapperRef, accountCardRefs,
    dimensions, baseWidth, baseHeight, contentScale, cornerResizeStyle,
    switchQuotaTab, filteredAccounts, safeAccountIndex, targetAccount,
    providerFilter, setProviderFilter, providerCounts,
    handlePrevAccount, handleNextAccount,
    handleRefreshCockpit, handleOpenCockpitTools, latestCall, notice,
    handlePointerEnter, handlePointerLeave, toggleTranslucent, switchMode,
    performAction, checkQuotas, checkQuotaAccount, checking,
    handleResizePointerDown, handleResetSize, setAccountIndex, setActionError,
  } = useTrayPanelController();

  const isCompact = dimensions.width < 420;
  const isVeryCompact = dimensions.width < 350;
  const showMicroLabel = !isCompact || (!isVeryCompact && panelMode === 'micro');
  const showMiniLabel = !isCompact || (!isVeryCompact && panelMode === 'mini');
  const showFullLabel = !isCompact || (!isVeryCompact && panelMode === 'full');

  const renderProviderFilterTabs = () => {
    const tabs: Array<{
      key: TrayProviderFilter;
      label: React.ReactNode;
      title: string;
      count: number;
      activeClass: string;
    }> = [
      {
        key: 'ALL',
        label: <span>Tất cả</span>,
        title: 'Tất cả tài khoản',
        count: providerCounts.ALL,
        activeClass: 'bg-indigo-600 text-white font-semibold shadow-xs',
      },
      {
        key: 'codex',
        label: <span>Codex</span>,
        title: 'ChatGPT Codex',
        count: providerCounts.codex,
        activeClass: 'bg-emerald-600 text-white font-semibold shadow-xs',
      },
      {
        key: 'claude',
        label: (
          <span>
            Claude<span className={isCompact ? 'hidden' : 'inline'}>2API</span>
          </span>
        ),
        title: 'Claude (Claude2API)',
        count: providerCounts.claude,
        activeClass: 'bg-amber-600 text-white font-semibold shadow-xs',
      },
      {
        key: 'commandcode',
        label: (
          <span>
            Command<span className={isCompact ? 'hidden' : 'inline'}>Code</span>
          </span>
        ),
        title: 'Command Code',
        count: providerCounts.commandcode,
        activeClass: 'bg-cyan-600 text-white font-semibold shadow-xs',
      },
    ];

    if (providerCounts.opencode > 0 || providerFilter === 'opencode') {
      tabs.push({
        key: 'opencode',
        label: <span>OpenCode</span>,
        title: 'OpenCode',
        count: providerCounts.opencode,
        activeClass: 'bg-purple-600 text-white font-semibold shadow-xs',
      });
    }

    return (
      <div
        role="tablist"
        aria-label="Phân loại tài khoản"
        className="mb-2.5 flex items-center gap-1 overflow-x-auto pb-0.5 select-none [scrollbar-width:none] [-ms-overflow-style:none]"
      >
        {tabs.map((tab) => {
          const isSelected = providerFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              title={tab.title}
              onClick={() => setProviderFilter(tab.key)}
              className={`flex shrink-0 items-center gap-1 rounded-md ${
                isCompact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[9.5px]'
              } font-medium transition-all outline-none focus:outline-none ${
                isSelected
                  ? tab.activeClass
                  : 'border border-[#252936] bg-[#12141a] text-slate-400 hover:border-[#373e52] hover:bg-[#1a1d28] hover:text-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1 text-[8px] font-mono leading-tight tabular-nums ${
                  isSelected ? 'bg-white/20 text-white' : 'bg-white/[0.08] text-slate-400'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const renderSectionHeader = () => (
    <div className="mb-2 flex items-center justify-between gap-1 min-w-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <Gauge className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
        <div className="inline-flex shrink-0 items-center rounded-lg border border-[#252936] bg-[#12141a] p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => switchQuotaTab('accounts')}
            className={`shrink-0 rounded-md ${isCompact ? 'px-1.5' : 'px-2'} py-0.5 font-medium transition-colors ${
              quotaTab === 'accounts'
                ? 'bg-[#202432] text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {snapshot?.totalAccounts ?? 0} {isCompact ? 'TK' : 'tài khoản'}
          </button>
          <button
            type="button"
            onClick={() => switchQuotaTab('cockpit')}
            className={`shrink-0 rounded-md ${isCompact ? 'px-1.5' : 'px-2'} py-0.5 font-medium transition-colors ${
              quotaTab === 'cockpit'
                ? 'bg-[#202432] text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            API Cockpit
          </button>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {quotaTab === 'accounts' && filteredAccounts.length > 0 && (
          <div className="flex items-center gap-0.5 rounded-lg border border-[#252936] bg-[#12141a] px-1 py-0.5 text-[9px] text-slate-400">
            <button
              type="button"
              onClick={handlePrevAccount}
              disabled={filteredAccounts.length <= 1}
              aria-label="Tài khoản trước"
              title="Tài khoản trước"
              className="rounded p-0.5 hover:bg-white/10 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>
            <span className="font-mono tabular-nums px-0.5 text-slate-300">
              {safeAccountIndex + 1}/{filteredAccounts.length}
            </span>
            <button
              type="button"
              onClick={handleNextAccount}
              disabled={filteredAccounts.length <= 1}
              aria-label="Tài khoản tiếp theo"
              title="Tài khoản tiếp theo"
              className="rounded p-0.5 hover:bg-white/10 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() =>
            void performAction(quotaTab === 'cockpit' ? 'open-cockpit' : 'open-quota')
          }
          className="shrink-0 rounded p-0.5 text-slate-500 transition-colors hover:text-indigo-300"
          aria-label={
            quotaTab === 'cockpit'
              ? 'Mở Cockpit đầy đủ ở Anca'
              : 'Mở danh sách quota đầy đủ'
          }
          title={
            quotaTab === 'cockpit'
              ? 'Mở tab API Cockpit trong Anca'
              : 'Mở Kiểm Tra Quota trong Anca'
          }
        >
          <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <main
      ref={mainRef}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      style={{ overflow: 'clip' }}
      className={`relative flex h-screen w-screen flex-col overflow-clip border bg-[#0c0d11] text-slate-200 transition-colors duration-200 ${panelMode === 'micro' ? 'items-center justify-center' : ''} ${
        isHovered ? 'border-indigo-500/50 shadow-2xl' : 'border-[#252936]'
      }`}
      aria-label="Anca xem nhanh"
    >
      <div
        ref={wrapperRef}
        className="flex h-full w-full flex-col overflow-clip"
        style={
          panelMode === 'micro' || (panelMode === 'mini' && contentScale !== 1)
            ? {
                width: baseWidth,
                height: baseHeight,
                zoom: contentScale,
                flexShrink: panelMode === 'micro' ? 0 : undefined,
                overflow: 'clip',
              }
            : { overflow: 'clip' }
        }
      >
        <header
          style={headerDragStyle}
          className={`flex shrink-0 items-center justify-between border-b border-[#252936] bg-[#12141a] ${
            panelMode === 'micro' ? 'h-9 py-0 px-6' : collapsed ? 'py-2.5 px-4' : 'py-3 px-4'
          } select-none`}
        >
          {panelMode === 'micro' ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                style={closeButtonStyle}
                onClick={() => void performAction('open-app')}
                aria-label="Mở Anca"
                title="Mở Anca"
                className="relative shrink-0 rounded-md transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-1 focus-visible:outline-indigo-400"
              >
                <img src={ancaLogo} alt="" className="h-5 w-5 rounded-md shadow-subtle ring-1 ring-white/10" />
                <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 z-50 block h-1.5 w-1.5 rounded-full bg-emerald-500 ring-1 ring-[#0c0d11]" />
              </button>

              {/* Tab switcher: Accounts vs Cockpit */}
              <div
                style={closeButtonStyle}
                className="inline-flex shrink-0 items-center rounded-lg border border-[#252936] bg-[#0c0d12] p-0.5 text-[9.5px]"
              >
                <button
                  type="button"
                  style={closeButtonStyle}
                  onClick={() => switchQuotaTab('accounts')}
                  className={`whitespace-nowrap shrink-0 rounded px-1.5 py-0.5 font-medium transition-colors outline-none focus:outline-none ${
                    quotaTab === 'accounts'
                      ? 'bg-indigo-600 text-white shadow-xs font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {snapshot?.totalAccounts ?? 0} TK
                </button>
                <button
                  type="button"
                  style={closeButtonStyle}
                  onClick={() => switchQuotaTab('cockpit')}
                  className={`whitespace-nowrap shrink-0 rounded px-1.5 py-0.5 font-medium transition-colors outline-none focus:outline-none ${
                    quotaTab === 'cockpit'
                      ? 'bg-indigo-600 text-white shadow-xs font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Cockpit
                </button>
              </div>

              {/* Navigation for accounts tab */}
              {quotaTab === 'accounts' && filteredAccounts.length > 0 && (
                <div
                  style={closeButtonStyle}
                  className="flex shrink-0 items-center gap-0.5 rounded-md border border-[#252936] bg-[#0c0d12] px-1 py-0.5 text-[9px] text-slate-400"
                >
                  <button
                    type="button"
                    style={closeButtonStyle}
                    onClick={handlePrevAccount}
                    disabled={filteredAccounts.length <= 1}
                    aria-label="Tài khoản trước"
                    title="Tài khoản trước"
                    className="rounded p-0.5 hover:bg-white/10 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                  >
                    <ChevronLeft className="h-2.5 w-2.5" />
                  </button>
                  <span className="font-mono tabular-nums px-0.5 text-slate-300">
                    {safeAccountIndex + 1}/{filteredAccounts.length}
                  </span>
                  <button
                    type="button"
                    style={closeButtonStyle}
                    onClick={handleNextAccount}
                    disabled={filteredAccounts.length <= 1}
                    aria-label="Tài khoản tiếp theo"
                    title="Tài khoản tiếp theo"
                    className="rounded p-0.5 hover:bg-white/10 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                  >
                    <ChevronRight className="h-2.5 w-2.5" />
                  </button>
                </div>
              )}

              {/* Refresh button for cockpit tab */}
              {quotaTab === 'cockpit' && (
                <button
                  type="button"
                  style={closeButtonStyle}
                  onClick={() => void handleRefreshCockpit()}
                  disabled={cockpitRefreshing || Boolean(snapshot?.cockpitRefreshing)}
                  aria-label="Làm mới Cockpit"
                  title="Làm mới Cockpit"
                  className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-white/5 hover:text-indigo-300 disabled:cursor-wait disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${cockpitRefreshing || Boolean(snapshot?.cockpitRefreshing) ? 'animate-spin' : ''}`} />
                </button>
              )}

              {/* Arrow button to open in main app */}
              <button
                type="button"
                style={closeButtonStyle}
                onClick={() => void performAction(quotaTab === 'cockpit' ? 'open-cockpit' : 'open-quota')}
                className="shrink-0 rounded p-0.5 text-slate-500 transition-colors hover:text-indigo-300"
                aria-label={quotaTab === 'cockpit' ? 'Mở Cockpit đầy đủ ở Anca' : 'Mở danh sách quota đầy đủ'}
                title={quotaTab === 'cockpit' ? 'Mở tab API Cockpit trong Anca' : 'Mở Kiểm Tra Quota trong Anca'}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex shrink-0 items-center gap-2 min-w-0">
              <div className="relative shrink-0">
                <img
                  src={ancaLogo}
                  alt=""
                  className={`${isVeryCompact ? 'h-6 w-6' : 'h-7 w-7'} rounded-lg shadow-subtle ring-1 ring-white/10`}
                />
                <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 z-50 block h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-[#0c0d11]" />
              </div>
              <div className="flex flex-col justify-center min-w-0">
                <h1 className="text-sm font-bold tracking-tight text-white leading-none whitespace-nowrap shrink-0">
                  Anca
                </h1>
                <p className="mt-1 text-[10px] text-slate-400 font-medium leading-none whitespace-nowrap truncate">
                  {isVeryCompact ? 'Quota' : isCompact ? 'Quota & Omni' : 'Quota & OmniRoute'}
                </p>
              </div>
            </div>
          )}

          {panelMode === 'micro' && notice && (
            <span className="mx-2 min-w-0 flex-1 truncate text-[9px] text-amber-300" role="status" title={notice}>{notice}</span>
          )}
          <div className="flex shrink-0 items-center gap-1">
            {/* Segmented Mode Switcher */}
            <div
              style={closeButtonStyle}
              className="inline-flex shrink-0 items-center rounded-lg border border-[#252936] bg-[#0c0d12] p-0.5 text-[10px]"
              role="group"
              aria-label="Chọn chế độ kích thước cửa sổ"
            >
              <button
                type="button"
                style={closeButtonStyle}
                onClick={() => void switchMode('micro')}
                className={`flex shrink-0 items-center gap-1 rounded ${
                  showMicroLabel ? 'px-1.5 py-0.5' : 'p-1'
                } text-[10px] font-medium transition-colors outline-none focus:outline-none whitespace-nowrap ${
                  panelMode === 'micro'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                }`}
                title="Chế độ siêu gọn (Micro)"
                aria-label="Chế độ siêu gọn"
              >
                <Minus className="h-3 w-3" />
                {panelMode !== 'micro' && (
                  <span className={showMicroLabel ? 'inline' : 'hidden'}>Micro</span>
                )}
              </button>
              <button
                type="button"
                style={closeButtonStyle}
                onClick={() => void switchMode('mini')}
                className={`flex shrink-0 items-center gap-1 rounded ${
                  showMiniLabel ? 'px-1.5 py-0.5' : 'p-1'
                } text-[10px] font-medium transition-colors outline-none focus:outline-none whitespace-nowrap ${
                  panelMode === 'mini'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                }`}
                title="Chế độ thu gọn (Mini)"
                aria-label={panelMode === 'full' ? 'Thu gọn cửa sổ' : 'Chế độ thu gọn'}
              >
                <Square className="h-3 w-3" />
                {panelMode !== 'micro' && (
                  <span className={showMiniLabel ? 'inline' : 'hidden'}>Mini</span>
                )}
              </button>
              <button
                type="button"
                style={closeButtonStyle}
                onClick={() => void switchMode('full')}
                className={`flex shrink-0 items-center gap-1 rounded ${
                  showFullLabel ? 'px-1.5 py-0.5' : 'p-1'
                } text-[10px] font-medium transition-colors outline-none focus:outline-none whitespace-nowrap ${
                  panelMode === 'full'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                }`}
                title="Chế độ đầy đủ (Full)"
                aria-label={panelMode !== 'full' ? 'Mở rộng cửa sổ' : 'Chế độ đầy đủ'}
              >
                <Maximize2 className="h-3 w-3" />
                {panelMode !== 'micro' && (
                  <span className={showFullLabel ? 'inline' : 'hidden'}>Full</span>
                )}
              </button>
            </div>

            <button
              type="button"
              style={closeButtonStyle}
              onClick={() => void toggleTranslucent()}
              className={`shrink-0 rounded-lg ${isCompact ? 'p-1' : 'p-1.5'} transition-colors outline-none focus:outline-none ${
                translucent
                  ? 'text-indigo-400 bg-indigo-500/15 hover:bg-indigo-500/25'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
              aria-label={
                translucent
                  ? 'Tắt làm mờ tự động khi không rê chuột'
                  : 'Bật làm mờ tự động khi không rê chuột'
              }
              title={
                translucent
                  ? 'Làm mờ tự động: Đang bật (tự rõ nét khi rê chuột)'
                  : 'Làm mờ tự động: Đang tắt (luôn rõ nét)'
              }
            >
              {translucent ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              style={closeButtonStyle}
              onClick={() => void performAction('hide')}
              className={`shrink-0 rounded-lg ${isCompact ? 'p-1' : 'p-1.5'} text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-400 outline-none focus:outline-none`}
              aria-label="Đóng bảng xem nhanh"
              title="Đóng"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

      {snapshot && !collapsed && <QuickAccountLookup compact={isCompact} />}
      {!snapshot ? (
        <div className="flex flex-1 items-center justify-center gap-2 py-8 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Đang tải dữ liệu...
        </div>
      ) : (
        <div
          className={
            panelMode === 'micro'
              ? 'flex-1 min-h-0 px-2.5 py-1.5 flex flex-col'
              : collapsed
              ? `min-h-0 flex-1 overflow-hidden ${isCompact ? 'px-3' : 'px-4'} pb-1`
              : `flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden ${isCompact ? 'px-3' : 'px-4'} pb-3 [scrollbar-gutter:stable]`
          }
        >
          {panelMode === 'micro' ? (
            <div className="grid h-full min-h-0 grid-cols-2 grid-rows-[minmax(0,1fr)] items-stretch gap-2">
              {/* Box 1 (Left Col): Quota còn lại */}
              <div className="min-w-0 h-full flex flex-col justify-center">
                {quotaTab === 'cockpit' ? (
                  <TrayCockpitPoolMicro
                    pool={snapshot.cockpit?.pool ?? null}
                    onOpenCockpit={() => void handleOpenCockpitTools()}
                  />
                ) : (
                  <TrayAccountQuotaMicro
                    account={targetAccount}
                    onOpenQuota={() => void performAction('open-quota')}
                  />
                )}
              </div>

              {/* Box 2 (Right Col): Hoạt động OmniRoute gần đây */}
              <div className="min-w-0 h-full flex flex-col justify-center">
                {latestCall ? (
                  <TrayRecentCallMicro call={latestCall} onOpenOmniRoute={() => void performAction('open-omniroute')} />
                ) : (
                  <div className="rounded-xl border border-dashed border-white/10 p-2 text-center text-[10px] text-slate-500 flex flex-col items-center justify-center h-full">
                    <span>Chưa có cuộc gọi OmniRoute.</span>
                  </div>
                )}
              </div>
            </div>
          ) : collapsed ? (
            <>
              <section className="pt-2.5" aria-label="Kiểm tra quota">
                {renderSectionHeader()}
                {quotaTab === 'accounts' && renderProviderFilterTabs()}
                {notice && (
                  <div className="mb-2 text-[9px] text-amber-400" role="status">
                    {notice}
                  </div>
                )}
                {quotaTab === 'accounts' ? (
                  targetAccount ? (
                    <QuotaAccountCard
                      key={targetAccount.id}
                      account={targetAccount}
                      compact
                      recentlyUsed={
                        targetAccount.provider === 'codex' &&
                        targetAccount.name.trim().toLowerCase() === snapshot.recentAccountEmail
                      }
                      checking={checkingAccountIds.includes(targetAccount.id)}
                      onCheck={() => void checkQuotaAccount(targetAccount.id)}
                    />
                  ) : (
                    <div className="rounded-lg border border-dashed border-white/10 px-4 py-3 text-center text-[11px] text-slate-500">
                      Chưa có tài khoản {providerLabels[providerFilter as keyof typeof providerLabels] || 'quota'}.
                      <button
                        type="button"
                        onClick={() => void performAction('open-quota')}
                        className="mt-2 block w-full text-indigo-400 hover:text-indigo-300"
                      >
                        Thêm tài khoản trong Anca <ChevronRight className="inline h-3 w-3" />
                      </button>
                    </div>
                  )
                ) : (
                  <TrayCockpitPoolCard
                    pool={snapshot.cockpit?.pool ?? null}
                    refreshing={cockpitRefreshing || Boolean(snapshot.cockpitRefreshing)}
                    onRefresh={() => void handleRefreshCockpit()}
                    onOpenCockpit={() => void handleOpenCockpitTools()}
                    compact
                  />
                )}
              </section>

              <section
                className="mt-2.5 border-t border-white/[0.06] pt-2.5"
                aria-label="Hoạt động OmniRoute gần đây"
              >
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-xs font-semibold">
                    <Activity className="h-3.5 w-3.5 text-emerald-400" />
                    Hoạt động OmniRoute gần đây
                  </h2>
                  <button
                    type="button"
                    onClick={() => void performAction('open-omniroute')}
                    className="text-slate-500 hover:text-emerald-300"
                    aria-label="Mở OmniRoute"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mb-1 mt-1 text-[9px] text-slate-500">
                  Hoạt động gần nhất · tự cập nhật khi bảng mở
                </p>
                {latestCall ? (
                  <ul className="overflow-hidden">
                    <RecentCallRow key={latestCall.id} call={latestCall} compact />
                  </ul>
                ) : (
                  <p className="py-3 text-center text-[11px] text-slate-500">
                    Chưa ghi nhận hoạt động OmniRoute.
                  </p>
                )}
              </section>
            </>
          ) : (
            <>
              <section className="shrink-0 pt-4" aria-label="Kiểm tra quota">
                {renderSectionHeader()}
                {quotaTab === 'accounts' ? (
                  <>
                    {renderProviderFilterTabs()}
                    <button
                      type="button"
                      onClick={() => void checkQuotas()}
                      disabled={checking || snapshot.totalAccounts === 0}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-[11px] font-semibold text-white shadow-sm transition-all hover:bg-indigo-500 disabled:cursor-default disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                      {checking ? 'Đang kiểm tra quota...' : 'Kiểm tra quota ngay'}
                    </button>
                    <div className="my-2 min-h-4 text-[9px] text-slate-500" aria-live="polite">
                      {notice ? (
                        <span className="text-amber-400">{notice}</span>
                      ) : snapshot.checkResult ? (
                        <span
                          className={`flex items-center gap-1 ${
                            snapshot.checkResult.failed ? 'text-amber-400' : 'text-emerald-400'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                          Đã kiểm tra {snapshot.checkResult.success} tài khoản
                          {snapshot.checkResult.failed > 0
                            ? ` · ${snapshot.checkResult.failed} chưa đọc được quota`
                            : ''}
                        </span>
                      ) : (
                        'Hạn mức còn lại · dữ liệu từ lần kiểm tra gần nhất'
                      )}
                    </div>
                    <div ref={quotaList} className="max-h-[240px] space-y-2 overflow-y-auto pr-1">
                      {filteredAccounts.length ? (
                        filteredAccounts.map((account, index) => (
                          <QuotaAccountCard
                            key={account.id}
                            account={account}
                            active={index === safeAccountIndex}
                            onClick={() => setAccountIndex(index)}
                            cardRef={(node) => {
                              accountCardRefs.current[index] = node;
                            }}
                            recentlyUsed={
                              account.provider === 'codex' &&
                              account.name.trim().toLowerCase() === snapshot.recentAccountEmail
                            }
                            checking={checkingAccountIds.includes(account.id)}
                            onCheck={() => void checkQuotaAccount(account.id)}
                          />
                        ))
                      ) : (
                        <div className="rounded-lg border border-dashed border-white/10 px-4 py-5 text-center text-[11px] text-slate-500">
                          Chưa có tài khoản {providerLabels[providerFilter as keyof typeof providerLabels] || 'quota'}.
                          <button
                            type="button"
                            onClick={() => void performAction('open-quota')}
                            className="mt-2 block w-full text-indigo-400 hover:text-indigo-300"
                          >
                            Thêm tài khoản trong Anca <ChevronRight className="inline h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    {snapshot.totalAccounts > filteredAccounts.length && (
                      <button
                        type="button"
                        onClick={() => void performAction('open-quota')}
                        className="mt-2 w-full text-right text-[9px] text-indigo-400 hover:text-indigo-300"
                      >
                        Xem đủ {snapshot.totalAccounts} tài khoản{' '}
                        <ChevronRight className="inline h-3 w-3" />
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRefreshCockpit()}
                        disabled={cockpitRefreshing}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-400 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${cockpitRefreshing ? 'animate-spin' : ''}`}
                        />
                        {cockpitRefreshing ? 'Đang gửi yêu cầu...' : 'Yêu cầu kiểm tra'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleOpenCockpitTools()}
                        className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[11px] text-slate-200 transition-colors hover:bg-white/10"
                      >
                        <Server className="h-3.5 w-3.5" />
                        Mở Cockpit Tools
                      </button>
                    </div>

                    <div className="my-2 min-h-4 text-[9px] text-slate-500" aria-live="polite">
                      {notice ? (
                        <span className="text-amber-400">{notice}</span>
                      ) : snapshot.cockpit ? (
                        <span>
                          API Pool Cockpit · {snapshot.cockpit.pool.memberCount} tài khoản trong pool
                        </span>
                      ) : (
                        'Đang tải dữ liệu Cockpit...'
                      )}
                    </div>

                    <TrayCockpitPoolCard
                      pool={snapshot.cockpit?.pool ?? null}
                      refreshing={cockpitRefreshing || Boolean(snapshot.cockpitRefreshing)}
                      onRefresh={() => void handleRefreshCockpit()}
                      onOpenCockpit={() => void handleOpenCockpitTools()}
                    />
                  </>
                )}
              </section>

              <section
                className="mt-4 flex min-h-[160px] flex-1 flex-col border-t border-[#252936] pt-3.5"
                aria-label="Hoạt động OmniRoute gần đây"
              >
                <div className="flex shrink-0 items-center justify-between">
                  <h2 className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                    </span>
                    Hoạt động OmniRoute gần đây
                  </h2>
                  <button
                    type="button"
                    onClick={() => void performAction('open-omniroute')}
                    className="rounded p-1 text-slate-500 transition-colors hover:bg-white/5 hover:text-emerald-300"
                    aria-label="Mở OmniRoute"
                    title="Mở OmniRoute trong Anca"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mb-1 mt-1 shrink-0 text-[9px] text-slate-500">
                  10 yêu cầu gần nhất · tự cập nhật khi bảng mở
                </p>
                {snapshot.recentCalls.length ? (
                  <ul className="min-h-0 flex-1 overflow-y-auto pr-1">
                    {snapshot.recentCalls.map((call) => (
                      <RecentCallRow key={call.id} call={call} />
                    ))}
                  </ul>
                ) : (
                  <p className="py-5 text-center text-[11px] text-slate-500">
                    Chưa ghi nhận hoạt động OmniRoute.
                  </p>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {panelMode !== 'micro' && (
        <div className={`flex shrink-0 items-center justify-between border-t border-[#252936] bg-[#0d0f15] ${isCompact ? 'px-3 py-1.5' : 'px-4 py-2'} text-[11px] text-slate-400`}>
          <div
            className="flex items-center gap-2 select-none"
            title={snapshot?.shortcut?.error || 'Phím tắt toàn cục mở nhanh bảng điều khiển Mini'}
          >
            <Keyboard className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <div className="flex items-center gap-1">
              <span className="sr-only">Alt + Shift + W</span>
              <kbd className="inline-flex h-5 min-w-[22px] items-center justify-center rounded-md border border-[#2d3448] bg-[#1a1d28] px-1.5 font-sans text-[10px] font-semibold text-slate-200 shadow-[0_1px_2px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.06)]" aria-hidden="true">
                Alt
              </kbd>
              <span className="text-[10px] font-medium text-slate-500 select-none" aria-hidden="true">+</span>
              <kbd className="inline-flex h-5 min-w-[22px] items-center justify-center rounded-md border border-[#2d3448] bg-[#1a1d28] px-1.5 font-sans text-[10px] font-semibold text-slate-200 shadow-[0_1px_2px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.06)]" aria-hidden="true">
                Shift
              </kbd>
              <span className="text-[10px] font-medium text-slate-500 select-none" aria-hidden="true">+</span>
              <kbd className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md border border-[#2d3448] bg-[#1a1d28] px-1.5 font-sans text-[10px] font-semibold text-slate-200 shadow-[0_1px_2px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.06)]" aria-hidden="true">
                W
              </kbd>
            </div>
            {snapshot?.shortcut?.enabled && !snapshot.shortcut.registered && (
              <span className="text-[10px] font-medium text-amber-400 truncate max-w-[130px]">
                · chưa đăng ký được
              </span>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={snapshot?.shortcut?.enabled ?? false}
            aria-label="Bật phím tắt Alt Shift W"
            onClick={() => {
              void window.trayPanelAPI
                .setShortcutEnabled(!snapshot?.shortcut?.enabled)
                .catch(() => setActionError('Không lưu được tùy chọn phím tắt.'));
            }}
            className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer select-none"
          >
            <span>{snapshot?.shortcut?.enabled ? 'Đang bật' : 'Đã tắt'}</span>
            <span
              className={`flex h-3.5 w-6 items-center rounded-full px-0.5 transition-colors ${
                snapshot?.shortcut?.enabled ? 'justify-end bg-indigo-600' : 'bg-slate-700'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-white shadow-sm" />
            </span>
          </button>
        </div>
      )}
      {panelMode !== 'micro' && (
        <footer
          className={`flex shrink-0 items-center justify-between border-t border-[#252936] bg-[#12141a] ${isCompact ? 'px-3' : 'px-4'} ${
            collapsed ? 'py-2.5' : 'py-3'
          }`}
        >
          <button
            type="button"
            onClick={() => void performAction('open-app')}
            className="flex items-center gap-1.5 text-xs font-semibold text-indigo-400 transition-colors hover:text-indigo-300"
          >
            Mở Anca
            <ArrowUpRight className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void performAction('quit')}
            className={`flex items-center gap-1.5 text-[11px] font-medium text-slate-400 transition-colors hover:text-rose-400 ${
              collapsed ? 'mr-2' : ''
            }`}
          >
            Thoát
            <Power className="h-3 w-3" />
          </button>
        </footer>
      )}
      </div>

      <div
        style={{ ...resizeHandleStyle, zoom: contentScale, clipPath: 'polygon(0 0, 100% 0, 100% 20%, 20% 100%, 0 100%)' }}
        onPointerDown={(e) => handleResizePointerDown('top-left', e)}
        onDoubleClick={handleResetSize}
        className="group absolute top-0 left-0 z-50 flex h-[22px] w-[22px] cursor-nwse-resize items-start justify-start p-1 select-none"
        title="Kéo theo đường chéo để phóng to/thu nhỏ (nhấp đúp để đặt lại mặc định)"
      >
        <svg
          className="h-3.5 w-3.5 shrink-0 rotate-180 text-slate-500 transition-colors group-hover:text-indigo-400"
          viewBox="0 0 12 12"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="1.2" />
          <circle cx="10" cy="6" r="1.2" />
          <circle cx="6" cy="10" r="1.2" />
          <circle cx="10" cy="2" r="1.2" />
          <circle cx="6" cy="6" r="1.2" />
          <circle cx="2" cy="10" r="1.2" />
        </svg>
      </div>
      <div
        style={cornerResizeStyle}
        onPointerDown={(e) => handleResizePointerDown('top-right', e)}
        className="absolute top-0 right-0 h-5 w-5 cursor-nesw-resize z-50 select-none"
        title="Kéo theo đường chéo để điều chỉnh kích thước"
      />
      <div
        style={cornerResizeStyle}
        onPointerDown={(e) => handleResizePointerDown('bottom-left', e)}
        className="absolute bottom-0 left-0 h-5 w-5 cursor-nesw-resize z-50 select-none"
        title="Kéo theo đường chéo để điều chỉnh kích thước"
      />
      <div
        style={cornerResizeStyle}
        onPointerDown={(e) => handleResizePointerDown('bottom-right', e)}
        className="absolute bottom-0 right-0 h-5 w-5 cursor-nwse-resize z-50 select-none"
        title="Kéo theo đường chéo để điều chỉnh kích thước"
      />
    </main>
  );
}

export function TrayPanel() {
  return (
    <TrayPanelErrorBoundary>
      <TrayPanelInner />
    </TrayPanelErrorBoundary>
  );
}
