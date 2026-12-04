import React from 'react';
import { CockpitControlPanel } from '../components/CockpitControlPanel';
import {
  QuotaAccount,
  QuotaProvider,
  ChatGPTAccount,
} from '../../shared/types';
import { BrowserSessionModal } from '../components/BrowserSessionModal';
import { useCtrlScroll } from '../hooks/useCtrlScroll';
import { formatTime, formatTimeAgo, getStatusBadge } from './quota/format';
import { AccountModal, MiniProgress, MonthlyCreditsBar } from './quota/QuotaViews';
import { useQuotaController } from './quota/useQuotaController';
export { MiniProgress, MonthlyCreditsBar } from './quota/QuotaViews';
import {
  Search,
  Plus,
  RefreshCw,
  Loader2,
  Gauge,
  Clock,
  CheckCircle2,
  XCircle,
  Pencil,
  Trash2,
  Copy,
  Check,
  Zap,
  Layers,
  LayoutGrid,
  List,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';

const PROVIDER_CONFIG: Record<
  QuotaProvider,
  { label: string; badgeClass: string; endpointNote: string }
> = {
  commandcode: {
    label: 'Command Code',
    badgeClass: 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20',
    endpointNote: 'api.commandcode.ai/internal/billing/credits',
  },
  opencode: {
    label: 'OpenCode',
    badgeClass: 'bg-purple-500/10 text-purple-400 border border-purple-500/20',
    endpointNote: 'opencode.ai/console/api/go/status',
  },
  codex: {
    label: 'ChatGPT Codex',
    badgeClass: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20',
    endpointNote: 'Đồng bộ qua Cockpit',
  },
  claude: {
    label: 'Claude (Claude2API)',
    badgeClass: 'bg-amber-500/10 text-amber-400 border border-amber-500/20',
    endpointNote: '127.0.0.1:8789 (Claude2API)',
  },
};


interface QuotaTabProps {
  isActive?: boolean;
  chatgptAccounts?: ChatGPTAccount[];
  initialQuotaSource?: 'existing' | 'cockpit';
}

export const QuotaTab: React.FC<QuotaTabProps> = ({ isActive = true, chatgptAccounts, initialQuotaSource = 'existing' }) => {
  const {
    quotaSource, setQuotaSource, cockpitSnapshot, cockpitLoading, cockpitError,
    browserSession, setBrowserSession,
    accounts, loading, modalOpen, setModalOpen, editAccount, setEditAccount,
    checkingAll, checkingId, providerFilter, setProviderFilter,
    statusFilter, setStatusFilter, search, setSearch,
    copiedKey, nowTick, autoRefreshInterval,
    autoRefreshPending, viewMode, setViewMode, groupMode, setGroupMode,
    collapsedGroups, toggleGroup, loadCockpitSnapshot, requestCockpitQuotaRefresh,
    openCockpitControl, handleAutoRefreshChange, copyText, parseSnapshot,
    visibleAccounts, filteredAccounts, groupedAccounts,
    commandCount, codexCount, opencodeCount, claudeCount, okCount, exhaustedCount, lastQuotaSyncAt,
    currentTokenStats, handleSubmit, handleCheck, openBrowserSession, handleCheckAll, handleDelete,
    showToast,
  } = useQuotaController({ isActive, chatgptAccounts, initialQuotaSource });
  const tableScrollRef = useCtrlScroll<HTMLDivElement>();

  const renderTableRow = (acc: QuotaAccount) => {
    const snap = parseSnapshot(acc);
    const isCheckingThis = checkingId === acc.id;
    const provCfg = PROVIDER_CONFIG[acc.provider] || {
      label: acc.provider,
      badgeClass: 'bg-slate-500/10 text-slate-300 border border-slate-500/20',
      endpointNote: '',
    };
    const statusInfo = getStatusBadge(acc.lastStatus);

    return (
      <tr
        key={acc.id}
        className="hover:bg-canvas-cardHover/50 transition-colors group"
      >
        {/* ID */}
        <td className="py-2.5 px-3 text-center text-slate-500 font-mono text-[11px]">
          #{acc.id}
        </td>

        {/* Provider */}
        <td className="py-2.5 px-3">
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium ${provCfg.badgeClass}`}
          >
            {provCfg.label}
          </span>
        </td>

        {/* Name & Note */}
        <td className="py-2.5 px-3">
          <div className="flex flex-col">
            <span className="font-medium text-slate-200">{acc.name}</span>
            {acc.note ? (
              <span className="text-[11px] text-slate-500 truncate max-w-[200px]">
                {acc.note}
              </span>
            ) : (
              <span className="text-[10px] text-slate-600 font-mono">
                {acc.provider === 'codex' ? 'Đồng bộ qua Cockpit' : acc.cookie ? 'Cookie: đã lưu' : 'Chưa có cookie'}
              </span>
            )}
          </div>
        </td>

        {/* Status */}
        <td className="py-2.5 px-3">
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium ${statusInfo.className}`}
          >
            {statusInfo.label}
          </span>
          {snap?.status === 'ERROR' && snap.errorMessage && (
            <div
              className="text-[10px] text-amber-400/90 truncate max-w-[180px] mt-0.5"
              title={snap.errorMessage}
            >
              {snap.errorMessage}
            </div>
          )}
        </td>

        {/* 5h Limit */}
        <td className="py-2.5 px-3">
          <MiniProgress provider={acc.provider} data={snap?.fiveHour} nowMs={nowTick} lastStatus={acc.lastStatus} className="w-full max-w-[230px]" />
        </td>

        {/* Weekly Limit */}
        <td className="py-2.5 px-3">
          <MiniProgress provider={acc.provider} data={snap?.weekly} nowMs={nowTick} lastStatus={acc.lastStatus} className="w-full max-w-[230px]" />
        </td>

        {/* Monthly Credits */}
        <td className="py-2.5 px-3">
          {snap?.monthly ? (
            <MiniProgress provider={acc.provider} data={snap.monthly} nowMs={nowTick} lastStatus={acc.lastStatus} className="w-full max-w-[230px]" />
          ) : (
            <MonthlyCreditsBar credits={snap?.credits} className="w-full max-w-[230px]" />
          )}
        </td>

        {/* Last Checked */}
        <td className="py-2.5 px-2 w-[80px] text-[11px] text-slate-400 whitespace-nowrap" title={formatTime(acc.lastCheckedAt)}>
          {formatTimeAgo(acc.lastCheckedAt, nowTick)}
        </td>

        {/* Actions */}
        <td className="py-2.5 px-3 text-right pr-4">
          <div className="flex items-center justify-end space-x-1">
            {acc.provider !== 'codex' && (
              <button
                onClick={() => { void openBrowserSession(acc); }}
                title="Kết nối trình duyệt để tự lấy cookie"
                className="p-1 rounded hover:bg-canvas-card text-indigo-400 hover:text-indigo-300 transition-colors"
              >
                <Zap className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={() => handleCheck(acc.id)}
              disabled={isCheckingThis}
              title="Kiểm tra quota ngay"
              className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-indigo-400 transition-colors disabled:opacity-50"
            >
              {isCheckingThis ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
            </button>

            {acc.cookie && (
              <button
                onClick={() => copyText(acc.cookie || '', `ck_${acc.id}`, 'cookie session')}
                title="Sao chép cookie session"
                className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-cyan-400 transition-colors"
              >
                {copiedKey === `ck_${acc.id}` ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            <button
              onClick={() => {
                setEditAccount(acc);
                setModalOpen(true);
              }}
              title="Chỉnh sửa tài khoản"
              className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-slate-200 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => handleDelete(acc.id, acc.name)}
              title="Xóa tài khoản"
              className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-red-400 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const renderCardItem = (acc: QuotaAccount) => {
    const snap = parseSnapshot(acc);
    const isCheckingThis = checkingId === acc.id;
    const provCfg = PROVIDER_CONFIG[acc.provider] || {
      label: acc.provider,
      badgeClass: 'bg-slate-500/10 text-slate-300 border border-slate-500/20',
      endpointNote: '',
    };
    const statusInfo = getStatusBadge(acc.lastStatus);

    return (
      <div
        key={acc.id}
        className="bg-canvas-panel border border-canvas-border rounded-xl p-3.5 flex flex-col gap-3 hover:border-indigo-500/40 hover:shadow-subtle transition-colors"
      >
        {/* Card Header */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium ${provCfg.badgeClass}`}
              >
                {provCfg.label}
              </span>
              <span className="font-mono text-slate-500 text-[11px]">#{acc.id}</span>
            </div>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium flex-shrink-0 ${statusInfo.className}`}
            >
              {statusInfo.label}
            </span>
          </div>

          <div>
            <div className="font-semibold text-slate-100 text-sm truncate" title={acc.name}>
              {acc.name}
            </div>
            <div className="text-[11px] text-slate-500 truncate mt-0.5" title={acc.note || ''}>
              {acc.note ? acc.note : (acc.provider === 'codex' ? 'Đồng bộ qua Cockpit' : acc.cookie ? 'Cookie: đã lưu' : 'Chưa có cookie')}
            </div>
          </div>

          {snap?.status === 'ERROR' && snap.errorMessage && (
            <div
              className="text-[10px] text-amber-400/90 line-clamp-2 mt-0.5"
              title={snap.errorMessage}
            >
              {snap.errorMessage}
            </div>
          )}
        </div>

        {/* Card Body - 3 Metrics */}
        <div className="flex flex-col gap-2.5 pt-1">
          {/* 1. 5 Giờ (Rolling) */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wide text-slate-500 font-medium">5 Giờ (Rolling)</span>
            <MiniProgress provider={acc.provider} data={snap?.fiveHour} nowMs={nowTick} lastStatus={acc.lastStatus} className="w-full" />
          </div>

          {/* 2. Hạn Mức Tuần */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wide text-slate-500 font-medium">Hạn Mức Tuần</span>
            <MiniProgress provider={acc.provider} data={snap?.weekly} nowMs={nowTick} lastStatus={acc.lastStatus} className="w-full" />
          </div>

          {/* 3. Credit Tháng */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wide text-slate-500 font-medium">
              {acc.provider === 'opencode' ? 'Hạn Mức Tháng' : 'Credit Tháng'}
            </span>
            {snap?.monthly ? (
              <MiniProgress provider={acc.provider} data={snap.monthly} nowMs={nowTick} lastStatus={acc.lastStatus} className="w-full" />
            ) : (
              <MonthlyCreditsBar credits={snap?.credits} className="w-full" />
            )}
          </div>
        </div>

        {/* Card Footer */}
        <div className="border-t border-canvas-borderSubtle pt-2.5 flex items-center justify-between mt-auto">
          <div className="text-[11px] text-slate-400" title={formatTime(acc.lastCheckedAt)}>
            {formatTimeAgo(acc.lastCheckedAt, nowTick)}
          </div>

          <div className="flex items-center space-x-1">
            {acc.provider !== 'codex' && (
              <button
                onClick={() => { void openBrowserSession(acc); }}
                title="Kết nối trình duyệt để tự lấy cookie"
                className="p-1 rounded hover:bg-canvas-card text-indigo-400 hover:text-indigo-300 transition-colors"
              >
                <Zap className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              onClick={() => handleCheck(acc.id)}
              disabled={isCheckingThis}
              title="Kiểm tra quota ngay"
              className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-indigo-400 transition-colors disabled:opacity-50"
            >
              {isCheckingThis ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
            </button>

            {acc.cookie && (
              <button
                onClick={() => copyText(acc.cookie || '', `ck_${acc.id}`, 'cookie session')}
                title="Sao chép cookie session"
                className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-cyan-400 transition-colors"
              >
                {copiedKey === `ck_${acc.id}` ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            <button
              onClick={() => {
                setEditAccount(acc);
                setModalOpen(true);
              }}
              title="Chỉnh sửa tài khoản"
              className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-slate-200 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => handleDelete(acc.id, acc.name)}
              title="Xóa tài khoản"
              className="p-1 rounded hover:bg-canvas-card text-slate-400 hover:text-red-400 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  const quotaScheduleSelector = (
    <div className="flex items-center gap-1.5 bg-canvas-card border border-canvas-border rounded-lg px-2.5 py-1 text-xs text-slate-300">
            <Clock className="w-3.5 h-3.5 text-indigo-400" />
            <span className="text-[11px] text-slate-400" title="Lịch chung cho Anca / OmniRoute và Cockpit, kể cả khi đổi tab hoặc thu nhỏ app. Cockpit cần bật Web Report; dữ liệu cập nhật theo lịch riêng của Cockpit.">Tự kiểm tra hạn mức:</span>
            <select
              aria-label="Chu kỳ tự kiểm tra hạn mức"
              value={autoRefreshInterval}
              disabled={autoRefreshPending}
              onChange={(e) => { void handleAutoRefreshChange(Number(e.target.value)); }}
              className="bg-transparent text-slate-200 text-xs focus:outline-none cursor-pointer"
            >
              <option value={0} className="bg-canvas-panel text-slate-300">Tắt</option>
              <option value={30} className="bg-canvas-panel text-slate-300">30 giây</option>
              <option value={60} className="bg-canvas-panel text-slate-300">1 phút</option>
              <option value={120} className="bg-canvas-panel text-slate-300">2 phút</option>
              <option value={300} className="bg-canvas-panel text-slate-300">5 phút</option>
            </select>
          </div>
  );

  const sourceSelector = (
    <div role="group" aria-label="Nguồn quản lý quota" className="flex items-center gap-2.5 text-xs pb-1 border-b border-canvas-borderSubtle">
      <span className="text-slate-400 font-medium">Nguồn quản lý:</span>
      <div className="flex items-center bg-canvas-panel border border-canvas-border rounded-lg p-0.5 shadow-subtle">
        <button
          type="button"
          aria-pressed={quotaSource === 'existing'}
          onClick={() => setQuotaSource('existing')}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs transition-all ${
            quotaSource === 'existing'
              ? 'bg-indigo-500/20 text-indigo-300 font-semibold border border-indigo-500/30 shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-white/5 font-medium'
          }`}
        >
          <span>Anca / OmniRoute</span>
        </button>
        <button
          type="button"
          aria-pressed={quotaSource === 'cockpit'}
          onClick={() => {
            if (quotaSource === 'cockpit') return;
            setQuotaSource('cockpit');
            if (!cockpitLoading) void loadCockpitSnapshot({ offset: 0, limit: 20, search: '' });
          }}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs transition-all ${
            quotaSource === 'cockpit'
              ? 'bg-indigo-500/20 text-indigo-300 font-semibold border border-indigo-500/30 shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-white/5 font-medium'
          }`}
        >
          <span>Cockpit · Codex, gói & nhóm API</span>
        </button>
      </div>
    </div>
  );

  if (quotaSource === 'cockpit') return (
    <div className="space-y-3 pb-6">
      {sourceSelector}
      <CockpitControlPanel snapshot={cockpitSnapshot} loading={cockpitLoading} error={cockpitError}
        quotaScheduleSelector={quotaScheduleSelector}
        onLoad={(input) => { void loadCockpitSnapshot(input); }}
        onRequestRefresh={() => { void requestCockpitQuotaRefresh(); }}
        onOpenCockpit={() => { void openCockpitControl(); }} />
    </div>
  );

  return (
    <div className="space-y-3">
      {sourceSelector}
      {/* Header and Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-canvas-borderSubtle">
        <div className="flex items-center space-x-2.5">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <Gauge className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2">
              <span>Kiểm Tra Quota</span>
              <span className="text-[11px] text-slate-400 font-normal">
                ({visibleAccounts.length} nick)
              </span>
              <span className="w-4 h-4 inline-flex items-center justify-center shrink-0">
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />}
              </span>
            </h2>
            <p className="text-[11px] text-slate-500">
              Theo dõi hạn mức rolling 5 giờ, tuần & monthly credit · Lần kiểm tra gần nhất:{' '}
              <span className="text-slate-300">
                {lastQuotaSyncAt
                  ? new Date(lastQuotaSyncAt).toLocaleString('vi-VN', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : 'Chưa có dữ liệu'}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {quotaScheduleSelector}

          <button
            onClick={handleCheckAll}
            disabled={checkingAll || visibleAccounts.length === 0}
            title="Kiểm tra quota tất cả tài khoản đang hiển thị"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600/20 border border-indigo-500/40 hover:bg-indigo-600/30 text-indigo-300 transition-colors disabled:opacity-50 shadow-sm"
          >
            {checkingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            ) : (
              <Zap className="w-3.5 h-3.5 text-amber-400 fill-amber-400/20" />
            )}
            <span>Check Tất Cả</span>
          </button>

          <button
            onClick={() => {
              setEditAccount(null);
              setModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 transition-colors shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm Nick Quota</span>
          </button>
        </div>
      </div>

      {/* Metric Cards Summary */}
      <div className="grid grid-cols-4 gap-2.5">
        <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400 font-medium">Tổng Nick Quota</div>
            <div className="text-lg font-semibold text-white mt-0.5">{visibleAccounts.length}</div>
          </div>
          <div className="w-8 h-8 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
            <Layers className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400 font-medium">Tổng Token Hôm Nay</div>
            <div
              className="text-lg font-semibold text-cyan-400 mt-0.5 font-tabular"
              title={`${currentTokenStats.totalTokens.toLocaleString('vi-VN')} tokens hôm nay${currentTokenStats.callsCount > 0 ? ` · ${currentTokenStats.callsCount} lượt gọi` : ''}`}
            >
              {currentTokenStats.totalTokens.toLocaleString('vi-VN')}
            </div>
          </div>
          <div className="w-8 h-8 rounded-lg bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
            <Gauge className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400 font-medium">Hoạt Động Tốt (OK)</div>
            <div className="text-lg font-semibold text-emerald-400 mt-0.5">{okCount}</div>
          </div>
          <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400 font-medium">Hết Quota / Chạm Trần</div>
            <div className={`text-lg font-semibold mt-0.5 ${exhaustedCount > 0 ? 'text-rose-400' : 'text-slate-300'}`}>
              {exhaustedCount}
            </div>
          </div>
          <div className="w-8 h-8 rounded-lg bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
            <XCircle className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Main Table Card */}
      <div className="bg-canvas-panel border border-canvas-border rounded-xl overflow-hidden shadow-subtle flex flex-col h-[calc(100vh-280px)]">
        {/* Search & Filter Toolbar */}
        <div className="px-3 py-2 border-b border-canvas-borderSubtle bg-canvas-subtle/50 flex flex-wrap items-center justify-between gap-2">
          {/* Segmented Provider Toggle */}
          <div className="flex items-center bg-canvas-card border border-canvas-border rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setProviderFilter('ALL')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                providerFilter === 'ALL'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>Tất cả</span>
              <span className="text-[10px] px-1.5 py-0.2 bg-white/20 rounded-full font-mono">
                {visibleAccounts.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setProviderFilter('commandcode')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                providerFilter === 'commandcode'
                  ? 'bg-cyan-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>Command Code</span>
              <span className="text-[10px] px-1.5 py-0.2 bg-white/20 rounded-full font-mono">
                {commandCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setProviderFilter('opencode')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                providerFilter === 'opencode'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>OpenCode</span>
              <span className="text-[10px] px-1.5 py-0.2 bg-white/20 rounded-full font-mono">
                {opencodeCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setProviderFilter('codex')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                providerFilter === 'codex'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>Codex</span>
              <span className="text-[10px] px-1.5 py-0.2 bg-white/20 rounded-full font-mono">
                {codexCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setProviderFilter('claude')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                providerFilter === 'claude'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>Claude</span>
              <span className="text-[10px] px-1.5 py-0.2 bg-white/20 rounded-full font-mono">
                {claudeCount}
              </span>
            </button>
          </div>

          {/* Search Box */}
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Tìm nick, ghi chú, provider..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md pl-8 pr-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          {/* Filter Status & View Mode */}
          <div className="flex items-center space-x-1.5">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="OK">🟢 OK (Khả dụng)</option>
              <option value="EXHAUSTED">🔴 Hết Quota</option>
              <option value="ERROR">⚠️ Lỗi Auth / HTTP</option>
              <option value="UNKNOWN">⚪ Chưa check</option>
            </select>

            {/* Segmented Group Mode Toggle */}
            <div className="flex items-center bg-canvas-card border border-canvas-border rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => {
                  setGroupMode('all');
                  localStorage.setItem('anca_quota_group_mode', 'all');
                  showToast('Đã chuyển sang chế độ xem tất cả', 'info');
                }}
                title="Xem tất cả tài khoản"
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  groupMode === 'all'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Xem tất cả</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setGroupMode('grouped');
                  localStorage.setItem('anca_quota_group_mode', 'grouped');
                  showToast('Đã chuyển sang chế độ phân chia theo gói', 'info');
                }}
                title="Phân chia theo gói / provider"
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  groupMode === 'grouped'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Phân chia</span>
              </button>
            </div>

            {/* Segmented View Mode Toggle */}
            <div className="flex items-center bg-canvas-card border border-canvas-border rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => {
                  setViewMode('table');
                  localStorage.setItem('anca_quota_view_mode', 'table');
                  showToast('Đã chuyển sang chế độ xem dạng bảng', 'info');
                }}
                title="Xem dạng bảng"
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  viewMode === 'table'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Bảng</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('card');
                  localStorage.setItem('anca_quota_view_mode', 'card');
                  showToast('Đã chuyển sang chế độ xem dạng thẻ', 'info');
                }}
                title="Xem dạng thẻ"
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  viewMode === 'card'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Card</span>
              </button>
            </div>
          </div>
        </div>

        {viewMode === 'table' ? (
          /* Table View */
          <div ref={tableScrollRef} className="flex-1 overflow-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[1400px]">
              <thead className="bg-canvas-subtle sticky top-0 z-10 border-b border-canvas-border text-slate-400 uppercase text-[10px] font-semibold tracking-wider">
                <tr>
                  <th className="py-2 px-3 w-12 text-center">ID</th>
                  <th className="py-2 px-3 min-w-[140px]">Dịch Vụ</th>
                  <th className="py-2 px-3 min-w-[180px]">Tên / Nick</th>
                  <th className="py-2 px-3 min-w-[130px]">Trạng Thái</th>
                  <th className="py-2 px-3 min-w-[230px]" title="Quota còn lại trong cửa sổ 5 giờ; đơn vị theo từng dịch vụ.">
                    5 Giờ (Rolling)
                  </th>
                  <th className="py-2 px-3 min-w-[230px]" title="Quota tuần còn lại; thời điểm reset lấy từ dịch vụ.">
                    Hạn Mức Tuần
                  </th>
                  <th className="py-2 px-3 min-w-[230px]" title="OpenCode: quota tháng còn lại / hạn mức. Command Code: credit còn lại / cấp.">
                    Tháng (Còn Lại / Hạn Mức)
                  </th>
                  <th className="py-2 px-2 w-[80px] whitespace-nowrap">Last Check</th>
                  <th className="py-2 px-3 text-right pr-4 min-w-[120px]">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-borderSubtle">
                {loading && accounts.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      <div className="flex items-center justify-center space-x-2">
                        <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                        <span>Đang tải danh sách tài khoản quota...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-500">
                      <div className="flex flex-col items-center justify-center space-y-1.5">
                        <Gauge className="w-8 h-8 text-slate-600 mb-1" />
                        <p className="text-xs">Không tìm thấy tài khoản quota nào</p>
                        <button
                          onClick={() => {
                            setEditAccount(null);
                            setModalOpen(true);
                          }}
                          className="text-xs text-indigo-400 hover:underline mt-1"
                        >
                          Thêm tài khoản mới ngay
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : groupMode === 'all' ? (
                  filteredAccounts.map(renderTableRow)
                ) : (
                  groupedAccounts.map((group) => {
                    const isCollapsed = !!collapsedGroups[group.provider];
                    const provCfg = PROVIDER_CONFIG[group.provider] || {
                      label: group.provider,
                      badgeClass: 'bg-slate-500/10 text-slate-300 border border-slate-500/20',
                      endpointNote: '',
                    };

                    return (
                      <React.Fragment key={`group-table-${group.provider}`}>
                        <tr
                          onClick={() => toggleGroup(group.provider)}
                          className="bg-canvas-subtle/80 hover:bg-canvas-card cursor-pointer select-none border-y border-canvas-border transition-colors"
                        >
                          <td colSpan={9} className="py-2.5 px-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                {isCollapsed ? (
                                  <ChevronRight className="w-4 h-4 text-slate-400" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-slate-400" />
                                )}
                                <span className="font-semibold text-slate-200 text-xs">
                                  {provCfg.label}
                                </span>
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium ${provCfg.badgeClass}`}
                                >
                                  {group.accounts.length} tài khoản
                                </span>
                              </div>
                              <span className="text-[11px] text-slate-500 font-normal">
                                {isCollapsed ? 'Nhấn để mở rộng' : 'Nhấn để thu gọn'}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {!isCollapsed && group.accounts.map(renderTableRow)}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          /* Card Grid View */
          <div className="flex-1 overflow-auto p-3">
            {loading && accounts.length === 0 ? (
              <div className="flex items-center justify-center space-x-2 py-12 text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                <span>Đang tải danh sách tài khoản quota...</span>
              </div>
            ) : filteredAccounts.length === 0 ? (
              <div className="flex flex-col items-center justify-center space-y-1.5 py-12 text-slate-500">
                <Gauge className="w-8 h-8 text-slate-600 mb-1" />
                <p className="text-xs">Không tìm thấy tài khoản quota nào</p>
                <button
                  onClick={() => {
                    setEditAccount(null);
                    setModalOpen(true);
                  }}
                  className="text-xs text-indigo-400 hover:underline mt-1"
                >
                  Thêm tài khoản mới ngay
                </button>
              </div>
            ) : groupMode === 'all' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 min-[1400px]:grid-cols-5 2xl:grid-cols-5 gap-3">
                {filteredAccounts.map(renderCardItem)}
              </div>
            ) : (
              <div className="space-y-4">
                {groupedAccounts.map((group) => {
                  const isCollapsed = !!collapsedGroups[group.provider];
                  const provCfg = PROVIDER_CONFIG[group.provider] || {
                    label: group.provider,
                    badgeClass: 'bg-slate-500/10 text-slate-300 border border-slate-500/20',
                    endpointNote: '',
                  };

                  return (
                    <div key={`group-card-${group.provider}`} className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.provider)}
                        className="w-full flex items-center justify-between p-2.5 bg-canvas-panel border border-canvas-border rounded-lg hover:border-indigo-500/40 hover:bg-canvas-card transition-colors select-none text-left"
                      >
                        <div className="flex items-center gap-2">
                          {isCollapsed ? (
                            <ChevronRight className="w-4 h-4 text-slate-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" />
                          )}
                          <span className="font-semibold text-slate-200 text-xs">
                            {provCfg.label}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium ${provCfg.badgeClass}`}
                          >
                            {group.accounts.length} tài khoản
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {isCollapsed ? 'Nhấn để mở rộng' : 'Nhấn để thu gọn'}
                        </span>
                      </button>

                      {!isCollapsed && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 min-[1400px]:grid-cols-5 2xl:grid-cols-5 gap-3">
                          {group.accounts.map(renderCardItem)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal Add / Edit */}
      {browserSession && <BrowserSessionModal account={browserSession.account} initialState={browserSession.state} onClose={() => setBrowserSession(null)} />}
      <AccountModal
        isOpen={modalOpen}
        editAccount={editAccount}
        onClose={() => {
          setModalOpen(false);
          setEditAccount(null);
        }}
        onSubmit={handleSubmit}
      />
    </div>
  );
};
