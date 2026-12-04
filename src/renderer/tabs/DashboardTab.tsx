import { OmniRouteRequestSpeed } from '../components/OmniRouteRequestSpeed';
import { formatOmniRoutePackage } from '../../shared/omniroute-calls';
import React from 'react';
import type { ActiveTab, BankCard, DashboardSummary, ExpiringAccountItem, QuotaAccount, QuotaProvider } from '../../shared/types';
import {
  Bot,
  Sparkles,
  Clock,
  ShieldCheck,
  CreditCard,
  Link2Off,
  ArrowUpRight,
  LayoutDashboard,
  Copy,
  Check,
  Activity,
  Gauge,
  ChevronDown,
  Layers,
  List,
} from 'lucide-react';
import { formatRelativeTime } from '../utils/timeFormat';
import { DashboardMetricCards } from './dashboard/DashboardSections';
import { DashboardQuotaRow } from './dashboard/DashboardQuotaRow';
import { formatDashboardDate, getDashboardCounts } from './dashboard/selectors';
import { useDashboardData } from './dashboard/useDashboardData';

interface DashboardTabProps {
  summary: DashboardSummary | null;
  expiringAccounts: ExpiringAccountItem[];
  cards: BankCard[];
  onNavigate: (tab: ActiveTab) => void;
}

const PROVIDER_ORDER: QuotaProvider[] = ['codex', 'claude', 'opencode', 'commandcode'];

const PROVIDER_CONFIG: Record<
  QuotaProvider,
  {
    label: string;
    badgeClass: string;
    textClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  codex: {
    label: 'Codex',
    badgeClass: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    textClass: 'text-emerald-400',
    icon: Sparkles,
  },
  claude: {
    label: 'Claude (Claude2API)',
    badgeClass: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    textClass: 'text-amber-400',
    icon: Bot,
  },
  opencode: {
    label: 'OpenCode',
    badgeClass: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
    textClass: 'text-purple-400',
    icon: Bot,
  },
  commandcode: {
    label: 'Command Code',
    badgeClass: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
    textClass: 'text-cyan-400',
    icon: LayoutDashboard,
  },
};

