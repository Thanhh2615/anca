import React, { useState, useEffect, useMemo } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { ChatGPTAccount, ChangeEmailInput, AntigravityAccount } from '../../shared/types';
import { X, Mail, CheckCircle2, AlertCircle, ArrowRight, Sparkles, Edit3 } from 'lucide-react';

interface ChangeEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: ChatGPTAccount | null;
  accounts?: ChatGPTAccount[];
  antigravityAccounts?: AntigravityAccount[];
  onSubmit: (input: ChangeEmailInput) => Promise<void>;
}

export const ChangeEmailModal: React.FC<ChangeEmailModalProps> = ({
  isOpen,
  onClose,
  account,
  accounts = [],
  antigravityAccounts = [],
  onSubmit,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [selectedAccountId, setSelectedAccountId] = useState<number | ''>('');
  const [emailSourceMode, setEmailSourceMode] = useState<'available' | 'custom'>('available');
  const [newEmail, setNewEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isBackdropMouseDownRef = React.useRef(false);

  const currentAcc = account || accounts.find((a) => a.id === Number(selectedAccountId));

  // Tập hợp các email ChatGPT đã đổi để tránh chọn trùng
  const usedChatGPTEmailsSet = useMemo(() => {
    const set = new Set<string>();
    accounts.forEach((acc) => {
      if (acc.is_email_changed === 1 && acc.current_email) {
        set.add(acc.current_email.trim().toLowerCase());
      }
    });
    return set;
  }, [accounts]);

  // Danh sách các nick Google Antigravity CHƯA CÓ TÍCH (chưa được đánh dấu dùng đổi mail ChatGPT)
  const availableGoogleAccounts = useMemo(() => {
    return antigravityAccounts.filter((g) => {
      const emailLower = g.google_email.trim().toLowerCase();
      if (g.is_used_for_chatgpt) return false;
      if (usedChatGPTEmailsSet.has(emailLower)) return false;
      if (currentAcc && currentAcc.current_email.trim().toLowerCase() === emailLower) return false;
      return true;
    });
  }, [antigravityAccounts, usedChatGPTEmailsSet, currentAcc]);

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
    if (isOpen) {
      if (account) {
        setSelectedAccountId(account.id);
      } else if (accounts.length > 0) {
        setSelectedAccountId(accounts[0].id);
      }
      setNotes('');
      setError(null);
      if (availableGoogleAccounts.length > 0) {
        setEmailSourceMode('available');
        setNewEmail(availableGoogleAccounts[0].google_email);
      } else {
        setEmailSourceMode('custom');
        setNewEmail('');
      }
    }
  }, [isOpen, account, accounts]);

  if (!shouldRender) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentAcc) {
      setError('Vui lòng chọn tài khoản cần đổi email');
      return;
    }
    if (!newEmail.trim().includes('@')) {
      setError('Vui lòng nhập địa chỉ Email mới hợp lệ');
      return;
    }
    if (newEmail.trim().toLowerCase() === currentAcc.current_email.toLowerCase()) {
      setError('Email mới không được trùng với Email hiện tại');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await onSubmit({
        accountId: currentAcc.id,
        newEmail: newEmail.trim(),
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Có lỗi xảy ra khi đổi email');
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
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Đổi Email Tài Khoản ChatGPT</h2>
              <p className="text-[11px] text-slate-400">Lưu vết Email gốc ban đầu và cập nhật Email mới</p>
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
            <div className="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/30 flex items-center space-x-2 text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Chọn tài khoản nếu chưa được chỉ định sẵn */}
          {!account && accounts.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Chọn tài khoản ChatGPT *
              </label>
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(Number(e.target.value))}
                required
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    #{acc.id} - {acc.current_email} {acc.is_email_changed === 1 ? '(Đã đổi mail)' : '(Chưa đổi)'}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Current info view */}
          {currentAcc && (
            <div className="bg-canvas-card border border-canvas-border rounded-lg p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Email gốc lúc mua:</span>
                <span className="text-slate-300">{currentAcc.original_email}</span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 border-t border-canvas-borderSubtle pt-1.5">
                <span>Email hiện tại đang dùng:</span>
                <span className="text-brand-300 font-semibold">{currentAcc.current_email}</span>
              </div>
            </div>
          )}

          {/* Method selector: Chọn mail có sẵn vs Nhập mail ngoài */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Hình thức chọn Email mới *
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 bg-canvas-subtle border border-canvas-border rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setEmailSourceMode('available');
                  if (availableGoogleAccounts.length > 0) {
                    setNewEmail(availableGoogleAccounts[0].google_email);
                  }
                }}
                className={`flex items-center justify-center space-x-1.5 py-1.5 px-3 rounded-md text-xs font-medium transition-all ${
                  emailSourceMode === 'available'
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Chọn mail có sẵn ({availableGoogleAccounts.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmailSourceMode('custom');
                  setNewEmail('');
                }}
                className={`flex items-center justify-center space-x-1.5 py-1.5 px-3 rounded-md text-xs font-medium transition-all ${
                  emailSourceMode === 'custom'
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Nhập mail ngoài</span>
              </button>
            </div>
          </div>

          {/* New Email Selection or Input */}
          {emailSourceMode === 'available' ? (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-300">
                  Chọn Email Google Antigravity (Chưa đổi cho nick nào) *
                </label>
                <span className="text-[10px] text-emerald-400 font-medium">
                  {availableGoogleAccounts.length} nick chưa có tích
                </span>
              </div>
              {availableGoogleAccounts.length > 0 ? (
                <>
                  <select
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    required
                    className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
                  >
                    <option value="" disabled>-- Bấm để chọn nick Google chưa có tích --</option>
                    {availableGoogleAccounts.map((g) => (
                      <option key={g.id} value={g.google_email}>
                        #{g.id} - {g.google_email} {g.is_archived ? '(Trong kho)' : '(Đang sử dụng)'} • Gói: {g.quota_plan || 'FREE'}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Sau khi xác nhận, nick Google này sẽ tự động được đánh dấu (tích) đã dùng bên tab Antigravity.
                  </p>
                </>
              ) : (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start space-x-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                  <div>
                    <p className="font-medium">Không có nick Google Antigravity nào chưa dùng.</p>
                    <p className="text-[11px] text-amber-400/80 mt-0.5">
                      Tất cả nick Google đã được đánh dấu dùng đổi mail. Vui lòng chuyển sang "Nhập mail ngoài" hoặc thêm nick Google mới.
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Địa chỉ Email mới (Nhập ngoài) *
              </label>
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="nhap-email-moi@gmail.com"
                required
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Ghi chú thêm về việc đổi email (tuỳ chọn)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="VD: Đã đổi sang email chính ngày 15/03..."
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </div>

          {/* Info Badge */}
          <div className="bg-canvas-subtle border border-canvas-border rounded-lg p-2.5 text-[11px] text-slate-300 flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>Email gốc ban đầu luôn được giữ nguyên trong cơ sở dữ liệu để đối soát lịch sử.</span>
          </div>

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
              disabled={loading || !newEmail}
              className="px-4 py-1.5 rounded-md bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-medium transition-colors flex items-center space-x-1.5 shadow-subtle"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>{loading ? 'Đang cập nhật...' : 'Xác Nhận Đổi Email'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
