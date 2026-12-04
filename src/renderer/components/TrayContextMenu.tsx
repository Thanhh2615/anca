import { useEffect, useRef, useState } from 'react';
import { AppWindow, Layers, RefreshCw, Power, Laptop, Gauge, PanelsTopLeft, Route } from 'lucide-react';
import type { TrayMenuAction } from '../../shared/tray-panel';
import ancaLogo from '../../../assets/anca.png';

const navigationItems: { action: TrayMenuAction; label: string; icon: typeof AppWindow }[] = [
  { action: 'open-app', label: 'Mở ứng dụng', icon: AppWindow },
  { action: 'open-panel', label: 'Bảng xem nhanh', icon: Layers },
  { action: 'open-quota', label: 'Quản lý Quota', icon: Gauge },
  { action: 'open-cockpit', label: 'Cockpit', icon: PanelsTopLeft },
  { action: 'open-omniroute', label: 'OmniRoute', icon: Route },
];
const buttonClass = 'w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-white/5 active:bg-white/10 transition-colors text-left disabled:opacity-50 disabled:cursor-wait';

export function TrayContextMenu() {
  const [autostart, setAutostart] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const content = contentRef.current;
    if (!content || !window.trayMenuAPI) return;
    const publishHeight = () => {
      void window.trayMenuAPI?.reportContentHeight(content.scrollHeight + 2).catch(() => {
        setFailed(true);
        setNotice('Không điều chỉnh được kích thước menu. Hãy mở lại Anca.');
      });
    };
    const observer = new ResizeObserver(publishHeight);
    observer.observe(content);
    publishHeight();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const api = window.trayMenuAPI;
    if (!api) {
      setFailed(true);
      setNotice('Menu chưa kết nối với Anca. Hãy thoát và mở lại ứng dụng.');
      return;
    }
    const unsubscribe = api.onSync(state => setAutostart(state.isAutostart));
    void api.getAutostart().then(setAutostart).catch(() => {
      setFailed(true);
      setNotice('Không đọc được cài đặt khởi động Windows.');
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') window.trayMenuAPI?.close();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleAction = async (action: TrayMenuAction) => {
    if (pending || !window.trayMenuAPI) return;
    setPending(true);
    setFailed(false);
    setNotice('Đang xử lý…');
    try {
      const result = await window.trayMenuAPI.triggerAction(action);
      setFailed(!result.success);
      setNotice(result.message ?? 'Đã thực hiện.');
    } catch {
      setFailed(true);
      setNotice('Không kết nối được với Anca. Hãy thử lại hoặc mở lại ứng dụng.');
    } finally { setPending(false); }
  };

  const handleToggleAutostart = async () => {
    if (pending || !window.trayMenuAPI) return;
    setPending(true);
    setFailed(false);
    try {
      const saved = await window.trayMenuAPI.setAutostart(!autostart);
      setAutostart(saved);
      setNotice(saved ? 'Đã bật khởi động cùng Windows.' : 'Đã tắt khởi động cùng Windows.');
    } catch {
      setFailed(true);
      setNotice('Windows chưa lưu cài đặt. Kiểm tra Settings → Apps → Startup rồi thử lại.');
    } finally { setPending(false); }
  };

  return (
    <div ref={contentRef} className="w-full max-h-screen overflow-y-auto select-none rounded-xl border border-[#252936] bg-[#12141a]/95 p-1.5 shadow-2xl font-sans text-slate-200">
      <header className="flex items-center gap-2 px-2.5 py-2 mb-1 border-b border-[#252936]">
        <img src={ancaLogo} alt="" className="h-4 w-4 rounded" />
        <span className="text-xs font-bold text-white">Anca</span>
        <span className="ml-auto text-[10px] text-slate-400">Alt + Shift + W · Xem nhanh</span>
      </header>
      <nav aria-label="Điều hướng nhanh" className="space-y-0.5">
        {navigationItems.slice(0, 2).map(({ action, label, icon: Icon }) => (
          <button key={action} type="button" data-action={action} disabled={pending} onClick={() => void handleAction(action)} className={buttonClass}>
            <Icon className="w-3.5 h-3.5 text-indigo-400 shrink-0" />{label}
          </button>
        ))}
        <div className="grid grid-cols-3 gap-1 px-1 py-1">
          {navigationItems.slice(2).map(({ action, label, icon: Icon }) => (
            <button key={action} type="button" data-action={action} disabled={pending} onClick={() => void handleAction(action)} className="flex flex-col items-center gap-1.5 rounded-lg border border-white/5 bg-white/[0.025] px-1 py-2 text-[11px] hover:bg-white/10 disabled:opacity-50">
              <Icon className="h-4 w-4 text-indigo-400" />{label === 'Quản lý Quota' ? 'Quota' : label}
            </button>
          ))}
        </div>
      </nav>
      <div className="h-px bg-[#252936] my-1" />
      <button type="button" data-action="check-quota" disabled={pending} onClick={() => void handleAction('check-quota')} className={buttonClass}>
        <RefreshCw className="w-3.5 h-3.5 text-cyan-400 shrink-0" />Kiểm tra quota ngay
      </button>
      <button type="button" data-action="scan" disabled={pending} onClick={() => void handleAction('scan')} className={buttonClass} title="Đọc hạn đã lưu trong Anca; không gọi nhà cung cấp để cập nhật hạn.">
        <RefreshCw className="w-3.5 h-3.5 text-amber-400 shrink-0" />Kiểm tra hạn đã lưu
      </button>
      <button type="button" role="switch" aria-checked={autostart} disabled={pending} onClick={() => void handleToggleAutostart()} className={buttonClass}>
        <Laptop className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span className="flex-1">Khởi động cùng Windows</span>
        <span className={`flex h-3.5 w-6 shrink-0 items-center rounded-full px-0.5 ${autostart ? 'justify-end bg-indigo-600' : 'bg-slate-700'}`}>
          <span className="h-2.5 w-2.5 rounded-full bg-white" />
        </span>
      </button>
      <div className="h-px bg-[#252936] my-1" />
      <button type="button" data-action="quit" disabled={pending} onClick={() => void handleAction('quit')} className={`${buttonClass} text-rose-400`}>
        <Power className="w-3.5 h-3.5 shrink-0" />Thoát hoàn toàn
      </button>
      {notice && (
        <p role={failed ? 'alert' : 'status'} aria-live="polite" className={`px-2.5 pt-1 text-[10px] leading-relaxed ${failed ? 'text-rose-300' : 'text-slate-400'}`}>
          {notice}
        </p>
      )}
    </div>
  );
}
