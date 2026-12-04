import { AlertTriangle, Bot, CreditCard, Sparkles } from 'lucide-react';
import type { DashboardSummary } from '../../../shared/types';

export const DashboardMetricCards = ({ summary }: { summary: DashboardSummary | null }) => {
  const statCards = [
    {
      label: 'ChatGPT Trial Hoạt Động',
      value: summary?.chatgptActive ?? 0,
      total: summary?.chatgptTotal ?? 0,
      unit: 'tài khoản',
      meta: `${summary?.chatgptEmailChanged ?? 0} đã đổi email`,
      metaPositive: true,
      icon: Bot,
      color: 'text-emerald-400',
    },
    {
      label: 'Sắp Hết Hạn (3 ngày)',
      value: summary?.chatgptExpiringSoon ?? 0,
      total: null,
      unit: 'tài khoản',
      meta: (summary?.chatgptExpired ?? 0) > 0
        ? `${summary?.chatgptExpired} tài khoản đã quá hạn`
        : summary?.chatgptExpiringSoon
        ? 'Cần kiểm tra gia hạn'
        : 'Không có nick cận hạn',
      metaPositive: !((summary?.chatgptExpired ?? 0) > 0 || (summary?.chatgptExpiringSoon ?? 0) > 0),
      metaColor: (summary?.chatgptExpired ?? 0) > 0
        ? 'text-rose-400'
        : (summary?.chatgptExpiringSoon ?? 0) > 0
        ? 'text-amber-400'
        : 'text-slate-400',
      icon: AlertTriangle,
      color: (summary?.chatgptExpired ?? 0) > 0 ? 'text-rose-400' : 'text-amber-400',
    },
    {
      label: 'Kho Nick Antigravity',
      value: summary?.antigravityTotal ?? 0,
      total: null,
      unit: 'tài khoản',
      meta: 'Google OAuth Quota',
      metaPositive: true,
      icon: Sparkles,
      color: 'text-sky-400',
    },
    {
      label: 'Kho Thẻ Thanh Toán',
      value: summary?.cardsActive ?? 0,
      total: summary?.cardsTotal ?? 0,
      unit: 'khả dụng',
      meta: 'Tần suất sử dụng',
      metaPositive: true,
      icon: CreditCard,
      color: 'text-indigo-400',
    },
  ];

  return (
    <div className="dashboard-summary-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {statCards.map((stat) => {
        const Icon = stat.icon;
        return (
          <div
            key={stat.label}
            className="bg-canvas-panel border border-canvas-border rounded-xl p-3 hover:border-slate-700 transition-colors shadow-subtle flex flex-col justify-between"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400 truncate">
                {stat.label}
              </span>
              <div className="w-6 h-6 rounded-md bg-canvas-card border border-canvas-borderSubtle flex items-center justify-center text-slate-400 shrink-0">
                <Icon className={`w-3.5 h-3.5 ${stat.color}`} />
              </div>
            </div>

            <div>
              <div className="flex items-baseline space-x-1.5">
                <span className="text-2xl font-bold text-white font-tabular tracking-tight">
                  {stat.value}
                </span>
                {stat.total !== null ? (
                  <span className="text-[11px] text-slate-500 font-tabular">
                    / {stat.total} {stat.unit}
                  </span>
                ) : stat.unit ? (
                  <span className="text-[11px] text-slate-500 font-tabular">
                    {stat.unit}
                  </span>
                ) : null}
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px]">
                <span
                  className={`${
                    stat.metaColor || (stat.metaPositive ? 'text-slate-400' : 'text-rose-400')
                  } truncate`}
                >
                  {stat.meta}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
