import React, { useEffect, useState } from 'react';
import { QuotaAccount, QuotaCredits, QuotaProvider, QuotaWindowLimit, CreateQuotaAccountInput, UpdateQuotaAccountInput } from '../../../shared/types';
import { AlertCircle, Clock, Eye, EyeOff, Gauge, Loader2, Plus, Save, X } from 'lucide-react';
import { formatCountdown, formatTime } from './format';

interface MiniProgressProps {
  provider?: QuotaProvider;
  data?: QuotaWindowLimit;
  nowMs?: number;
  lastStatus?: string | null;
  className?: string;
}

export const MiniProgress: React.FC<MiniProgressProps> = ({
  provider,
  data,
  nowMs = Date.now(),
  lastStatus,
  className = 'w-full max-w-[190px]',
}) => {
  if (!data || data.cap <= 0) {
    if (lastStatus === 'ERROR') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-amber-400/80" title="Cần dán Cookie session để đọc hạn mức">
          <AlertCircle className="w-3 h-3 flex-shrink-0" />
          <span>Cần cookie session</span>
        </span>
      );
    }
    return <span className="text-[11px] text-slate-500">—</span>;
  }
  const remaining = Math.max(0, data.cap - data.used);
  const remainingPct = data.cap > 0 ? Math.min(100, Math.max(0, (remaining / data.cap) * 100)) : 0;
  const remainingLabel = data.unit === 'percent' ? `${remaining.toFixed(0)}%` : `$${remaining.toFixed(2)}`;
  const capLabel = data.unit === 'percent' ? `${data.cap}%` : `$${data.cap}`;
  const isOpenCode = provider === 'opencode';
  const usedPct = 100 - remainingPct;
  const isExceeded = data.exceeded === true || data.used >= data.cap;
  const barColor = isExceeded
    ? 'bg-rose-500'
    : remainingPct < 25
    ? 'bg-amber-400'
    : 'bg-emerald-400';
  const countdown = formatCountdown(data.resetAt, nowMs);

  return (
    <div
      className={`${className} space-y-1`}
      title={`${isOpenCode ? `Quota còn lại: ${remainingPct.toFixed(1)}% - Đã dùng: ${usedPct.toFixed(1)}%. Không phải số dư tiền.` : `Còn lại: ${remainingLabel} / Trần tối đa: ${capLabel} (${remainingPct.toFixed(0)}%)`}${
        data.resetAt ? ` - Reset lúc: ${formatTime(data.resetAt)}` : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px] whitespace-nowrap">
        <div className="flex items-center gap-1 font-mono">
          <span className={`font-semibold ${isExceeded ? 'text-rose-400' : 'text-slate-200'}`}>
            {isOpenCode ? `Còn ${remainingPct.toFixed(1)}%` : `Còn ${remainingLabel}`}
          </span>
          <span className="text-slate-500 text-[10px]">/ {isOpenCode ? '100%' : capLabel}</span>
          {!isOpenCode && data.unit !== 'percent' && <span className="text-[10px] text-slate-400 font-normal">({remainingPct.toFixed(0)}%)</span>}
        </div>
        {isOpenCode && <span className="text-[10px] text-slate-400 flex-shrink-0">Đã dùng {usedPct.toFixed(1)}%</span>}
        {!isOpenCode && countdown && (
          <span
            className={`flex items-center gap-0.5 text-[10px] font-mono flex-shrink-0 ${
              isExceeded ? 'text-rose-400 font-semibold' : 'text-slate-400'
            }`}
          >
            <Clock className="w-2.5 h-2.5" />
            <span>{countdown}</span>
          </span>
        )}
      </div>
      <div className="h-1.5 w-full rounded-full bg-canvas-card overflow-hidden border border-canvas-border">
        <div className={`h-full rounded-full ${barColor} transition-all duration-300`} style={{ width: `${remainingPct}%` }} />
      </div>
      {isOpenCode && <div className="flex items-center gap-1 text-[10px] text-slate-400" title={formatTime(data.resetAt)}>
        <Clock className="w-2.5 h-2.5" />
        <span>{countdown ? (data.resetAt && data.resetAt > nowMs ? `Reset sau ${countdown.replace(/^còn /, '')}` : countdown) : 'Chưa có lịch reset'}</span>
      </div>}
    </div>
  );
};

interface MonthlyCreditsBarProps {
  credits?: QuotaCredits;
  className?: string;
}

export const MonthlyCreditsBar: React.FC<MonthlyCreditsBarProps> = ({
  credits,
  className = 'w-full max-w-[160px]',
}) => {
  if (!credits) {
    return <span className="text-[11px] text-slate-500">—</span>;
  }
  const granted = credits.monthlyCreditsGranted ?? 0;
  const remaining = credits.monthlyCredits ?? 0;
  const used = Math.max(0, granted - remaining);
  const remainingPct = granted > 0 ? Math.min(100, Math.max(0, (remaining / granted) * 100)) : 0;
  const barColor = remaining <= 0 ? 'bg-rose-500' : remainingPct < 25 ? 'bg-amber-400' : 'bg-cyan-500';

  return (
    <div
      className={`${className} space-y-1`}
      title={`Còn lại $${remaining.toFixed(2)} / Trần $${granted.toFixed(2)} (${remainingPct.toFixed(0)}%) - Đã dùng $${used.toFixed(2)}`}
    >
      <div className="flex items-center justify-between gap-2 whitespace-nowrap text-[11px] font-mono">
        <div className="flex items-center gap-1">
          <span className={`font-semibold ${remaining <= 0 ? 'text-rose-400' : 'text-slate-200'}`}>
            ${remaining.toFixed(2)}
          </span>
          <span className="text-slate-500 text-[10px]">
            / ${granted}
          </span>
          <span className="text-[10px] text-slate-400 font-normal">
            ({remainingPct.toFixed(0)}%)
          </span>
        </div>
        <span className="text-[10px] text-slate-400 font-mono flex-shrink-0">
          đã dùng ${used.toFixed(2)}
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-canvas-card overflow-hidden border border-canvas-border">
        <div
          className={`h-full rounded-full ${barColor} transition-all duration-300`}
          style={{ width: `${remainingPct}%` }}
        />
      </div>
      {credits.purchasedCredits && credits.purchasedCredits > 0 ? (
        <div className="text-[10px] text-emerald-400 font-mono">
          +${credits.purchasedCredits} mua thêm
        </div>
      ) : null}
    </div>
  );
};

interface AccountModalProps {
  isOpen: boolean;
  editAccount: QuotaAccount | null;
  onClose: () => void;
  onSubmit: (input: CreateQuotaAccountInput | UpdateQuotaAccountInput, id?: number) => Promise<void>;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  editAccount,
  onClose,
  onSubmit,
}) => {
  const [provider, setProvider] = useState<QuotaProvider>('commandcode');
  const [name, setName] = useState('');
  const [cookie, setCookie] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [note, setNote] = useState('');
  const [showCookie, setShowCookie] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (editAccount) {
        setProvider(editAccount.provider);
        setName(editAccount.name);
        setCookie(editAccount.cookie || '');
        setApiKey(editAccount.apiKey || '');
        setEndpoint(editAccount.endpoint || '');
        setNote(editAccount.note || '');
      } else {
        setProvider('commandcode');
        setName('');
        setCookie('');
        setApiKey('');
        setEndpoint('');
        setNote('');
      }
      setShowCookie(false);
      setError(null);
    }
  }, [isOpen, editAccount]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Vui lòng nhập tên nick / định danh');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await onSubmit(
        {
          provider,
          name: name.trim(),
          cookie: cookie.trim() ? cookie.trim() : (editAccount ? null : undefined),
          apiKey: apiKey.trim() ? apiKey.trim() : (editAccount ? null : undefined),
          endpoint: endpoint.trim() ? endpoint.trim() : (editAccount ? null : undefined),
          note: note.trim() ? note.trim() : (editAccount ? null : undefined),
        },
        editAccount?.id
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Có lỗi xảy ra khi lưu thay đổi');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 animate-in fade-in duration-150 app-region-no-drag"
    >
      <div className="bg-canvas-panel border border-canvas-border rounded-xl w-full max-w-lg shadow-modal overflow-hidden app-region-no-drag">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-canvas-border flex items-center justify-between bg-canvas-subtle">
          <div className="flex items-center space-x-2.5">
            <div className="w-7 h-7 rounded-md bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <Gauge className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">
                {editAccount ? 'Sửa Tài Khoản Quota' : 'Thêm Tài Khoản Quota'}
              </h2>
              <p className="text-[11px] text-slate-400">
                Lưu session / key để theo dõi quota 5h, tuần và credit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 transition-colors p-1 rounded-md hover:bg-canvas-card"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          {error && (
            <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg flex items-center space-x-2 text-red-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Dịch vụ AI <span className="text-red-400">*</span>
              </label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as QuotaProvider)}
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="commandcode">Command Code (commandcode.ai)</option>
                <option value="opencode">OpenCode (opencode.ai)</option>
                <option value="codex">ChatGPT Codex (Cockpit)</option>
                <option value="claude">Claude (Claude2API)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Tên / Nick nhận diện <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                placeholder={provider === 'claude' ? 'VD: user@gmail.com' : 'VD: Nick 1 - Pro'}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-slate-400">
                {provider === 'claude' ? 'Claude sessionKey (tự đẩy vào Claude2API)' : 'Cookie Session (tùy chọn)'}
              </label>
              <span className="text-[10px] text-slate-500">
                {provider === 'commandcode'
                  ? '__Secure-commandcode_prod_.session_token'
                  : provider === 'claude'
                  ? 'sessionKey (sk-ant-sid...)'
                  : 'Cookie web'}
              </span>
            </div>
            <div className="relative">
              <input
                type={showCookie ? 'text' : 'password'}
                placeholder={
                  provider === 'commandcode'
                    ? 'Dán giá trị token hoặc cả chuỗi cookie từ DevTools'
                    : provider === 'claude'
                    ? 'Dán sk-ant-sid01-... / sk-ant-sid02-... hoặc dòng cookie từ DevTools'
                    : 'Cookie session (tùy chọn)'
                }
                value={cookie}
                onChange={(e) => setCookie(e.target.value)}
                className="w-full bg-canvas-card border border-canvas-border rounded-md pl-3 pr-8 py-1.5 text-xs text-slate-200 placeholder-slate-500 font-mono focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowCookie((v) => !v)}
                className="absolute right-2 top-2 text-slate-400 hover:text-slate-200"
              >
                {showCookie ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <p className="text-[10px] text-slate-500 mt-1">
              {provider === 'commandcode'
                ? 'Có thể để trống, lưu tài khoản rồi kết nối extension để tự lấy cookie từ trình duyệt.'
                : provider === 'claude'
                ? 'Dán trực tiếp sessionKey (sk-ant-sid...) để tự động nạp thẳng vào Claude2API, hoặc đăng nhập Claude từ tab Antigravity Google.'
                : 'Để trống rồi kết nối extension với OpenCode Go; extension tự lấy cookie và workspace đã chọn.'}
            </p>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              API Key (tùy chọn)
            </label>
            <input
              type="text"
              placeholder={provider === 'commandcode' ? 'user_...' : provider === 'claude' ? 'Claude2API (mặc định)' : 'oc_sk_...'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 font-mono focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Custom Endpoint URL (tùy chọn)
            </label>
            <input
              type="text"
              placeholder={
                provider === 'commandcode'
                  ? 'https://api.commandcode.ai/internal/billing/credits? (mặc định)'
                  : provider === 'claude'
                  ? 'http://127.0.0.1:8789 (mặc định Claude2API)'
                  : 'https://opencode.ai/console/api/go/status (mặc định)'
              }
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 font-mono focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">Ghi chú</label>
            <input
              type="text"
              placeholder="VD: Mua 10$ credit ngày 16/10"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Footer */}
          <div className="pt-3 border-t border-canvas-border flex items-center justify-end space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 transition-colors shadow-sm disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : editAccount ? (
                <Save className="w-3.5 h-3.5" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>{editAccount ? 'Lưu Thay Đổi' : 'Thêm Tài Khoản'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
