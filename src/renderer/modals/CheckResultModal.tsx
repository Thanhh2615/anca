import React, { useState, useEffect } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { AntigravityAccount, CheckResultSaveInput, AntigravityCheckStatus } from '../../shared/types';
import { X, ShieldCheck, ShieldX } from 'lucide-react';

interface CheckResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: AntigravityAccount | null;
  onSubmit: (id: number, data: CheckResultSaveInput) => Promise<void>;
}

export const CheckResultModal: React.FC<CheckResultModalProps> = ({
  isOpen,
  onClose,
  account,
  onSubmit,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [checkStatus, setCheckStatus] = useState<AntigravityCheckStatus>('ALIVE');
  const [verificationStatus, setVerificationStatus] = useState('VERIFIED');
  const [quotaPlan, setQuotaPlan] = useState('FREE');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);

  const isBackdropMouseDownRef = React.useRef(false);

  useEffect(() => {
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

  useEffect(() => {
    if (account) {
      setCheckStatus(account.check_status === 'DIE' ? 'DIE' : 'ALIVE');
      setVerificationStatus(account.verification_status || 'VERIFIED');
      setQuotaPlan(account.quota_plan || 'FREE');
      setNotes(account.notes || '');
    }
  }, [account]);

  if (!shouldRender || !account) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      await onSubmit(account.id, {
        checkStatus,
        verificationStatus,
        quotaPlan,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err) {
      console.error('Lỗi lưu kết quả kiểm tra:', err);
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
        className={`bg-canvas-panel border border-canvas-border rounded-xl w-full max-w-md max-h-[calc(100vh-2rem)] my-auto shadow-modal overflow-hidden flex flex-col app-region-no-drag ${
          isClosing ? 'animate-modal-dialog-out' : 'animate-modal-dialog-in'
        }`}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-canvas-border flex items-center justify-between bg-canvas-subtle shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="w-7 h-7 rounded-md bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Cập Nhật Kết Quả Kiểm Tra</h2>
              <p className="text-[11px] text-slate-400 truncate max-w-[240px]">
                {account.google_email}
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
          {/* Trạng thái Sống / Chết */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Trạng thái tài khoản sau khi kiểm tra:
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setCheckStatus('ALIVE')}
                className={`flex items-center justify-center space-x-2 p-2.5 rounded-lg border text-xs font-medium transition-all ${
                  checkStatus === 'ALIVE'
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                    : 'bg-canvas-card border-canvas-border text-slate-400 hover:text-slate-200 hover:border-slate-600'
                }`}
              >
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>ALIVE (Hoạt động)</span>
              </button>

              <button
                type="button"
                onClick={() => setCheckStatus('DIE')}
                className={`flex items-center justify-center space-x-2 p-2.5 rounded-lg border text-xs font-medium transition-all ${
                  checkStatus === 'DIE'
                    ? 'bg-rose-500/15 border-rose-500/50 text-rose-300'
                    : 'bg-canvas-card border-canvas-border text-slate-400 hover:text-slate-200 hover:border-slate-600'
                }`}
              >
                <ShieldX className="w-4 h-4 text-rose-400" />
                <span>DIE (Bị khoá / lỗi)</span>
              </button>
            </div>
          </div>

          {/* Trạng thái xác minh */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Trạng thái xác minh
            </label>
            <select
              value={verificationStatus}
              onChange={(e) => setVerificationStatus(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            >
              <option value="VERIFIED">Đã xác minh (VERIFIED)</option>
              <option value="PHONE_PENDING">Chờ xác minh SĐT (PHONE_PENDING)</option>
              <option value="UNVERIFIED">Chưa xác minh (UNVERIFIED)</option>
            </select>
          </div>

          {/* Gói Quota */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Gói Quota
            </label>
            <select
              value={quotaPlan}
              onChange={(e) => setQuotaPlan(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            >
              <option value="FREE">FREE</option>
              <option value="PRO">PRO</option>
              <option value="ENTERPRISE">ENTERPRISE</option>
            </select>
          </div>

          {/* Ghi chú */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Ghi chú thêm
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="VD: Đã kích hoạt quota ngày 20/02"
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </div>

          </div>

          {/* Footer Controls */}
          <div className="shrink-0 px-5 py-3 border-t border-canvas-border flex items-center justify-end space-x-2 bg-canvas-subtle/50">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-3.5 py-1.5 rounded-md border border-canvas-border text-slate-300 hover:bg-canvas-card text-xs font-medium transition-colors"
            >
              Bỏ qua
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-1.5 rounded-md bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-medium transition-colors flex items-center space-x-1.5 shadow-subtle"
            >
              <span>{loading ? 'Đang lưu...' : 'Lưu Kết Quả'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
