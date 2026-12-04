import React from 'react';
import { DashboardSummary } from '../../shared/types';
import { Bot, AlertTriangle, Sparkles, CreditCard } from 'lucide-react';

interface MetricsCardsProps {
  summary: DashboardSummary | null;
}

export const MetricsCards: React.FC<MetricsCardsProps> = ({ summary }) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
      <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] uppercase font-semibold tracking-wider text-slate-400 mb-0.5">
            ChatGPT Trial
          </div>
          <div className="flex items-baseline space-x-1.5">
            <span className="text-xl font-bold text-white font-tabular">{summary?.chatgptActive ?? 0}</span>
            <span className="text-[11px] text-slate-500 font-tabular">/ {summary?.chatgptTotal ?? 0} tổng</span>
          </div>
          <div className="text-[10px] text-emerald-400 mt-0.5">
            {summary?.chatgptEmailChanged ?? 0} đã đổi email
          </div>
        </div>
        <div className="w-8 h-8 rounded-lg bg-canvas-card border border-canvas-borderSubtle flex items-center justify-center text-emerald-400">
          <Bot className="w-4 h-4" />
        </div>
      </div>

      <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] uppercase font-semibold tracking-wider text-slate-400 mb-0.5">
            Sắp Hết Hạn
          </div>
          <div className="flex items-baseline space-x-1.5">
            <span className="text-xl font-bold text-amber-400 font-tabular">{summary?.chatgptExpiringSoon ?? 0}</span>
            <span className="text-[11px] text-slate-500 font-tabular">trong 3 ngày</span>
          </div>
          <div className="text-[10px] text-rose-400 mt-0.5">
            {summary?.chatgptExpired ?? 0} đã hết hạn
          </div>
        </div>
        <div className="w-8 h-8 rounded-lg bg-canvas-card border border-canvas-borderSubtle flex items-center justify-center text-amber-400">
          <AlertTriangle className="w-4 h-4" />
        </div>
      </div>

      <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] uppercase font-semibold tracking-wider text-slate-400 mb-0.5">
            Kho Antigravity
          </div>
          <div className="flex items-baseline space-x-1.5">
            <span className="text-xl font-bold text-sky-400 font-tabular">{summary?.antigravityTotal ?? 0}</span>
            <span className="text-[11px] text-slate-500 font-tabular">tài khoản</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Google OAuth Quota</div>
        </div>
        <div className="w-8 h-8 rounded-lg bg-canvas-card border border-canvas-borderSubtle flex items-center justify-center text-sky-400">
          <Sparkles className="w-4 h-4" />
        </div>
      </div>

      <div className="bg-canvas-panel border border-canvas-border rounded-xl p-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] uppercase font-semibold tracking-wider text-slate-400 mb-0.5">
            Thẻ Thanh Toán
          </div>
          <div className="flex items-baseline space-x-1.5">
            <span className="text-xl font-bold text-indigo-400 font-tabular">{summary?.cardsActive ?? 0}</span>
            <span className="text-[11px] text-slate-500 font-tabular">/ {summary?.cardsTotal ?? 0} khả dụng</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Tần suất dùng</div>
        </div>
        <div className="w-8 h-8 rounded-lg bg-canvas-card border border-canvas-borderSubtle flex items-center justify-center text-indigo-400">
          <CreditCard className="w-4 h-4" />
        </div>
      </div>
    </div>
  );
};
