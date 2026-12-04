import React, { useState } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { CreateChatGPTInput } from '../../shared/types';
import { ExpiryDurationSelector } from '../components/ExpiryDurationSelector';
import { FormError, FormField } from '../components/forms/FormField';
import { X, Bot, Plus, FileText, CheckCircle2 } from 'lucide-react';

interface AddChatGPTModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (items: CreateChatGPTInput[]) => Promise<void>;
}

export const AddChatGPTModal: React.FC<AddChatGPTModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [rawText, setRawText] = useState('');
  const [trialStartDate, setTrialStartDate] = useState(() => {
    return new Date().toISOString().split('T')[0];
  });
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

  // Phân tích cú pháp xem trước
  const parsedItems = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const parts = line.split('|');
      const email = parts[0]?.trim() || '';
      const password = parts[1]?.trim() || '';
      const twoFa = parts[2]?.trim() || '';
      return {
        original_email: email,
        password,
        two_factor_secret: twoFa,
        trial_start_date: trialStartDate || undefined,
        trial_end_date: trialEndDate || undefined,
        notes: notes.trim() || undefined,
      };
    });

  const validItems = parsedItems.filter((item) => item.original_email.includes('@'));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validItems.length === 0) {
      setError('Vui lòng nhập ít nhất một dòng tài khoản hợp lệ dạng: email|pass|2fa');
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
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Thêm Nick ChatGPT Trial</h2>
              <p className="text-[11px] text-slate-400">Hỗ trợ dán định dạng email|pass|2fa theo từng dòng</p>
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
          <FormError message={error} />

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-200">
                Danh sách tài khoản (email|pass|2fa):
              </label>
              <span className="text-[11px] text-slate-400">
                Đã nhận diện: <span className="text-brand-400 font-semibold">{validItems.length}</span> tài khoản
              </span>
            </div>
            <textarea
              rows={6}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`user1@example.com|Password123|JBSWY3DPEHPK3PXP\nuser2@example.com|Password456|ABCD1234EFGH5678\nuser3@example.com|Password789|`}
              className="w-full bg-canvas-card border border-canvas-border rounded-lg p-3 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20 transition-all"
              required
            />
          </div>

          {/* Preset Quick Select & Custom Dates */}
          <ExpiryDurationSelector
            startDate={trialStartDate}
            endDate={trialEndDate}
            onStartDateChange={setTrialStartDate}
            onEndDateChange={setTrialEndDate}
            allowStartDateEdit={true}
          />

          <FormField
            label={(
              <>
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                <span>Ghi chú chung</span>
              </>
            )}
            labelClassName="block text-xs font-medium text-slate-300 mb-1 flex items-center space-x-1"
          >
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="VD: Mua shop A ngày 15/03, bảo hành 7 ngày..."
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </FormField>

          {/* Preview Parsed */}
          {validItems.length > 0 && (
            <div className="border border-canvas-border rounded-lg p-3 bg-canvas-subtle/50">
              <div className="text-[11px] font-semibold text-slate-300 mb-2 flex items-center space-x-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Xem trước kết quả ({validItems.length} dòng):</span>
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                {validItems.slice(0, 5).map((item, idx) => (
                  <div key={idx} className="text-[11px] text-slate-300 bg-canvas-card p-1.5 rounded flex items-center justify-between border border-canvas-borderSubtle">
                    <span className="truncate max-w-[200px] text-brand-300">{item.original_email}</span>
                    <span className="truncate max-w-[120px] text-slate-400">Pass: {item.password ? '••••••' : '—'}</span>
                    <span className="truncate max-w-[100px] text-slate-400">2FA: {item.two_factor_secret ? 'Có' : '—'}</span>
                    <span className="text-amber-400 text-[10px]">Hạn: {item.trial_end_date || 'Không có hạn'}</span>
                  </div>
                ))}
                {validItems.length > 5 && (
                  <div className="text-[10px] text-slate-500 text-center py-1">
                    ...và {validItems.length - 5} tài khoản khác
                  </div>
                )}
              </div>
            </div>
          )}

          </div>

          {/* Footer Actions */}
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
              <Plus className="w-3.5 h-3.5" />
              <span>{loading ? 'Đang lưu...' : `Lưu ${validItems.length} tài khoản`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
