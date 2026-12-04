import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Search, Loader2 } from 'lucide-react';
import type { TrayAccountLookupResult } from '../../shared/tray-panel';

const resultFieldClassName = 'flex min-h-10 items-center gap-2 px-2.5 py-1';
const copyButtonClassName = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-[#252936] hover:text-slate-100 disabled:opacity-30';

export function QuickAccountLookup({ compact = false }: { compact?: boolean } = {}) {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState<TrayAccountLookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState<'password' | 'totp' | 'error' | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const requestRevision = useRef(0);
  const login = result?.success ? result : null;
  const secondsLeft = login?.totp ? Math.max(0, Math.ceil((login.totp.expiresAt - nowMs) / 1000)) : 0;

  useEffect(() => {
    const clearLookup = () => {
      requestRevision.current++;
      setResult(null);
      setLoading(false);
      setCopied(null);
    };
    const stopListening = window.trayPanelAPI.onHidden(clearLookup);
    return () => { requestRevision.current++; stopListening(); };
  }, []);

  useEffect(() => {
    if (!result?.success || !result.totp) return;
    const currentResult = result;
    const totp = result.totp;
    let refreshing = false;
    let active = true;
    const timer = setInterval(async () => {
      const now = Date.now();
      setNowMs(now);
      if (now < totp.expiresAt || refreshing) return;
      refreshing = true;
      const revision = ++requestRevision.current;
      setCopied(null);
      try {
        const account = await window.trayPanelAPI.lookupAccount(currentResult.email);
        if (!active || revision !== requestRevision.current) return;
        setNowMs(Date.now());
        setResult(account.success ? account : { ...currentResult, totp: null, totpError: account.error });
      } catch {
        if (active && revision === requestRevision.current) {
          setResult({ ...currentResult, totp: null, totpError: 'Không tải được mã 2FA mới. Bấm Tìm để thử lại.' });
        }
      } finally {
        refreshing = false;
      }
    }, 250);
    return () => { active = false; clearInterval(timer); };
  }, [result]);

  const searchAccount = async () => {
    if (loading) return;
    const revision = ++requestRevision.current;
    setLoading(true);
    setResult(null);
    setCopied(null);
    try {
      const account = await window.trayPanelAPI.lookupAccount(email.trim());
      if (revision !== requestRevision.current) return;
      setNowMs(Date.now());
      setResult(account);
    } catch {
      if (revision === requestRevision.current) setResult({ success: false, error: 'Không tra cứu được tài khoản. Vui lòng thử lại.' });
    } finally {
      if (revision === requestRevision.current) setLoading(false);
    }
  };

  const copyValue = async (field: 'password' | 'totp') => {
    if (!login || (field === 'totp' && (!login.totp || login.totp.expiresAt <= Date.now()))) return;
    const value = field === 'password' ? login.password : login.totp?.token;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(field);
    } catch { setCopied('error'); }
  };

  return (
    <section className={`shrink-0 border-b border-[#252936] bg-[#12141a]/70 ${compact ? 'px-3 py-2' : 'px-4 py-2.5'}`} aria-label="Tra cứu tài khoản ChatGPT Codex">
      <label htmlFor="quick-account-email" className={`${compact ? 'mb-1.5' : 'mb-2'} flex items-center gap-1.5 text-[10px] font-semibold text-slate-300`}>
        <Search className="h-3 w-3 text-indigo-400" />
        Tra cứu tài khoản ChatGPT Codex
      </label>
      <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); void searchAccount(); }}>
        <input
          id="quick-account-email"
          type="email"
          required
          maxLength={254}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={email}
          disabled={loading}
          onChange={event => { requestRevision.current++; setEmail(event.target.value); setResult(null); setCopied(null); }}
          placeholder="Gmail của tài khoản đã lưu"
          className="min-w-0 flex-1 rounded-lg border border-[#252936] bg-[#0c0d11] px-3 py-1.5 text-[11px] text-slate-100 outline-none placeholder:text-slate-500 focus:border-indigo-500/80 focus:ring-1 focus:ring-indigo-500/30 disabled:opacity-60 transition-all"
        />
        <button
          type="submit"
          disabled={loading || !email.trim()}
          className="flex h-8 min-w-12 items-center justify-center rounded-lg bg-indigo-600 px-3 text-[11px] font-semibold text-white shadow-sm transition-all hover:bg-indigo-500 disabled:opacity-40"
        >
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Tìm'}
        </button>
      </form>
      <div aria-live="polite">
        {login && <div role="group" aria-label="Thông tin đăng nhập" className="mt-2 overflow-hidden rounded-lg border border-[#252936] bg-[#151821] shadow-subtle">
          <div className={resultFieldClassName}>
            <label htmlFor="quick-account-password" className="w-16 shrink-0 text-[10px] font-medium text-slate-400">Mật khẩu</label>
            <input id="quick-account-password" readOnly aria-label="Mật khẩu đã lưu" value={login.password ?? ''} placeholder="Chưa lưu mật khẩu" className="min-w-0 flex-1 rounded-sm bg-transparent font-mono text-[12px] text-slate-200 outline-none placeholder:text-slate-500 focus-visible:ring-1 focus-visible:ring-indigo-400" />
            <button type="button" disabled={!login.password} onClick={() => void copyValue('password')} className={copyButtonClassName} aria-label={copied === 'password' ? 'Đã sao chép mật khẩu' : 'Sao chép mật khẩu'}>{copied === 'password' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}</button>
          </div>
          {login.totp && secondsLeft > 0 && <div className={`${resultFieldClassName} border-t border-[#252936]`}>
            <span className="w-16 shrink-0 text-[10px] font-medium text-slate-400">OTP · 2FA</span>
            <output className="min-w-0 flex-1 font-mono text-[18px] font-semibold leading-6 tracking-[0.14em] text-emerald-300" aria-label="Mã 2FA">{login.totp.token}</output>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] tabular-nums ${secondsLeft <= 5 ? 'border-amber-400/20 bg-amber-400/10 text-amber-400' : 'border-emerald-400/10 bg-emerald-400/5 text-emerald-300/80'}`}>{secondsLeft}s</span>
            <button type="button" onClick={() => void copyValue('totp')} className={copyButtonClassName} aria-label={copied === 'totp' ? 'Đã sao chép mã 2FA' : 'Sao chép mã 2FA'}>{copied === 'totp' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}</button>
          </div>}
        </div>}
        {login?.totp && secondsLeft === 0 && <p className="mt-2 text-[10px] text-slate-400">Đang tải mã 2FA mới…</p>}
        {login?.totpError && <p className="mt-2 text-[10px] text-amber-400">{login.totpError}</p>}
        {copied === 'error' && <p className="mt-2 text-[10px] text-amber-400">Không sao chép được. Vui lòng thử lại.</p>}
        {result && !result.success && <p className="mt-2 text-[10px] text-amber-400">{result.error}</p>}
      </div>
    </section>
  );
}
