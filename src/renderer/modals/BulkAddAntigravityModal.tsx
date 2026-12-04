import React, { useState } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { CreateAntigravityInput } from '../../shared/types';
import { ExpiryDurationSelector } from '../components/ExpiryDurationSelector';
import { X, Sparkles, AlertCircle, CheckCircle2 } from 'lucide-react';

interface BulkAddAntigravityModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (items: CreateAntigravityInput[]) => Promise<void>;
}

export const BulkAddAntigravityModal: React.FC<BulkAddAntigravityModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [rawText, setRawText] = useState('');
  const [trialStartDate, setTrialStartDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [trialEndDate, setTrialEndDate] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isBackdropMouseDownRef = React.useRef(false);

  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  const handleBackdropMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    isBackdropMouseDownRef.current = e.target === e.currentTarget;
  };

  const handleBackdropMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isBackdropMouseDownRef.current && e.target === e.currentTarget && !loading) {
      onClose();
    }
    isBackdropMouseDownRef.current = false;
  };

  if (!shouldRender) return null;

  // Cú pháp từng dòng: tk|mk|2fa|sdt (tùy chọn cột 5: YYYY-MM-DD)
  const parsedItems: CreateAntigravityInput[] = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const parts = line.split('|');
      const email = parts[0]?.trim() || '';
      const password = parts[1]?.trim() || '';
      const twoFa = parts[2]?.trim() || '';
      const phone = parts[3]?.trim() || '';
      const customExpiry = parts[4]?.trim() || trialEndDate;
      return {
        google_email: email,
        password: password || undefined,
        two_factor_secret: twoFa || undefined,
        phone_masked: phone || undefined,
        verification_status: 'VERIFIED',
        quota_plan: 'FREE',
        trial_end_date: customExpiry || undefined,
        notes: notes.trim() || undefined,
      };
    });

  const validItems = parsedItems.filter((item) => item.google_email.includes('@'));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validItems.length === 0) {
      setError('Vui lòng nhập ít nhất một dòng tài khoản hợp lệ dạng: tk|mk|2fa|sdt');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await onSubmit(validItems);
      setRawText('');
      setNotes('');
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra khi thêm tài khoản');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onMouseDown={handleBackdropMouseDown}
      onMouseUp={handleBackdropMouseUp}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 app-region-no-drag overflow-y-auto ${
        isClosing ? 'animate-modal-backdrop-out' : 'animate-modal-backdrop-in'
      }`}
    >
      <div
        className={`bg-canvas-panel border border-canvas-border rounded-xl w-full max-w-2xl max-h-[calc(100vh-2rem)] my-auto flex flex-col shadow-modal overflow-hidden app-region-no-drag ${
          isClosing ? 'animate-modal-dialog-out' : 'animate-modal-dialog-in'
        }`}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-canvas-border flex items-center justify-between bg-canvas-subtle shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="w-7 h-7 rounded-md bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Thêm Hàng Loạt Nick Antigravity</h2>
              <p className="text-[11px] text-slate-400">
                Định dạng: <span className="font-mono text-brand-300">tk|mk|2fa|sdt</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 p-1 rounded-md hover:bg-canvas-card transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-300">
                Danh sách nick (Mỗi dòng một nick)
              </label>
              <span className="text-[11px] text-slate-400">
                Hợp lệ: <strong className="text-brand-400">{validItems.length}</strong> / {parsedItems.length} dòng
              </span>
            </div>
            <textarea
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`user1@gmail.com|Password123|JBSWY3DPEHPK3PXP|0981234567\nuser2@gmail.com|Password456|ABCD1234EFGH5678|\nuser3@gmail.com|Password789||0912345678`}
              className="w-full bg-canvas-card border border-canvas-border rounded-lg p-3 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20 transition-all"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              * Các cột mk, 2fa, sdt có thể để trống (vd: email@gmail.com|pass||0981234567). Mốc thời hạn gói không bắt buộc.
            </p>
          </div>

          {/* Expiry Duration Preset Selector */}
          <ExpiryDurationSelector
            startDate={trialStartDate}
            endDate={trialEndDate}
            onStartDateChange={setTrialStartDate}
            onEndDateChange={setTrialEndDate}
            allowStartDateEdit={true}
          />

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Ghi chú chung
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="VD: Batch Google acc reg 20/02/2025"
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </div>

          {/* Preview Table */}
          {validItems.length > 0 && (
            <div className="border border-canvas-border rounded-lg overflow-hidden bg-canvas-subtle">
              <div className="px-3 py-2 bg-canvas-card/60 border-b border-canvas-border text-[11px] font-semibold text-slate-300 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  Xem trước dữ liệu ({validItems.length} dòng đầu)
                </span>
              </div>
              <div className="max-h-36 overflow-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-slate-400 uppercase text-[10px] bg-canvas-card/40 border-b border-canvas-border font-semibold">
                    <tr>
                      <th className="py-1.5 px-3">Email</th>
                      <th className="py-1.5 px-3">Mật khẩu</th>
                      <th className="py-1.5 px-3">2FA</th>
                      <th className="py-1.5 px-3">SĐT</th>
                      <th className="py-1.5 px-3">Hạn dùng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-canvas-borderSubtle text-slate-300">
                    {validItems.slice(0, 8).map((it, idx) => (
                      <tr key={idx} className="hover:bg-canvas-cardHover/40">
                        <td className="py-1 px-3 text-brand-300">{it.google_email}</td>
                        <td className="py-1 px-3 text-slate-400 font-mono">{it.password ? '••••••' : '—'}</td>
                        <td className="py-1 px-3 text-emerald-400 font-mono">{it.two_factor_secret ? 'Có' : '—'}</td>
                        <td className="py-1 px-3 text-slate-300">{it.phone_masked || '—'}</td>
                        <td className="py-1 px-3 text-amber-400 text-[10px]">{it.trial_end_date || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          </div>

          {/* Footer Controls */}
          <div className="shrink-0 px-5 py-3 border-t border-canvas-border flex items-center justify-end space-x-2 bg-canvas-subtle/50">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-3.5 py-1.5 rounded-md border border-canvas-border text-slate-300 hover:bg-canvas-card text-xs font-medium transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={loading || validItems.length === 0}
              className="px-4 py-1.5 rounded-md bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-medium transition-colors flex items-center space-x-1.5 shadow-subtle"
            >
              <span>{loading ? 'Đang lưu...' : `Thêm ${validItems.length} Nick`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
