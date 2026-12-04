import React, { useState, useEffect } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { ChatGPTAccount, BankCard, ConfirmLinkCardInput } from '../../shared/types';
import { isCardExpired } from '../../shared/card-expiry';
import { X, Link2, Bot, CreditCard, AlertCircle, CheckCircle2 } from 'lucide-react';

interface ConfirmLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: ChatGPTAccount[];
  cards: BankCard[];
  initialAccountId?: number | null;
  initialCardId?: number | null;
  onSubmit: (input: ConfirmLinkCardInput) => Promise<void>;
}

export const ConfirmLinkModal: React.FC<ConfirmLinkModalProps> = ({
  isOpen,
  onClose,
  accounts,
  cards,
  initialAccountId,
  initialCardId,
  onSubmit,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [selectedAccountId, setSelectedAccountId] = useState<number | ''>('');
  const [selectedCardId, setSelectedCardId] = useState<number | ''>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isConfirmedDone, setIsConfirmedDone] = useState(false);

  const isBackdropMouseDownRef = React.useRef(false);
  const prevIsOpenRef = React.useRef(false);
  const prevAccountIdRef = React.useRef<number | null | undefined>(undefined);
  const prevCardIdRef = React.useRef<number | null | undefined>(undefined);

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
    const isOpening = isOpen && !prevIsOpenRef.current;
    const accountChanged = isOpen && initialAccountId !== prevAccountIdRef.current;
    const cardChanged = isOpen && initialCardId !== prevCardIdRef.current;

    if (isOpening || accountChanged || cardChanged) {
      if (isOpening) {
        setIsConfirmedDone(false);
        setError(null);
      }

      if (isOpening || accountChanged) {
        if (initialAccountId) {
          setSelectedAccountId(initialAccountId);
        } else if (isOpening && accounts.length > 0) {
          // Ưu tiên chọn account chưa có thẻ khi mới mở modal
          const withoutCard = accounts.find((a) => !a.linked_card_id);
          setSelectedAccountId(withoutCard ? withoutCard.id : accounts[0].id);
        } else if (isOpening) {
          setSelectedAccountId('');
        }
      }

      if (isOpening || cardChanged) {
        if (initialCardId) {
          const initialCard = cards.find((card) => card.id === initialCardId);
          setSelectedCardId(
            initialCard?.status === 'ACTIVE' && !isCardExpired(initialCard.expiry_month_year)
              ? initialCardId
              : ''
          );
        } else if (isOpening) {
          // Khi người dùng không truyền initialCardId cụ thể, không tự ép chọn thẻ để tránh ghi đè lựa chọn
          setSelectedCardId('');
        }
      }
    }

    prevIsOpenRef.current = isOpen;
    prevAccountIdRef.current = initialAccountId;
    prevCardIdRef.current = initialCardId;
  }, [isOpen, initialAccountId, initialCardId, accounts, cards]);

  if (!shouldRender) return null;

  const selectedAccount = accounts.find((a) => a.id === Number(selectedAccountId));
  const selectedCard = cards.find((card) =>
    card.id === Number(selectedCardId) && card.status === 'ACTIVE' && !isCardExpired(card.expiry_month_year)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccountId) {
      setError('Vui lòng chọn tài khoản ChatGPT');
      return;
    }
    if (!selectedCardId) {
      setError('Vui lòng chọn thẻ ngân hàng');
      return;
    }
    if (!selectedCard) {
      setError('Thẻ đã bị khóa hoặc hết hạn. Vui lòng chọn thẻ còn hiệu lực.');
      return;
    }
    if (!isConfirmedDone) {
      setError('Vui lòng tích xác nhận bạn đã gán thẻ thành công cho ChatGPT Trial');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await onSubmit({
        accountId: Number(selectedAccountId),
        cardId: Number(selectedCardId),
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Có lỗi xảy ra khi liên kết thẻ');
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
              <Link2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Xác Nhận Liên Kết Thẻ</h2>
              <p className="text-[11px] text-slate-400">Gán thẻ vào nick ChatGPT trial sau khi đăng ký thành công</p>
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

          {/* Chọn Account */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1 flex items-center space-x-1.5">
              <Bot className="w-3.5 h-3.5 text-slate-400" />
              <span>1. Chọn tài khoản ChatGPT Trial *</span>
            </label>
            <select
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value ? Number(e.target.value) : '')}
              required
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            >
              <option value="">-- Chọn tài khoản --</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  #{acc.id} - {acc.current_email} {acc.linked_card_id ? `(Đã gắn thẻ #${acc.linked_card_id})` : '(Chưa gắn thẻ)'} - Hạn: {acc.trial_end_date}
                </option>
              ))}
            </select>
          </div>

          {/* Chọn Card */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1 flex items-center space-x-1.5">
              <CreditCard className="w-3.5 h-3.5 text-slate-400" />
              <span>2. Chọn Thẻ thanh toán đã dùng thành công *</span>
            </label>
            <select
              value={selectedCardId}
              onChange={(e) => setSelectedCardId(e.target.value ? Number(e.target.value) : '')}
              required
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            >
              <option value="">-- Chọn thẻ thanh toán --</option>
              {cards.filter((card) => card.status === 'ACTIVE' && !isCardExpired(card.expiry_month_year)).map((card) => {
                const activeCount = card.active_linked_accounts_count ?? 0;
                return (
                  <option key={card.id} value={card.id}>
                    #{card.id} - {card.alias} ({card.bank_name || 'N/A'} •••• {card.card_last4}) - Đang gắn: {activeCount} nick (Tổng dùng: {card.usage_count} lần){card.expiry_month_year ? ` - Hạn: ${card.expiry_month_year}` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Preview Association */}
          {selectedAccount && selectedCard && (
            <div className="bg-canvas-card border border-canvas-border rounded-lg p-3 space-y-2 text-xs">
              <div className="text-[11px] font-semibold text-emerald-400 flex items-center space-x-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Xem trước thông tin liên kết:</span>
              </div>
              <div className="text-slate-300 space-y-1 text-[11px]">
                <div>• Tài khoản: <strong className="text-brand-300">{selectedAccount.current_email}</strong></div>
                <div>• Thẻ: <strong className="text-slate-200">{selectedCard.alias}</strong> (•••• <span className="font-mono">{selectedCard.card_last4}</span>)</div>
                <div className="text-slate-400 pt-1.5 text-[10px] border-t border-canvas-borderSubtle space-y-1">
                  <div>
                    • Số nick đang gắn thẻ: <span className="text-slate-200">{selectedCard.active_linked_accounts_count ?? 0}</span> → <span className="text-emerald-400 font-semibold">{(selectedCard.active_linked_accounts_count ?? 0) + 1} nick</span>
                  </div>
                  <div>
                    • Tổng lượt dùng thẻ (lịch sử): <span className="text-slate-200">{selectedCard.usage_count}</span> → <span className="text-indigo-300 font-semibold">{selectedCard.usage_count + 1} lần</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Hộp xác nhận gán thẻ thành công */}
          <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
            <label className="flex items-start space-x-2.5 cursor-pointer text-xs text-amber-200">
              <input
                type="checkbox"
                checked={isConfirmedDone}
                onChange={(e) => {
                  setIsConfirmedDone(e.target.checked);
                  if (error) setError(null);
                }}
                className="mt-0.5 rounded border-amber-500/50 bg-slate-900 text-brand-500 focus:ring-brand-500/30"
              />
              <span>
                <strong>Xác nhận bắt buộc:</strong> Tôi đã thêm thẻ này vào trang thanh toán của OpenAI/ChatGPT và <strong>đăng ký gói dùng thử (Trial) thành công</strong> rồi mới lưu liên kết.
              </span>
            </label>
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
              disabled={loading || !selectedAccountId || !selectedCardId || !isConfirmedDone}
              className="px-4 py-1.5 rounded-md bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-medium transition-colors flex items-center space-x-1.5 shadow-subtle"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{loading ? 'Đang liên kết...' : 'Xác Nhận Liên Kết'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
