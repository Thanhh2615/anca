import React from 'react';
import { Plus, Sparkles, Link2, Mail, BellRing, RefreshCw } from 'lucide-react';

interface ToolbarProps {
  onAddChatGPT: () => void;
  onAddAntigravity: () => void;
  onAddCard: () => void;
  onRecommendCard: () => void;
  onConfirmLink: () => void;
  onChangeEmail: () => void;
  onCheckTrial: () => void;
  onSyncOmniRoute?: () => void;
  isSyncingOmniRoute?: boolean;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  onAddChatGPT,
  onAddAntigravity,
  onAddCard,
  onRecommendCard,
  onConfirmLink,
  onChangeEmail,
  onCheckTrial,
  onSyncOmniRoute,
  isSyncingOmniRoute,
}) => {
  return (
    <div className="bg-canvas-panel border border-canvas-border rounded-xl p-2.5 mb-4 flex flex-wrap items-center justify-between gap-2 shadow-subtle">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={onAddChatGPT}
          className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Thêm ChatGPT</span>
        </button>

        <button
          onClick={onAddAntigravity}
          className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-200 text-xs font-medium transition-colors"
        >
          <Plus className="w-3.5 h-3.5 text-sky-400" />
          <span>Thêm Antigravity</span>
        </button>

        <button
          onClick={onAddCard}
          className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-200 text-xs font-medium transition-colors"
        >
          <Plus className="w-3.5 h-3.5 text-emerald-400" />
          <span>Thêm Thẻ</span>
        </button>

        <div className="h-4 w-[1px] bg-canvas-border mx-1 hidden sm:block" />

        <button
          onClick={onRecommendCard}
          className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-canvas-card hover:bg-canvas-cardHover border border-canvas-border text-slate-300 text-xs font-medium transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
          <span>Đề Xuất Thẻ</span>
        </button>

        <button
          onClick={onConfirmLink}
          className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-canvas-card hover:bg-canvas-cardHover border border-canvas-border text-slate-300 text-xs font-medium transition-colors"
        >
          <Link2 className="w-3.5 h-3.5 text-slate-400" />
          <span>Gắn Thẻ</span>
        </button>

        <button
          onClick={onChangeEmail}
          className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-canvas-card hover:bg-canvas-cardHover border border-canvas-border text-slate-300 text-xs font-medium transition-colors"
        >
          <Mail className="w-3.5 h-3.5 text-slate-400" />
          <span>Đổi Email</span>
        </button>
      </div>

      <div className="flex items-center gap-2">
        {onSyncOmniRoute && (
          <button
            onClick={onSyncOmniRoute}
            disabled={isSyncingOmniRoute}
            title="Nhập danh sách Antigravity và Codex từ OmniRoute + Cockpit"
            className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-canvas-card hover:bg-canvas-cardHover border border-cyan-500/30 text-cyan-300 text-xs font-medium transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isSyncingOmniRoute ? 'animate-spin' : ''}`} />
            <span>Đồng bộ tài khoản</span>
          </button>
        )}

        <button
          onClick={onCheckTrial}
          title="Quét thông báo hạn trial hệ thống"
          className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-canvas-card hover:bg-canvas-cardHover border border-canvas-border text-slate-300 text-xs transition-colors"
        >
          <BellRing className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden md:inline">Quét Hạn Trial</span>
        </button>
      </div>
    </div>
  );
};
