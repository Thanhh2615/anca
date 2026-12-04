import React, { useEffect, useState } from 'react';
import { ActiveTab } from '../../shared/types';
import ancaLogo from '../../../assets/anca.png';
import {
  LayoutDashboard,
  Bot,
  Sparkles,
  CreditCard,
  ScrollText,
  Download,
  Upload,
  ChevronRight,
  RefreshCw,
  Globe,
  Gauge,
  Cpu,
  SlidersHorizontal,
} from 'lucide-react';

const SIDEBAR_AI_POLL_INTERVAL_MS = 30000;
const SIDEBAR_AI_FOCUS_COOLDOWN_MS = 2000;

interface SidebarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  counts: {
    chatgpt: number;
    antigravity: number;
    cards: number;
  };
  onOpenAiSettings: () => void;
  onExport: () => void;
  onImport: () => void;
  onSyncOmniRoute?: () => void;
  isSyncingOmniRoute?: boolean;
  onOpenCockpitTools?: () => void;
  appVersion: string;
  currentAiModel?: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onTabChange,
  counts,
  onOpenAiSettings,
  onExport,
  onImport,
  onSyncOmniRoute,
  isSyncingOmniRoute,
  onOpenCockpitTools: _onOpenCockpitTools,
  appVersion,
  currentAiModel,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [internalAiModel, setInternalAiModel] = useState<string>('');

  useEffect(() => {
    const state: {
      active: boolean;
      inFlight: boolean;
      lastLoadedAt: number;
      intervalId: ReturnType<typeof setInterval> | null;
    } = {
      active: true,
      inFlight: false,
      lastLoadedAt: 0,
      intervalId: null,
    };

    const isInteractive = () =>
      !document.hidden && (typeof document.hasFocus !== 'function' || document.hasFocus());

    const loadAiModel = async (force: boolean) => {
      if (!state.active || state.inFlight || !window.electronAPI?.inspectAncaAi) return;
      if (!force && Date.now() - state.lastLoadedAt < SIDEBAR_AI_FOCUS_COOLDOWN_MS) return;
      state.inFlight = true;
      try {
        const inspect = await window.electronAPI.inspectAncaAi();
        state.lastLoadedAt = Date.now();
        if (state.active && inspect?.config?.model) {
          setInternalAiModel(inspect.config.model);
        }
      } catch {
        // Silently handle transient inspection errors
      } finally {
        state.inFlight = false;
      }
    };

    const stopPolling = () => {
      if (state.intervalId === null) return;
      clearInterval(state.intervalId);
      state.intervalId = null;
    };

    const syncPollingState = () => {
      if (!isInteractive()) {
        stopPolling();
        return;
      }
      if (state.intervalId !== null) return;
      state.intervalId = setInterval(() => {
        if (!isInteractive()) {
          stopPolling();
          return;
        }
        void loadAiModel(true);
      }, SIDEBAR_AI_POLL_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      syncPollingState();
      if (!document.hidden) void loadAiModel(false);
    };

    const handleFocus = () => {
      syncPollingState();
      void loadAiModel(false);
    };

    const handleBlur = () => {
      stopPolling();
    };

    void loadAiModel(true);
    syncPollingState();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);
    return () => {
      state.active = false;
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  const displayModel = currentAiModel || internalAiModel || 'gpt-6.1-sol';

  const menuItems = [
    {
      id: 'dashboard' as ActiveTab,
      label: 'Tổng quan',
      icon: LayoutDashboard,
      badge: null,
    },
    {
      id: 'quota' as ActiveTab,
      label: 'Kiểm Tra Quota',
      icon: Gauge,
      badge: null,
    },
    {
      id: 'chatgpt' as ActiveTab,
      label: 'ChatGPT Codex',
      icon: Bot,
      badge: counts.chatgpt,
    },
    {
      id: 'antigravity' as ActiveTab,
      label: 'Antigravity Google',
      icon: Sparkles,
      badge: counts.antigravity,
    },
    {
      id: 'cards' as ActiveTab,
      label: 'Kho Thẻ Ngân Hàng',
      icon: CreditCard,
      badge: counts.cards,
    },
    {
      id: 'omniroute' as ActiveTab,
      label: 'OmniRoute',
      icon: Globe,
      badge: null,
    },
    {
      id: 'omo-hybrid' as ActiveTab,
      label: 'Hybrid OmO',
      icon: Cpu,
      badge: null,
    },
    {
      id: 'logs' as ActiveTab,
      label: 'Nhật Ký Hoạt Động',
      icon: ScrollText,
      badge: null,
    },
  ];

  return (
    <aside
      className={`h-full bg-canvas-panel border-r border-canvas-border flex flex-col justify-between shrink-0 select-none overflow-hidden transition-[width] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
        collapsed ? 'w-16' : 'w-60'
      }`}
    >
      {/* Brand & Logo Header */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0">
        {/* Brand & Logo Header — bấm để thu gọn / mở rộng Sidebar */}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? 'Mở rộng Sidebar' : 'Thu gọn Sidebar'}
          aria-label={collapsed ? 'Mở rộng Sidebar' : 'Thu gọn Sidebar'}
          aria-expanded={!collapsed}
          className={`relative h-14 w-full border-b border-canvas-borderSubtle flex items-center cursor-pointer hover:bg-canvas-cardHover/50 transition-colors duration-150 app-region-no-drag overflow-hidden text-left ${
            collapsed ? 'justify-center px-0' : 'px-[18px]'
          }`}
        >
          <div className="flex items-center min-w-0">
            <img
              src={ancaLogo}
              alt="Anca"
              className="w-7 h-7 rounded-md object-cover border border-canvas-border shrink-0"
            />

            <div
              className={`leading-none overflow-hidden whitespace-nowrap transition-all duration-200 ${
                collapsed ? 'opacity-0 max-w-0 pointer-events-none' : 'opacity-100 max-w-[120px] ml-2.5'
              }`}
            >
                <h1 className="text-xs font-semibold text-white tracking-tight">Anca</h1>
                <p className="text-[10px] text-slate-500 mt-1">Account & Card</p>
              </div>

          </div>


            <ChevronRight
              className={`w-4 h-4 text-slate-500 shrink-0 absolute right-3.5 top-1/2 -translate-y-1/2 transition-all duration-200 ${
                collapsed ? 'opacity-0 pointer-events-none scale-75' : 'opacity-100 scale-100'
              }`}
            />

        </button>

        {/* Navigation Menu */}
        <nav className="p-2 space-y-1 overflow-x-hidden">

            <div
              className={`px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap overflow-hidden transition-all duration-200 ${
                collapsed ? 'opacity-0 max-h-0 py-0' : 'opacity-100 max-h-8 pt-2 pb-1'
              }`}
            >
              Quản Lý
            </div>

          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center relative rounded-lg text-xs transition-colors duration-150 py-2.5 ${
                  collapsed ? 'justify-center px-0' : 'px-3'
                } ${
                  isActive
                    ? 'bg-white/[0.08] text-white font-medium border border-white/[0.08]'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-canvas-cardHover/60 border border-transparent'
                }`}
              >
                                <Icon
                  className={`w-4 h-4 shrink-0 transition-colors ${
                    isActive ? 'text-indigo-400' : 'text-slate-400'
                  }`}
                />
                <span
                  className={`truncate whitespace-nowrap overflow-hidden text-left transition-all duration-200 ${
                    collapsed
                      ? 'opacity-0 max-w-0 ml-0 pointer-events-none'
                      : 'opacity-100 max-w-[140px] ml-2.5 flex-1'
                  }`}
                  aria-hidden={collapsed}
                >
                  {item.label}
                </span>

                {!collapsed && item.badge !== null && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded tabular-nums leading-none ml-2 shrink-0 ${
                      isActive
                        ? 'bg-white/10 text-white font-semibold'
                        : 'bg-canvas-card border border-canvas-borderSubtle text-slate-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}

                {collapsed && item.badge !== null && item.badge > 0 && (
                  <span
                    className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full bg-indigo-400"
                    title={`${item.badge} ${item.label}`}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Footer Backup & System Controls */}
      <div className="p-2 border-t border-canvas-borderSubtle bg-canvas-subtle/50 shrink-0 overflow-hidden">
        <div className="grid grid-cols-1 grid-rows-1">
          {/* Expanded footer */}
          <div
            className={`col-start-1 row-start-1 space-y-1.5 transition-opacity duration-200 ease-out motion-reduce:transition-none ${
              collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
            aria-hidden={collapsed}
          >
            {onSyncOmniRoute && (
              <button
                onClick={onSyncOmniRoute}
                disabled={isSyncingOmniRoute}
                title="Nhập danh sách Antigravity và Codex từ OmniRoute + Cockpit"
                className="w-full flex items-center justify-center space-x-1.5 px-2.5 py-1.5 rounded-md bg-cyan-950/40 border border-cyan-500/30 hover:bg-cyan-900/40 text-[11px] font-medium text-cyan-300 hover:text-cyan-200 transition-colors disabled:opacity-50 whitespace-nowrap overflow-hidden"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 shrink-0 ${isSyncingOmniRoute ? 'animate-spin' : ''}`} />
                <span className="truncate">Đồng bộ tài khoản</span>
              </button>
            )}

            <button
              type="button"
              tabIndex={collapsed ? -1 : 0}
              onClick={onOpenAiSettings}
              title={`Cấu hình AI · ${displayModel}`}
              aria-haspopup="dialog"
              aria-label={`Cấu hình AI — ${displayModel}`}
              className="group w-full flex items-center justify-between px-2.5 py-1.5 rounded-md border border-canvas-border bg-canvas-card/70 hover:bg-canvas-cardHover hover:border-indigo-500/30 text-left transition-all duration-150 shadow-subtle"
            >
              <div className="flex items-center space-x-1.5 min-w-0 flex-1">
                <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400 group-hover:text-indigo-300 shrink-0 transition-colors" />
                <span className="truncate text-[11px] font-medium text-slate-200 group-hover:text-white transition-colors">
                  Cấu hình AI
                </span>
                <span className="sr-only">Model &amp; nguồn dùng chung</span>
              </div>
              <div className="flex items-center space-x-1 shrink-0 pl-1">
                <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/25 text-[10px] font-medium text-indigo-300 group-hover:text-indigo-200 group-hover:border-indigo-500/40 transition-colors max-w-[76px] truncate leading-none">
                  {displayModel}
                </span>
                <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-500 group-hover:text-indigo-300 group-hover:translate-x-0.5 transition-all" />
              </div>
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={onExport}
                title="Sao lưu toàn bộ dữ liệu ra file JSON"
                className="flex items-center justify-center space-x-1 px-2 py-1.5 rounded-md bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover hover:border-slate-600 text-[11px] font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap overflow-hidden"
              >
                <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">Sao lưu</span>
              </button>
              <button
                onClick={onImport}
                title="Phục hồi dữ liệu từ file JSON sao lưu"
                className="flex items-center justify-center space-x-1 px-2 py-1.5 rounded-md bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover hover:border-slate-600 text-[11px] font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap overflow-hidden"
              >
                <Upload className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">Phục hồi</span>
              </button>
            </div>
            <div className="flex items-center justify-between px-1.5 pt-1 text-[10px] text-slate-500 whitespace-nowrap overflow-hidden">
              <span>v{appVersion || '1.0.0'}</span>
              <span className="flex items-center gap-1.5 text-slate-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
                <span>SQLite hoạt động</span>
              </span>
            </div>
          </div>

          {/* Collapsed footer */}
          <div
            className={`col-start-1 row-start-1 flex flex-col items-center justify-center space-y-1.5 transition-opacity duration-200 ease-out motion-reduce:transition-none ${
              collapsed ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
            aria-hidden={!collapsed}
          >
            {onSyncOmniRoute && (
              <button
                onClick={onSyncOmniRoute}
                disabled={isSyncingOmniRoute}
                title="Đồng bộ tài khoản"
                className="p-1.5 rounded-md bg-cyan-950/40 border border-cyan-500/30 hover:bg-cyan-900/40 text-cyan-300 hover:text-white transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingOmniRoute ? 'animate-spin' : ''}`} />
              </button>
            )}

            <button
              type="button"
              tabIndex={collapsed ? 0 : -1}
              onClick={onOpenAiSettings}
              title={`Cấu hình AI · ${displayModel}`}
              aria-label="Cấu hình AI"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-canvas-border bg-canvas-card/80 p-1.5 text-indigo-300 transition-colors hover:border-indigo-500/30 hover:bg-canvas-cardHover hover:text-white"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onExport}
              title="Sao lưu JSON"
              className="p-1.5 rounded-md bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-400 hover:text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onImport}
              title="Phục hồi JSON"
              className="p-1.5 rounded-md bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-400 hover:text-white transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
            <span
              className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1"
              title="SQLite đang hoạt động"
            ></span>
          </div>
        </div>
      </div>
    </aside>
  );
};
