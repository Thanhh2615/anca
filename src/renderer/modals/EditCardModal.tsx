import React, { useState, useEffect } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { BankCard, CARD_FUNDING_LABELS, CARD_FUNDING_TYPES, CardFundingType, CardStatus, isCardFundingType } from '../../shared/types';
import { parseCardText } from '../../shared/bin-lookup';
import { formatCardExpiryInput, normalizeCardExpiry } from '../../shared/card-expiry';
import { X, Edit3, Save, AlertCircle, Wand2 } from 'lucide-react';

interface EditCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  card: BankCard | null;
  onSubmit: (id: number, data: Partial<BankCard>) => Promise<void>;
}

export const EditCardModal: React.FC<EditCardModalProps> = ({
  isOpen,
  onClose,
  card,
  onSubmit,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [alias, setAlias] = useState('');
  const [status, setStatus] = useState<CardStatus>('ACTIVE');
  const [expiry, setExpiry] = useState('');
  const [fundingType, setFundingType] = useState<CardFundingType | ''>('');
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
    if (card && isOpen) {
      setAlias(card.alias || '');
      setStatus(card.status || 'ACTIVE');
      setExpiry(card.expiry_month_year || '');
      setFundingType(card.funding_type || '');
      setNotes(card.notes || '');
      setError(null);
    }
  }, [card, isOpen]);

  if (!shouldRender || !card) return null;

  const handleSmartPasteExpiry = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const parsed = parseCardText(text);
      const normalized = normalizeCardExpiry(text) || parsed.expiry_month_year;
      if (normalized) {
        setExpiry(normalized);
        setError(null);
      } else {
        setError('Không tìm thấy hạn thẻ MM/YY trong nội dung clipboard');
      }
    } catch {
      setError('Không thể đọc clipboard. Hãy nhập hạn thẻ thủ công (MM/YY)');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!alias.trim()) {
      setError('Vui lòng nhập tên gợi nhớ cho thẻ');
      return;
    }
    const normalizedExpiry = normalizeCardExpiry(expiry);
    if (normalizedExpiry === null) {
      setError('Hạn thẻ phải có dạng MM/YY, ví dụ 10/31.');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await onSubmit(card.id, {
        alias: alias.trim(),
        status,
        expiry_month_year: normalizedExpiry || null,
        funding_type: fundingType || null,
        notes: notes.trim() || null,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra khi cập nhật thẻ');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chỉnh sửa thẻ"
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
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Chỉnh Sửa Thẻ #{card.id}</h2>
              <p className="text-[11px] text-slate-400">
                Số thẻ: <span className="font-mono">{card.bin_6}</span> •••• <span className="font-mono">{card.card_last4}</span> ({card.bank_name || 'N/A'})
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="text-slate-400 hover:text-slate-200 p-1 rounded-md hover:bg-canvas-card transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto">
          <fieldset disabled={loading} className="min-w-0 p-5 space-y-4">
          {error && (
            <div className="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/30 flex items-center space-x-2 text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Tên gợi nhớ của thẻ *
            </label>
            <input
              type="text"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              required
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Trạng thái thẻ
              </label>
              <select
                value={status}
                onChange={(e) => { if (e.target.value === 'ACTIVE' || e.target.value === 'BLOCKED' || e.target.value === 'EXPIRED') setStatus(e.target.value); }}
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              >
                <option value="ACTIVE">Đang dùng</option>
                <option value="BLOCKED">Tạm khóa</option>
                <option value="EXPIRED">Hết hạn</option>
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-300">
                  Hạn thẻ MM/YY
                </label>
                <button
                  type="button"
                  onClick={handleSmartPasteExpiry}
                  className="text-[10px] text-brand-400 hover:text-brand-300 flex items-center space-x-1"
                  title="Trích xuất hạn thẻ từ clipboard"
                >
                  <Wand2 className="w-2.5 h-2.5" />
                  <span>Dán hạn</span>
                </button>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={7}
                value={expiry}
                onChange={(e) => setExpiry(formatCardExpiryInput(e.target.value))}
                onBlur={() => setExpiry(normalizeCardExpiry(expiry) ?? expiry)}
                placeholder="12/28"
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Loại thẻ</label>
            <select aria-label="Loại thẻ" value={fundingType} onChange={e => setFundingType(isCardFundingType(e.target.value) ? e.target.value : '')} className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200">
              <option value="">Chưa xác định</option>
              {CARD_FUNDING_TYPES.map(type => <option key={type} value={type}>{CARD_FUNDING_LABELS[type]}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Ghi chú
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </div>

          </fieldset>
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
