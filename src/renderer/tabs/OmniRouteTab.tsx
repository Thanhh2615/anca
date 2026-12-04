import { OmniRouteRequestSpeed } from '../components/OmniRouteRequestSpeed';
import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, ExternalLink, AlertTriangle, Globe, Activity, ChevronDown, ChevronUp, Terminal } from 'lucide-react';
import { OmniRouteCallLog, OmniRouteServerLog } from '../../shared/types';
import { formatRelativeTime } from '../utils/timeFormat';
import { isOmniRouteActivityCall, formatOmniRoutePackage } from '../../shared/omniroute-calls';
import type { OmniRouteStartupSnapshot } from '../../shared/omniroute-startup';

// Must match the address the backend probes: OmniRoute binds 127.0.0.1 only, and `localhost`
// resolves to ::1 first on Windows, so the webview would fail while the server is healthy.
const OMNIROUTE_URL = 'http://127.0.0.1:20130/';

interface OmniRouteLoginRequest { id: number; provider: 'codex' | 'antigravity'; email: string; }

interface OmniRouteTabProps { isActive: boolean; loginRequest?: OmniRouteLoginRequest | null; }

export const OmniRouteTab = React.memo(function OmniRouteTab({ isActive, loginRequest }: OmniRouteTabProps) {
  const webviewRef = useRef<any>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const toggleBtnRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [startupError, setStartupError] = useState('');
  const [starting, setStarting] = useState(false);
  const [startupSnapshot, setStartupSnapshot] = useState<OmniRouteStartupSnapshot | null>(null);
  const startupPendingRef = useRef(false);
  const [callLogs, setCallLogs] = useState<OmniRouteCallLog[]>([]);
  const [serverLogs, setServerLogs] = useState<OmniRouteServerLog[]>([]);
  const [activeView, setActiveView] = useState<'browser' | 'logs'>('browser');
  const activityVisibility = useRef({ isActive, activeView });
  activityVisibility.current = { isActive, activeView };
  const retainedServerLogs = useRef<OmniRouteServerLog[]>([]);
  const retainedCallLogs = useRef<OmniRouteCallLog[]>([]);
  const serverFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showLogList, setShowLogList] = useState(false);
  const [, setTick] = useState(0);
  const logEndRef = useRef<HTMLDivElement>(null);
  const loginNavigation = useRef({ request: loginRequest, applied: 0 });
  loginNavigation.current.request = loginRequest;

  // Cập nhật relative time mỗi 5 giây
  useEffect(() => {
    if (!isActive || activeView !== 'browser') return;
    const timer = setInterval(() => setTick((t) => t + 1), 5000);
    return () => clearInterval(timer);
  }, [isActive, activeView]);

  useEffect(() => {
    if (serverFlushTimer.current) clearTimeout(serverFlushTimer.current);
    if (callFlushTimer.current) clearTimeout(callFlushTimer.current);
    serverFlushTimer.current = null;
    callFlushTimer.current = null;
    if (!isActive) return;
    if (activeView === 'logs') setServerLogs(retainedServerLogs.current);
    else setCallLogs(retainedCallLogs.current);
  }, [isActive, activeView]);

  // Phản ánh đúng pha khởi động do main process công bố (kiểm tra, cập nhật, khởi chạy, sẵn sàng).
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.onOmniRouteStartupStatus) return;
    let active = true;
    const apply = (snapshot: OmniRouteStartupSnapshot | null | undefined) => {
      if (!active || !snapshot) return;
      setStartupSnapshot(previous => previous && previous.updatedAt >= snapshot.updatedAt ? previous : snapshot);
    };
    const unsubscribe = api.onOmniRouteStartupStatus(apply);
    void api.getOmniRouteStartupStatus?.().then(apply).catch(() => {});
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    const scheduleFlush = () => {
      if (!activityVisibility.current.isActive || activityVisibility.current.activeView !== 'logs' || serverFlushTimer.current) return;
      serverFlushTimer.current = setTimeout(() => {
        serverFlushTimer.current = null;
        if (isMounted && activityVisibility.current.isActive && activityVisibility.current.activeView === 'logs') setServerLogs(retainedServerLogs.current);
      }, 100);
    };
    const cleanupListener = window.electronAPI?.onOmniRouteServerLog((newLog) => {
      if (!isMounted) return;
      retainedServerLogs.current = [...retainedServerLogs.current.filter(entry => entry.id !== newLog.id), newLog].slice(-200);
      scheduleFlush();
    });

    window.electronAPI?.getOmniRouteServerLogs().then((logs) => {
      if (!isMounted || !Array.isArray(logs)) return;
      const merged = new Map([...logs, ...retainedServerLogs.current].map(entry => [entry.id, entry]));
      retainedServerLogs.current = [...merged.values()].slice(-200);
      scheduleFlush();
    }).catch(() => {});

    return () => {
      isMounted = false;
      if (serverFlushTimer.current) clearTimeout(serverFlushTimer.current);
      serverFlushTimer.current = null;
      cleanupListener?.();
    };
  }, []);

  useEffect(() => {
    if (isActive && activeView === 'logs') logEndRef.current?.scrollIntoView({ block: 'end' });
  }, [isActive, activeView, serverLogs]);

  // Đóng dropdown khi click ra ngoài hoặc nhấn phím Esc
  useEffect(() => {
    if (!showLogList) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(target) &&
        toggleBtnRef.current &&
        !toggleBtnRef.current.contains(target)
      ) {
        setShowLogList(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowLogList(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showLogList]);

  // Lắng nghe và tải danh sách call logs gần nhất
  useEffect(() => {
    let isMounted = true;
    const scheduleFlush = () => {
      if (!activityVisibility.current.isActive || activityVisibility.current.activeView !== 'browser' || callFlushTimer.current) return;
      callFlushTimer.current = setTimeout(() => {
        callFlushTimer.current = null;
        if (isMounted && activityVisibility.current.isActive && activityVisibility.current.activeView === 'browser') setCallLogs(retainedCallLogs.current);
      }, 100);
    };
    if (window.electronAPI?.getOmniRouteRecentCalls) {
      window.electronAPI.getOmniRouteRecentCalls().then((logs) => {
        if (isMounted && Array.isArray(logs)) {
          const merged = new Map<OmniRouteCallLog['id'], OmniRouteCallLog>();
          for (const entry of [...retainedCallLogs.current, ...logs.filter(isOmniRouteActivityCall)]) {
            if (!merged.has(entry.id)) merged.set(entry.id, entry);
          }
          retainedCallLogs.current = [...merged.values()].slice(0, 50);
          scheduleFlush();
        }
      }).catch(() => {});
    }

    let cleanupListener: (() => void) | undefined;
    if (window.electronAPI?.onOmniRouteCallLog) {
      cleanupListener = window.electronAPI.onOmniRouteCallLog((newLog: OmniRouteCallLog) => {
        if (!isMounted || !isOmniRouteActivityCall(newLog)) return;
        retainedCallLogs.current = [newLog, ...retainedCallLogs.current.filter(item => item.id !== newLog.id)].slice(0, 50);
        scheduleFlush();
      });
    }

    return () => {
      isMounted = false;
      if (callFlushTimer.current) clearTimeout(callFlushTimer.current);
      callFlushTimer.current = null;
      if (cleanupListener) cleanupListener();
    };
  }, []);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;

    const applyZoom = () => {
      if (wv && typeof wv.setZoomFactor === 'function') {
        try {
          wv.setZoomFactor(0.85);
        } catch {
          // ignore
        }
      }
    };

    const handleStart = () => {
      setLoading(true);
      setFailed(false);
    };

    const handleStop = () => {
      if (!startupPendingRef.current) setLoading(false);
    };

    const handleFail = (e: { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }) => {
      // Bỏ qua mã lỗi -3 (ERR_ABORTED - navigation bị huỷ / chuyển tiếp) và lỗi của
      // subframe: chỉ lỗi khung chính mới có nghĩa là không tải được OmniRoute.
      if (e.errorCode !== -3 && e.isMainFrame !== false) {
        setFailed(true);
        setStartupError(`Không tải được trang OmniRoute: ${e.errorDescription || e.errorCode}`);
        setLoading(false);
      }
    };

    const handleDomReady = () => {
      applyZoom();
    };

    // Áp dụng zoom ngay nếu webview đã sẵn sàng
    applyZoom();

    wv.addEventListener('did-start-loading', handleStart);
    wv.addEventListener('did-stop-loading', handleStop);
    wv.addEventListener('did-fail-load', handleFail);
    wv.addEventListener('dom-ready', handleDomReady);

    return () => {
      wv.removeEventListener('did-start-loading', handleStart);
      wv.removeEventListener('did-stop-loading', handleStop);
      wv.removeEventListener('did-fail-load', handleFail);
      wv.removeEventListener('dom-ready', handleDomReady);
    };
  }, []);

  const handleReload = async (reloadPage = true) => {
    if (startupPendingRef.current) return;
    startupPendingRef.current = true;
    setStarting(true);
    setLoading(true);
    setFailed(false);
    setStartupError('');
    try {
      const result = await window.electronAPI.startOmniRoute();
      if (!result.success) throw new Error(result.error);
      const webview = webviewRef.current;
      if (!webview) throw new Error('Không tìm thấy cửa sổ OmniRoute.');
      const requestedLogin = loginNavigation.current.request;
      if (requestedLogin && requestedLogin.id !== loginNavigation.current.applied) {
        const providerPath = requestedLogin.provider === 'codex' ? 'codex' : 'antigravity';
        webview.src = `${OMNIROUTE_URL}dashboard/providers/${providerPath}`;
        loginNavigation.current.applied = requestedLogin.id;
        setActiveView('browser');
      }
      else if (webview.src === 'about:blank' || !webview.src) webview.src = OMNIROUTE_URL;
      else if (reloadPage) webview.reload();
      else setLoading(false);
    } catch (error: unknown) {
      setStartupError(error instanceof Error ? error.message : 'Không thể khởi động OmniRoute.');
      setFailed(true);
      setLoading(false);
    } finally {
      startupPendingRef.current = false;
      setStarting(false);
    }
  };

  useEffect(() => {
    if (isActive) void handleReload(false);
  }, [isActive, loginRequest?.id]);

  const handleOpenExternal = () => {
    window.open(OMNIROUTE_URL, '_blank');
  };

  const startupStatusText = startupSnapshot?.message || 'Đang kiểm tra kết nối OmniRoute…';

  return (
    <div className="flex flex-col h-full w-full bg-canvas-bg overflow-hidden select-none">
      {/* Chromeless Header Toolbar (Không có URL / Address bar input) */}
      <div className="h-11 px-4 bg-canvas-panel border-b border-canvas-border flex items-center justify-between shrink-0 relative z-30">
        <div className="relative z-30 flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <Globe className="w-4 h-4" />
          </div>
          <span className="text-xs font-semibold text-slate-200 tracking-wide">OmniRoute Local</span>

          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-mono">
            :20130
          </span>
          <div className="flex items-center ml-2 p-0.5 rounded-md bg-canvas-subtle border border-canvas-border" role="tablist" aria-label="Nội dung OmniRoute">
            <button type="button" role="tab" aria-selected={activeView === 'browser'} onClick={() => setActiveView('browser')} className={`flex items-center gap-1.5 px-2 py-1 rounded text-[10px] transition-colors ${activeView === 'browser' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
              <Globe className="w-3 h-3" /> OmniRoute
            </button>
            <button type="button" role="tab" aria-selected={activeView === 'logs'} onClick={() => setActiveView('logs')} className={`flex items-center gap-1.5 px-2 py-1 rounded text-[10px] transition-colors ${activeView === 'logs' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
              <Terminal className="w-3 h-3" /> Log CMD
            </button>
          </div>
        </div>

        {/* Realtime Call Log Banner & Dropdown */}
        {activeView === 'browser' && callLogs.length > 0 ? (
          <div className="relative">
            <div
              ref={toggleBtnRef}
              role="button"
              tabIndex={0}
              onClick={() => setShowLogList(!showLogList)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setShowLogList(!showLogList);
                }
              }}
              className="relative z-30 flex items-center gap-2 px-2.5 py-1 bg-canvas-subtle/80 hover:bg-canvas-subtle border border-canvas-border hover:border-slate-600 rounded text-xs text-slate-300 max-w-[500px] cursor-pointer transition-colors shadow-sm select-none focus:outline-none"
              title="Nhấn để xem danh sách hoạt động OmniRoute gần đây"
            >
              <Activity className="w-3.5 h-3.5 text-emerald-400 animate-pulse shrink-0" />
              <span className="font-semibold text-emerald-300 truncate">{callLogs[0].model || 'Không rõ'}</span>
              <span className="text-slate-400 text-[11px] truncate">({formatOmniRoutePackage(callLogs[0].combo || callLogs[0].package)})</span>
              <span className="text-[10px] text-slate-400 shrink-0">
                {formatRelativeTime(callLogs[0].timestamp)}
              </span>
              <span
                className="text-slate-400 hover:text-slate-200 ml-1 p-0.5 rounded transition-colors inline-flex items-center"
              >
                {showLogList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </span>
            </div>

            {showLogList && (
              <div
                aria-hidden="true"
                className="fixed inset-x-0 top-11 bottom-0 z-20"
                onMouseDown={() => setShowLogList(false)}
              />
            )}

            {/* Dropdown danh sách cuộc gọi gần nhất: giữ trong viewport và cuộn nội dung bên trong */}
            {showLogList && (
              <div
                ref={dropdownRef}
                className="absolute top-full right-0 z-50 flex max-h-[calc(100vh-4rem)] w-[580px] max-w-[calc(100vw-2rem)] flex-col mt-2 bg-canvas-card border border-canvas-border rounded-xl shadow-2xl overflow-hidden text-xs"
              >
                <div className="px-3.5 py-2 bg-canvas-subtle border-b border-canvas-border flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-semibold text-slate-200 text-xs">Hoạt động OmniRoute gần đây</span>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {callLogs.length} yêu cầu
                  </span>
                </div>
                <div className="max-h-[440px] overflow-y-auto divide-y divide-canvas-borderSubtle">
                  {callLogs.map((log) => (
                    <div key={log.id} className="p-3 hover:bg-canvas-subtle/50 transition-colors flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-emerald-300 text-xs truncate">{log.model || 'Không rõ'}</span>
                          <span className="text-[11px] text-slate-400 truncate">({formatOmniRoutePackage(log.combo || log.package)})</span>
                          {log.account && (
                            <span className="text-[10px] text-slate-500 font-mono truncate max-w-[200px]" title={log.account}>
                              {log.account}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>{formatRelativeTime(log.timestamp)}</span>
                          {log.duration_ms ? (
                            <>
                              <span className="text-slate-600">·</span>
                              <span className="font-mono">{log.duration_ms}ms</span>
                            </>
                          ) : null}
                          {typeof log.tokens === 'number' ? (
                            <>
                              <span className="text-slate-600">·</span>
                              <span className="font-mono">{log.tokens.toLocaleString()} tokens</span>
                            </>
                          ) : null}
                          <OmniRouteRequestSpeed log={log} />
                        </div>
                      </div>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono shrink-0 ${
                        log.status && Number(log.status) >= 400 ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                      }`}>
                        {log.status || 200}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : activeView === 'browser' ? (
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400">
            <Activity className="w-3.5 h-3.5 text-slate-400" />
            <span>Giám sát hoạt động OmniRoute realtime</span>
          </div>
        ) : null}

        <div className="flex items-center gap-1.5">
          {activeView === 'browser' ? <>
            <button type="button" onClick={() => void handleReload()} disabled={starting} className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-canvas-subtle/50 rounded transition-colors" title="Khởi động lại / kết nối OmniRoute">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-400' : ''}`} />
            </button>
            <button type="button" onClick={handleOpenExternal} className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-canvas-subtle/50 rounded transition-colors" title="Mở trong trình duyệt ngoài">
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </> : <>
            <span className="flex items-center gap-1.5 text-[10px] text-emerald-400"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> ĐANG THEO DÕI</span>
            <button type="button" onClick={() => window.electronAPI?.getOmniRouteServerLogs().then(logs => {
              const merged = new Map([...logs, ...retainedServerLogs.current].map(entry => [entry.id, entry]));
              retainedServerLogs.current = [...merged.values()].slice(-200);
              if (activityVisibility.current.isActive && activityVisibility.current.activeView === 'logs') setServerLogs(retainedServerLogs.current);
            })} className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-canvas-subtle/50 rounded transition-colors" title="Tải lại log">
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </>}
        </div>
      </div>

      <div role="status" className="px-4 py-1 text-[10px] text-slate-400 border-b border-canvas-border truncate" title={startupStatusText}>{startupStatusText}</div>
      {loginRequest && <div className="border-b border-canvas-border bg-cyan-950/30 px-4 py-2 text-xs text-cyan-200">
        Kết nối tài khoản {loginRequest.email} bằng OAuth của OmniRoute. Chọn kết nối mới trên trang nhà cung cấp; sau khi hoàn tất, bấm đồng bộ tài khoản trong Anca để đối chiếu lại.
      </div>}
      {/* Embedded Webview Container */}
      <div className={`relative flex-1 w-full h-full min-h-0 bg-canvas-bg ${activeView === 'browser' ? '' : 'hidden'}`}>
        {/* A transparent hit target catches clicks that stay inside the embedded webview process. */}
            {showLogList && (
              <div
                aria-hidden="true"
                className="absolute inset-0 z-20"
                onMouseDown={() => setShowLogList(false)}
              />
            )}

            <webview
          ref={webviewRef}
          src="about:blank"
          partition="persist:omniroute"
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
          }}
        />

        {/* Loading Spinner Overlay */}
        {loading && !failed && (
          <div className="absolute inset-0 bg-canvas-bg/60 backdrop-blur-[1px] flex flex-col items-center justify-center pointer-events-none z-10">
            <RefreshCw className="w-6 h-6 text-emerald-400 animate-spin mb-2" />
            <span className="text-xs text-slate-400 font-medium">{startupStatusText}</span>
          </div>
        )}

        {/* Failed / Server Offline Overlay */}
        {failed && (
          <div className="absolute inset-0 bg-canvas-bg/95 flex flex-col items-center justify-center p-6 text-center z-20">
            <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-3">
              <AlertTriangle className="w-6 h-6 text-amber-400" />
            </div>
            <h3 className="text-sm font-semibold text-slate-100 mb-1">
              Không thể kết nối đến OmniRoute
            </h3>
            <p className="text-xs text-slate-400 max-w-xl mb-4 leading-relaxed whitespace-pre-wrap break-words">
              {startupError || 'Không thể kết nối đến OmniRoute tại localhost:20130.'}
            </p>
            <button
              type="button"
              onClick={() => void handleReload()} disabled={starting}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium flex items-center gap-1.5 transition-colors shadow-sm"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Khởi động lại
            </button>
          </div>
        )}
      </div>

      {activeView === 'logs' && (
        <section className="flex-1 min-h-0 flex flex-col bg-[#090c12]" aria-label="Log CMD OmniRoute">
          <div className="shrink-0 h-9 px-4 flex items-center justify-between border-b border-canvas-border text-[10px] text-slate-500">
            <span>Log runtime OmniRoute · hiển thị tối đa 200 dòng gần nhất</span>
            <span>{serverLogs.length} dòng</span>
          </div>
          <div className="flex-1 min-h-0 overflow-auto p-3 font-mono text-[11px] leading-5">
            {serverLogs.length === 0 ? (
              <div className="h-full grid place-items-center text-slate-500">Chưa có log từ OmniRoute.</div>
            ) : serverLogs.map((entry) => {
              const level = entry.level.toLowerCase();
              const levelClass = level === 'error' || level === 'fatal'
                ? 'text-rose-400'
                : level === 'warn' || level === 'warning'
                  ? 'text-amber-300'
                  : level === 'debug'
                    ? 'text-slate-500'
                    : 'text-emerald-300';
              return (
                <div key={entry.id} className="grid grid-cols-[76px_58px_130px_minmax(0,1fr)] gap-2 border-b border-white/[0.035] py-0.5 hover:bg-white/[0.025]">
                  <time className="text-slate-500">{new Date(entry.timestamp).toLocaleTimeString('vi-VN')}</time>
                  <span className={`uppercase ${levelClass}`}>{entry.level}</span>
                  <span className="text-cyan-300/80 truncate" title={entry.component}>{entry.component}</span>
                  <span className="text-slate-300 whitespace-pre-wrap break-all">{entry.message}</span>
                </div>
              );
            })}
            <div ref={logEndRef} />
          </div>
        </section>
      )}
    </div>
  );
});