export const DashboardTab: React.FC<DashboardTabProps> = ({
  summary,
  expiringAccounts,
  cards,
  onNavigate,
}) => {
  const {
    copiedId,
    callLogs,
    quotaAccounts,
    quotaViewMode,
    setQuotaViewMode,
    expandedProviders,
    toggleProviderGroup,
    copyEmail,
    copyQuotaAccount,
  } = useDashboardData();

  const renderQuotaAccountRow = (account: QuotaAccount) => (
    <DashboardQuotaRow
      key={account.id}
      account={account}
      copiedId={copiedId}
      onNavigate={() => onNavigate('quota')}
      onCopy={() => copyQuotaAccount(account.name, account.id)}
    />
  );

  // Thẻ dùng nhiều nhất
  const mostUsedCard = [...cards].sort((a, b) => (b.usage_count || 0) - (a.usage_count || 0))[0];
  // Thẻ chưa gắn link nào
  const unlinkedCards = cards.filter((c) => (c.active_linked_accounts_count || 0) === 0);
  const {
    aliveAccountCount,
    deadAccountCount,
    uncheckedAccountCount,
    quotaOkCount,
    quotaExhaustedCount,
    quotaNeedsCheckCount,
    checkedQuotaAccounts,
    latestQuotaCheck,
    syncedAccountCount,
    manuallyAddedAccountCount,
  } = getDashboardCounts(summary, quotaAccounts);

  return (
    <div className="dashboard-page">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-canvas-borderSubtle">
        <div className="flex items-center space-x-2.5">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <LayoutDashboard className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-white tracking-tight">Tổng Quan Hệ Thống</h1>
            <p className="text-[11px] text-slate-500">Trực quan hóa kho tài khoản & phân bổ thẻ thanh toán</p>
          </div>
        </div>
        <div className="text-[11px] text-slate-500">
          {new Date().toLocaleDateString('vi-VN', {
            weekday: 'long',
            day: 'numeric',
            month: 'numeric',
            year: 'numeric',
          })}
        </div>
      </div>

      {/* Metrics 4 Cards Row */}
      <DashboardMetricCards summary={summary} />

      {/* Account & Quota Summary */}
      <div className="dashboard-summary-grid grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 shadow-subtle flex flex-col">
          <div className="flex h-5 shrink-0 items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-300 font-semibold mb-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Sức khỏe tài khoản</span>
          </div>
          <div className="grid flex-1 min-h-8 grid-cols-3 gap-1.5">
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Hoạt động</span>
              <span className="text-sm font-bold text-emerald-400 font-tabular">{aliveAccountCount}</span>
            </div>
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Lỗi</span>
              <span className="text-sm font-bold text-rose-400 font-tabular">{deadAccountCount}</span>
            </div>
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Chưa xác minh</span>
              <span className="text-sm font-bold text-amber-400 font-tabular">{uncheckedAccountCount}</span>
            </div>
          </div>
        </div>

        <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 shadow-subtle flex flex-col">
          <div className="flex h-5 shrink-0 items-center justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
              <Activity className="w-3.5 h-3.5 text-cyan-400" />
              <span>Tình trạng quota</span>
            </div>
            <button type="button" onClick={() => onNavigate('quota')} className="text-[10px] text-slate-400 hover:text-white transition-colors">
              Kiểm tra <ArrowUpRight className="inline w-3 h-3" />
            </button>
          </div>
          <div className="grid flex-1 min-h-8 grid-cols-3 gap-1.5">
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Bình thường</span>
              <span className="text-sm font-bold text-emerald-400 font-tabular">{quotaOkCount}</span>
            </div>
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Hết quota</span>
              <span className="text-sm font-bold text-rose-400 font-tabular">{quotaExhaustedCount}</span>
            </div>
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Cần kiểm tra</span>
              <span className="text-sm font-bold text-amber-400 font-tabular">{quotaNeedsCheckCount}</span>
            </div>
          </div>
          <p className="mt-1.5 shrink-0 text-[10px] leading-3 text-slate-500 truncate">
            {latestQuotaCheck ? `Kiểm tra gần nhất ${formatRelativeTime(latestQuotaCheck)}` : 'Chưa có lần kiểm tra quota'}
            {' · '}{checkedQuotaAccounts}/{quotaAccounts.length} nick đã kiểm tra
          </p>
        </div>

        <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 shadow-subtle flex flex-col">
          <div className="flex h-5 shrink-0 items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-300 font-semibold mb-1.5">
            <ArrowUpRight className="w-3.5 h-3.5 text-indigo-400" />
            <span>Nguồn tài khoản</span>
          </div>
          <div className="grid flex-1 min-h-8 grid-cols-2 gap-1.5">
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Nhập từ công cụ</span>
              <span className="text-sm font-bold text-cyan-400 font-tabular">{syncedAccountCount}</span>
            </div>
            <div className="rounded-md bg-canvas-card px-2 py-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">Nhập thủ công</span>
              <span className="text-sm font-bold text-slate-200 font-tabular">{manuallyAddedAccountCount}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Activity & Quota */}
      <div className="dashboard-main-grid grid grid-cols-1 lg:grid-cols-[0.82fr_1.18fr] gap-3">
        <div className="order-2 bg-canvas-panel border border-canvas-border rounded-xl shadow-subtle flex flex-col overflow-hidden">
          {/* Card Header */}
          <div className="px-3.5 py-2.5 border-b border-canvas-borderSubtle flex items-center justify-between shrink-0 gap-2">
            <div className="flex items-center space-x-2 shrink-0">
              <Gauge className="w-4 h-4 text-cyan-400" />
              <h3 className="text-xs font-semibold text-white tracking-wide uppercase">Quota Theo Nick</h3>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 font-mono font-medium">
                {quotaAccounts.length} nick
              </span>
            </div>

            <div className="flex items-center gap-2">
              {/* Segmented view mode toggle */}
              <div className="flex items-center p-0.5 rounded-md bg-canvas-subtle border border-canvas-borderSubtle text-[11px]">
                <button
                  type="button"
                  onClick={() => setQuotaViewMode('flat')}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-all ${
                    quotaViewMode === 'flat'
                      ? 'bg-canvas-card text-cyan-300 shadow-sm border border-canvas-border'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                  title="Hiển thị danh sách phẳng"
                >
                  <List className="w-3 h-3" />
                  <span className="hidden sm:inline">Danh sách</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQuotaViewMode('grouped')}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-all ${
                    quotaViewMode === 'grouped'
                      ? 'bg-canvas-card text-cyan-300 shadow-sm border border-canvas-border'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                  title="Nhóm theo loại nick (nhà cung cấp)"
                >
                  <Layers className="w-3 h-3" />
                  <span className="hidden sm:inline">Theo loại nick</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('quota')}
                className="text-[11px] text-slate-400 hover:text-cyan-300 font-medium transition-colors flex items-center gap-1 group shrink-0"
                title="Mở trang kiểm tra quota chi tiết"
              >
                <span>Chi tiết</span>
                <ArrowUpRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </button>
            </div>
          </div>

          {/* Table Column Headers */}
          <div className="grid grid-cols-[minmax(0,2.2fr)_repeat(3,minmax(0,1fr))] items-center gap-2 px-3.5 py-1.5 bg-canvas-subtle/80 border-b border-canvas-borderSubtle text-[10px] uppercase tracking-wider text-slate-400 font-semibold shrink-0">
            <div className="flex flex-col items-start gap-0.5 min-w-0 pl-1">
              <span>Tài khoản</span>
              <span className="h-[1.5px] w-10 bg-gradient-to-r from-slate-600/60 to-transparent rounded-full" />
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <span className="flex items-center justify-center gap-1 text-slate-300">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.6)]" />
                5 Giờ
              </span>
              <span className="h-[1.5px] w-12 bg-gradient-to-r from-transparent via-cyan-400/60 to-transparent rounded-full" />
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <span className="flex items-center justify-center gap-1 text-slate-300">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.6)]" />
                Tuần
              </span>
              <span className="h-[1.5px] w-12 bg-gradient-to-r from-transparent via-sky-400/60 to-transparent rounded-full" />
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <span className="flex items-center justify-center gap-1 text-slate-300">
                <span className="w-1.5 h-1.5 rounded-full bg-violet-400 shadow-[0_0_6px_rgba(167,139,250,0.6)]" />
                Tháng
              </span>
              <span className="h-[1.5px] w-12 bg-gradient-to-r from-transparent via-violet-400/60 to-transparent rounded-full" />
            </div>
          </div>

          {/* Account Rows List */}
          <div className="dashboard-quota-list max-h-[230px] flex-1 min-h-0 overflow-y-auto divide-y divide-canvas-borderSubtle/50">
            {quotaAccounts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <Gauge className="w-6 h-6 text-slate-600 mb-1.5" />
                <p className="text-xs text-slate-400">Chưa có tài khoản quota nào.</p>
                <button
                  type="button"
                  onClick={() => onNavigate('quota')}
                  className="mt-2 text-[11px] text-cyan-400 hover:underline"
                >
                  Thêm tài khoản trong trang Quota →
                </button>
              </div>
            ) : quotaViewMode === 'flat' ? (
              quotaAccounts.map(renderQuotaAccountRow)
            ) : (
              PROVIDER_ORDER.map((providerKey) => {
                const providerAccounts = quotaAccounts.filter((a) => a.provider === providerKey);
                if (providerAccounts.length === 0) return null;
                const cfg = PROVIDER_CONFIG[providerKey];
                const ProviderIcon = cfg.icon;
                const isExpanded = expandedProviders[providerKey] !== false;

                return (
                  <div key={providerKey} className="divide-y divide-canvas-borderSubtle/30">
                    <button
                      type="button"
                      onClick={() => toggleProviderGroup(providerKey)}
                      className="w-full flex items-center justify-between px-3.5 py-1.5 bg-canvas-card/50 hover:bg-canvas-card/80 transition-colors text-left select-none group/hdr"
                    >
                      <div className="flex items-center gap-2">
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-slate-400 group-hover/hdr:text-slate-200 transition-transform duration-200 ${
                            isExpanded ? 'rotate-0' : '-rotate-90'
                          }`}
                        />
                        <div className="flex items-center gap-1.5">
                          <ProviderIcon className={`w-3.5 h-3.5 ${cfg.textClass}`} />
                          <span className="text-xs font-semibold text-slate-200">{cfg.label}</span>
                        </div>
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-medium border ${cfg.badgeClass}`}>
                          {providerAccounts.length} nick
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 group-hover/hdr:text-slate-400 font-medium">
                        {isExpanded ? 'Đóng' : 'Mở'}
                      </span>
                    </button>
                    {isExpanded && (
                      <div className="divide-y divide-canvas-borderSubtle/40">
                        {providerAccounts.map(renderQuotaAccountRow)}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="order-1 bg-canvas-panel border border-canvas-border rounded-xl p-3 shadow-subtle flex flex-col">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">
            <div className="flex items-center space-x-1.5">
              <Activity className="w-3.5 h-3.5 text-emerald-400 animate-pulse shrink-0" />
              <span>Hoạt động OmniRoute gần đây</span>
            </div>
            <span className="text-slate-500 font-normal">{callLogs.length} hoạt động</span>
          </div>
          <div className="dashboard-activity-list max-h-[230px] flex-1 min-h-0 overflow-y-auto divide-y divide-canvas-borderSubtle">
            {callLogs.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                Chưa có hoạt động nào.
              </div>
            ) : (
              callLogs.slice(0, 10).map((log) => (
                <div key={log.id} className="py-1.5 px-0.5 hover:bg-canvas-card/40 transition-colors flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-emerald-300 truncate">{log.model || 'Không rõ'}</span>
                      <span className="text-[10px] text-slate-400 truncate">({formatOmniRoutePackage(log.combo || log.package)})</span>
                    </div>
                    <div className="text-[10px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      <span className="font-mono text-[10px]">{formatRelativeTime(log.timestamp)}</span>
                      {log.duration_ms ? <span>{log.duration_ms}ms</span> : null}
                      {typeof log.tokens === 'number' ? <span>{log.tokens.toLocaleString()} tokens</span> : null}
                      <OmniRouteRequestSpeed log={log} />
                      {log.account && (
                        <span className="min-w-0 max-w-full whitespace-normal break-all text-slate-500 font-mono" title={log.account}>
                          {log.account}
                        </span>
                      )}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-mono shrink-0 ${
                      log.status && Number(log.status) >= 400
                        ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                        : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                    }`}
                  >
                    {log.status || 200}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Expiring Accounts & Card Insights */}
      <div className="dashboard-bottom-grid grid grid-cols-1 lg:grid-cols-2 items-stretch gap-3">
        {/* Expiring Trial Accounts */}
        <div className="min-h-0 bg-canvas-panel border border-canvas-border rounded-xl shadow-subtle overflow-hidden flex flex-col">
          <div className="px-3.5 py-3 border-b border-canvas-borderSubtle flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Clock className="w-4 h-4 text-amber-400" />
              <h3 className="text-xs font-semibold text-white">Tài Khoản Sắp Hết Hạn Dùng Thử</h3>
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 border border-amber-500/20 text-amber-400">
                7 ngày tới
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('chatgpt')}
                className="text-[10px] text-slate-400 hover:text-white font-medium transition-colors"
              >
                ChatGPT
              </button>
              <button
                type="button"
                onClick={() => onNavigate('antigravity')}
                className="text-[10px] text-slate-400 hover:text-white font-medium transition-colors"
              >
                Antigravity
              </button>
            </div>
          </div>

          <div className="dashboard-expiring-list flex-1 min-h-0 flex flex-col overflow-y-auto divide-y divide-canvas-borderSubtle">
            {expiringAccounts.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-4 text-center">
                <ShieldCheck className="w-7 h-7 text-emerald-500/60 mx-auto mb-1.5" />
                <p className="text-xs text-slate-400">Không có tài khoản nào sắp hết hạn.</p>
                <p className="text-[11px] text-slate-600 mt-0.5">Tất cả tài khoản đều có hạn dùng an toàn.</p>
              </div>
            ) : (
              expiringAccounts.map((acc) => (
                <div
                  key={`${acc.type}-${acc.id}`}
                  className="px-3.5 py-2.5 flex items-center justify-between hover:bg-canvas-cardHover/50 transition-colors group"
                >
                  <div className="flex items-center space-x-2.5 min-w-0 pr-2">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        acc.daysLeft <= 0
                          ? 'bg-rose-500'
                          : acc.daysLeft <= 3
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs text-slate-200 font-medium truncate select-text flex items-center space-x-1.5">
                        <button
                          type="button"
                          onClick={() => onNavigate(acc.type === 'antigravity' ? 'antigravity' : 'chatgpt')}
                          className="truncate text-left hover:text-brand-300 transition-colors"
                          title={`Mở danh sách ${acc.type === 'antigravity' ? 'Antigravity' : 'ChatGPT'}`}
                        >
                          {acc.email}
                        </button>
                        <button
                          onClick={() => copyEmail(acc.email, acc.type, acc.id)}
                          className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-white transition-opacity p-0.5"
                          title="Sao chép email"
                        >
                          {copiedId === `exp-${acc.type}-${acc.id}` ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      <span className="text-[10px] text-slate-500">
                        {acc.type === 'antigravity' ? 'Antigravity · ' : 'ChatGPT · '}
                        Hạn: {formatDashboardDate(acc.trial_end_date)}
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0">
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-md font-medium ${
                        acc.daysLeft <= 0
                          ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                          : acc.daysLeft <= 3
                          ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                          : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                      }`}
                    >
                      {acc.daysLeft < 0
                        ? `Quá hạn ${Math.abs(acc.daysLeft)} ngày`
                        : acc.daysLeft === 0
                        ? 'Hết hạn hôm nay'
                        : `Còn ${acc.daysLeft} ngày`}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Card Insights */}
        <div className="min-h-0 bg-canvas-panel border border-canvas-border rounded-xl shadow-subtle overflow-hidden flex flex-col">
          <div className="shrink-0 px-3.5 py-3 border-b border-canvas-borderSubtle flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <CreditCard className="w-4 h-4 text-indigo-400" />
              <h3 className="text-xs font-semibold text-white">Phân Tích Thẻ Ngân Hàng</h3>
            </div>
            <button
              onClick={() => onNavigate('cards')}
              className="text-[11px] text-slate-400 hover:text-white flex items-center space-x-1 font-medium transition-colors"
            >
              <span>Kho thẻ</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>

          <div className="dashboard-card-insights flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2">
            {/* Most Recent Card Used */}
            <div className="shrink-0 bg-canvas-card border border-canvas-borderSubtle rounded-lg p-2 flex flex-col justify-center">
              <div className="flex items-center justify-between text-[9px] uppercase tracking-wider text-slate-400 font-semibold mb-1">
                <span className="flex items-center space-x-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Thẻ được gán lần gần nhất</span>
                </span>
                {summary?.mostRecentCard ? (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-800/60 text-cyan-300 font-medium">
                    {summary.mostRecentCard.daysAgoText || `${summary.mostRecentCard.daysAgo} ngày trước`}
                  </span>
                ) : (
                  <span className="text-slate-500 text-[10px]">Chưa phát sinh</span>
                )}
              </div>
              {summary?.mostRecentCard ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-200 truncate">{summary.mostRecentCard.alias}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                      {summary.mostRecentCard.bank_name || 'Ngân hàng'} • ****<span className="font-mono">{summary.mostRecentCard.card_last4}</span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="text-xs font-medium text-slate-300">
                      {new Date(summary.mostRecentCard.last_used_at).toLocaleDateString('vi-VN')}
                    </span>
                    <p className="text-[10px] text-slate-500">
                      Cách đây <span className="text-cyan-400 font-bold">{summary.mostRecentCard.daysAgo}</span> ngày
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Chưa có thẻ nào được gán cho tài khoản.</p>
              )}
            </div>

            {/* Most Used Card */}
            <div className="shrink-0 bg-canvas-card border border-canvas-borderSubtle rounded-lg p-2 flex flex-col justify-center">
              <div className="flex items-center justify-between text-[9px] uppercase tracking-wider text-slate-400 font-semibold mb-1">
                <span>Thẻ được gắn nhiều nhất</span>
                <span className="text-emerald-400">Tần suất cao</span>
              </div>
              {mostUsedCard ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-200 truncate">{mostUsedCard.alias}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                      {mostUsedCard.bank_name || 'Ngân hàng'} • ****<span className="font-mono">{mostUsedCard.card_last4}</span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="text-lg font-bold text-slate-100 font-tabular">
                      {mostUsedCard.usage_count}
                    </span>
                    <p className="text-[10px] text-slate-500">lượt gán</p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Chưa có thẻ nào trong hệ thống.</p>
              )}
            </div>

            {/* Unlinked Cards */}
            <div className="shrink-0 bg-canvas-card border border-canvas-borderSubtle rounded-lg p-2 flex flex-col justify-center">
              <div className="flex items-center justify-between text-[9px] uppercase tracking-wider text-slate-400 font-semibold mb-1">
                <span className="flex items-center space-x-1.5">
                  <Link2Off className="w-3.5 h-3.5 text-slate-400" />
                  <span>Thẻ chưa gắn tài khoản nào</span>
                </span>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-canvas-panel border border-canvas-border text-slate-300">
                  {unlinkedCards.length} thẻ trống
                </span>
              </div>
              {unlinkedCards.length === 0 ? (
                <p className="text-xs text-slate-500 flex items-center space-x-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
                  <span>Tất cả thẻ đều đang có tài khoản liên kết hoạt động.</span>
                </p>
              ) : (
                <div className="space-y-1 overflow-y-auto pr-1">
                  {unlinkedCards.slice(0, 2).map((card) => (
                    <div
                      key={card.id}
                      className="flex items-center justify-between gap-2 text-xs py-1 px-1.5 rounded hover:bg-canvas-cardHover/70 transition-colors"
                    >
                      <span className="text-slate-300 font-medium truncate min-w-0 flex-1">
                        {card.alias}
                      </span>
                      <span className="text-[11px] text-slate-500 shrink-0 whitespace-nowrap">
                        {card.bank_name || 'Thẻ'} (****<span className="font-mono">{card.card_last4}</span>)
                      </span>
                    </div>
                  ))}
                  {unlinkedCards.length > 2 && (
                    <p className="text-[10px] text-slate-500 text-center pt-1">
                      + {unlinkedCards.length - 2} thẻ chưa liên kết khác...
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
