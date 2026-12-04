import { useEffect, useState } from 'react';
import { BrowserPairing, BrowserSessionState, QuotaAccount } from '../../shared/types';

interface BrowserSessionModalProps {
  account: QuotaAccount;
  initialState: BrowserSessionState;
  onClose: () => void;
}

export function BrowserSessionModal({ account, initialState, onClose }: BrowserSessionModalProps) {
  const providerLabel =
    account.provider === 'opencode'
      ? 'OpenCode'
      : account.provider === 'claude'
      ? 'Claude (Claude2Api)'
      : 'Command Code';
  const [state, setState] = useState(initialState);
  const [email, setEmail] = useState(initialState.email || (account.name.includes('@') ? account.name : ''));
  const [rawSessionKey, setRawSessionKey] = useState('');
  const [pairing, setPairing] = useState<BrowserPairing | null>(null);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let disposed = false;
    const refreshBrowserState = async () => {
      try {
        const updated = await window.electronAPI.getQuotaBrowserState(account.id);
        if (disposed) return;
        setState(updated);
        if (updated.connected && updated.syncedAt && pairing && updated.syncedAt >= pairing.expiresAt - 300000) {
          setPairing(null);
        }
      } catch {
        if (!disposed) {
          setMessage('Không tải được trạng thái kết nối. Hãy mở lại cửa sổ này.');
        }
      }
    };
    const unsubscribe = window.electronAPI.onQuotaBrowserUpdated(() => {
      void refreshBrowserState();
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [account.id, pairing]);

  const createPairing = async () => {
    if (pending) return;
    setPending(true);
    setMessage('');
    try { setPairing(await window.electronAPI.pairQuotaBrowser(account.id, email.trim())); }
    catch (error: unknown) { setMessage(error instanceof Error ? error.message : 'Không tạo được mã kết nối.'); }
    finally { setPending(false); }
  };

  const importClaudeKey = async () => {
    if (pending || !rawSessionKey.trim()) return;
    setPending(true);
    setMessage('Đang đẩy sessionKey vào Claude2Api...');
    try {
      const result = await window.electronAPI.importClaudeSessionKey(rawSessionKey.trim(), {
        emailHint: email.trim() || undefined,
        accountId: account.id,
      });
      if (!result.success) {
        setMessage(result.error || 'Không nạp được sessionKey vào Claude2Api.');
      } else {
        setRawSessionKey('');
        setMessage(`Đã nạp sessionKey vào Claude2Api thành công (${result.email || account.name}${result.subscriptionPlan ? ` · ${result.subscriptionPlan}` : ''}).`);
      }
    } catch (error: unknown) {
      setMessage(error instanceof Error ? error.message : 'Không nạp được sessionKey vào Claude2Api.');
    } finally {
      setPending(false);
    }
  };

  const disconnect = async () => {
    if (pending) return;
    setPending(true);
    try {
      await window.electronAPI.disconnectQuotaBrowser(account.id);
      setState(await window.electronAPI.getQuotaBrowserState(account.id));
      setPairing(null);
      setMessage('Đã ngắt kết nối. Cookie đã lưu vẫn được giữ để check thủ công.');
    } catch { setMessage('Không ngắt được kết nối. Hãy thử lại.'); }
    finally { setPending(false); }
  };

  return <div role="dialog" aria-modal="true" aria-labelledby="browser-session-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 app-region-no-drag">
    <div className="w-full max-w-lg rounded-xl border border-canvas-border bg-canvas-panel p-5 shadow-modal space-y-4 max-h-[90vh] overflow-y-auto">
      <div className="flex justify-between gap-3"><h3 id="browser-session-title" className="text-sm font-semibold text-white">Kết nối trình duyệt — {account.name}</h3><button onClick={onClose} aria-label="Đóng" className="text-slate-400 hover:text-white">✕</button></div>
      <p className="text-xs text-slate-300">{state.connected ? `Đã kết nối: ${state.email}` : 'Chưa kết nối với Chrome / Edge.'} {state.needsLogin && `Cần hoàn tất đăng nhập trên tab ${providerLabel}.`}</p>
      {state.syncedAt && <p className="text-xs text-slate-400">Đồng bộ gần nhất: {new Date(state.syncedAt).toLocaleString('vi-VN')}</p>}

      {account.provider === 'claude' && (
        <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void importClaudeKey();
            }}
            className="space-y-1.5"
          >
            <label htmlFor="claude-fast-session-key" className="block text-xs font-semibold text-amber-300">
              Cách 1: Dán nhanh sessionKey (sk-ant-sid...)
            </label>
            <div className="flex gap-2">
              <input
                id="claude-fast-session-key"
                type="password"
                placeholder="sk-ant-sid01-... hoặc dòng sessionKey từ DevTools"
                value={rawSessionKey}
                onChange={(event) => setRawSessionKey(event.target.value)}
                className="flex-1 rounded-md bg-canvas-card border border-canvas-border px-3 py-1.5 text-xs text-white font-mono"
              />
              <button
                type="submit"
                disabled={pending || !rawSessionKey.trim()}
                className="shrink-0 rounded-md bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                Đẩy vào Claude2Api
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="space-y-2">
        {account.provider === 'claude' && (
          <p className="text-xs font-semibold text-indigo-300">Cách 2: Đồng bộ tự động qua Extension Chrome / Edge</p>
        )}
        <ol className="list-decimal pl-5 text-xs text-slate-400 space-y-2">
          <li>Mở Chrome / Edge → Extensions → bật Developer mode → Load unpacked → chọn thư mục extension của Anca.</li>
          <li>Đăng nhập {providerLabel} bằng đúng tài khoản Google trong profile đó.</li>
          <li>Nhập email bên dưới, tạo mã rồi dán mã vào popup extension; chọn dịch vụ {providerLabel}{account.provider === 'opencode' ? ' và tải/chọn workspace có gói Go' : ''} để kết nối.</li>
        </ol>
      </div>
      <button onClick={() => { void window.electronAPI.openQuotaExtensionFolder().catch(() => setMessage('Không mở được thư mục extension.')); }} className="text-xs text-indigo-300 underline">Mở thư mục extension</button>
      <form onSubmit={(event) => { event.preventDefault(); void createPairing(); }} className="space-y-2">
        <label htmlFor="browser-session-email" className="block text-xs text-slate-300">Email tài khoản {providerLabel}</label>
        <input id="browser-session-email" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded-md bg-canvas-card border border-canvas-border px-3 py-2 text-xs text-white" />
        <button disabled={pending} type="submit" className="rounded-md px-3 py-2 bg-indigo-600 text-xs text-white disabled:opacity-50">{pending ? 'Đang xử lý…' : 'Tạo mã kết nối'}</button>
      </form>
      {pairing && <div className="space-y-2 rounded-lg bg-canvas-card p-3">
        <p className="text-xs text-slate-300">Mã dùng một lần, hết hạn lúc {new Date(pairing.expiresAt).toLocaleTimeString('vi-VN')}.</p>
        <input aria-label="Mã kết nối" readOnly value={pairing.code} onFocus={(event) => event.target.select()} className="w-full bg-transparent text-xs font-mono text-indigo-300" />
        <button onClick={() => { void navigator.clipboard.writeText(pairing.code).then(() => setMessage('Đã copy mã. Dán vào popup extension trên đúng profile trình duyệt.')).catch(() => setMessage('Hãy chọn mã và copy thủ công.')); }} className="text-xs text-indigo-300 underline">Copy mã kết nối</button>
      </div>}
      <p role="status" className="text-xs text-amber-300 break-words">{message}</p>
      <p className="text-[11px] text-slate-500">Mỗi profile kết nối một tài khoản cho mỗi dịch vụ. Phiên được thử làm mới mỗi phút; nếu cần đăng nhập, extension mở tab một lần và chờ bạn xác nhận Google.</p>
      <div className="flex justify-end gap-2">{state.connected && <button disabled={pending} onClick={() => { void disconnect(); }} className="text-xs text-red-300 px-3 py-2">Ngắt kết nối</button>}<button onClick={onClose} className="text-xs text-slate-300 px-3 py-2 border border-canvas-border rounded-md">Đóng</button></div>
    </div>
  </div>;
}
