import React, { useState, useEffect } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { AntigravityAccount } from '../../shared/types';
import { X, Edit3, Save, KeyRound } from 'lucide-react';
import { ExpiryDurationSelector } from '../components/ExpiryDurationSelector';
import { FormError, FormField } from '../components/forms/FormField';

interface EditAntigravityModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: AntigravityAccount | null;
  onSubmit: (id: number, data: Partial<AntigravityAccount>) => Promise<void>;
}

export const EditAntigravityModal: React.FC<EditAntigravityModalProps> = ({
  isOpen,
  onClose,
  account,
  onSubmit,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [phoneMasked, setPhoneMasked] = useState('');
  const [password, setPassword] = useState('');
  const [twoFactor, setTwoFactor] = useState('');
  const [verificationStatus, setVerificationStatus] = useState('VERIFIED');
  const [quotaPlan, setQuotaPlan] = useState('PRO');
  const [trialStartDate, setTrialStartDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [trialEndDate, setTrialEndDate] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    if (account && isOpen) {
      setPhoneMasked(account.phone_masked || '');
      setPassword(account.password || '');
      setTwoFactor(account.two_factor_secret || '');
      setVerificationStatus(account.verification_status || 'VERIFIED');
      setQuotaPlan(account.quota_plan || 'PRO');
      setNotes(account.notes || '');
      const createdIso = account.created_at ? account.created_at.split('T')[0] : new Date().toISOString().split('T')[0];
      setTrialStartDate(createdIso);
      setTrialEndDate(account.trial_end_date ? account.trial_end_date.split('T')[0] : '');
      setError(null);
    }
  }, [account, isOpen]);

  if (!shouldRender || !account) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    try {
      setLoading(true);
      setError(null);
      await onSubmit(account.id, {
        phone_masked: phoneMasked.trim() || null,
        password: password === '' ? null : password,
        two_factor_secret: twoFactor === '' ? null : twoFactor,
        verification_status: verificationStatus,
        quota_plan: quotaPlan,
        trial_end_date: trialEndDate || null,
        notes: notes.trim() || null,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra khi cập nhật tài khoản');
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
        className={`bg-canvas-panel border border-canvas-border rounded-xl w-full max-w-lg max-h-[calc(100vh-2rem)] my-auto flex flex-col shadow-modal overflow-hidden app-region-no-drag ${
          isClosing ? 'animate-modal-dialog-out' : 'animate-modal-dialog-in'
        }`}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-canvas-border flex items-center justify-between bg-canvas-subtle shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="w-7 h-7 rounded-md bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400">
              <Edit3 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Chỉnh Sửa Nick #{account.id}</h2>
              <p className="text-[11px] text-slate-400">{account.google_email}</p>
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

          <FormField label="Số điện thoại">
            <input
              type="text"
              value={phoneMasked}
              onChange={(e) => setPhoneMasked(e.target.value)}
              placeholder="Để trống để xóa số điện thoại"
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </FormField>

          <div className="grid grid-cols-2 gap-3">
            <FormField
              label={(
                <>
                  <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                  <span>Mật khẩu</span>
                </>
              )}
              labelClassName="block text-xs font-medium text-slate-300 mb-1 flex items-center space-x-1"
            >
              <input
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Để trống để xóa mật khẩu"
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20 font-mono"
              />
            </FormField>

            <FormField label="Mã 2FA Secret Key">
              <input
                type="text"
                value={twoFactor}
                onChange={(e) => setTwoFactor(e.target.value)}
                placeholder="Để trống để xóa 2FA"
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20 font-mono"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FormField label="Trạng thái xác minh">
              <select
                value={verificationStatus}
                onChange={(e) => setVerificationStatus(e.target.value)}
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              >
                <option value="VERIFIED">Đã xác minh (VERIFIED)</option>
                <option value="PHONE_PENDING">Chờ SĐT (PHONE_PENDING)</option>
                <option value="UNVERIFIED">Chưa xác minh (UNVERIFIED)</option>
                <option value="GOOGLE_CHECKPOINT">Google Checkpoint</option>
              </select>
            </FormField>

            <FormField label="Gói Quota">
              <select
                value={quotaPlan}
                onChange={(e) => setQuotaPlan(e.target.value)}
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              >
                <option value="FREE">FREE</option>
                <option value="PRO">PRO</option>
                <option value="ENTERPRISE">ENTERPRISE</option>
              </select>
            </FormField>
          </div>

          {/* Expiry Selector */}
          <ExpiryDurationSelector
            startDate={trialStartDate}
            endDate={trialEndDate}
            onStartDateChange={setTrialStartDate}
            onEndDateChange={setTrialEndDate}
          />

          <FormField label="Ghi chú">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Để trống để xóa ghi chú"
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </FormField>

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
              disabled={loading}
              className="px-4 py-1.5 rounded-md bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-medium transition-colors flex items-center space-x-1.5 shadow-subtle"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{loading ? 'Đang lưu...' : 'Lưu Thay Đổi'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
