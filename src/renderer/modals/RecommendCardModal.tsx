import React, { useEffect, useState } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { CardRecommendation, BankCard } from '../../shared/types';
import { X, Sparkles, Copy, Check, Link2, AlertCircle, Shield, Building2 } from 'lucide-react';

interface RecommendCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onGoToConfirmLink: (card: BankCard) => void;
}

export const RecommendCardModal: React.FC<RecommendCardModalProps> = ({
  isOpen,
  onClose,
  onGoToConfirmLink,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [recommendation, setRecommendation] = useState<CardRecommendation | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      loadRecommendation();
    }
  }, [isOpen]);

  const loadRecommendation = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await window.electronAPI.recommendCard();
      setRecommendation(res);
      if (!res) {
        setError('Hiện không có thẻ nào đang dùng trong kho để đề xuất.');
      }
    } catch (err: any) {
      setError(err?.message || 'Có lỗi xảy ra khi lấy thẻ đề xuất');
    } finally {
      setLoading(false);
    }
  };

  if (!shouldRender) return null;

  const card = recommendation?.card;

  const handleCopyCard = () => {
    if (!card) return;
    const text = `Tên: ${card.alias} | Ngân hàng: ${card.bank_name || 'N/A'} | 6 số đầu: ${card.bin_6} | 4 số cuối: ${card.card_last4}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
            <div className="w-7 h-7 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Đề Xuất Thẻ Tối Ưu</h2>
              <p className="text-[11px] text-slate-400">Chọn thẻ ít liên kết tài khoản nhất và lâu chưa sử dụng nhất</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 p-1 rounded-md hover:bg-canvas-card transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
          {loading ? (
            <div className="py-10 text-center text-slate-400 text-xs">
              Đang phân tích kho thẻ và tính toán điểm phù hợp...
            </div>
          ) : error || !card ? (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error || 'Chưa có thẻ khả dụng.'}</span>
            </div>
          ) : (
            <>
              {/* Card Realistic Desktop Dark Preview */}
              <div className="bg-canvas-card border border-canvas-border rounded-xl p-4 shadow-sm relative overflow-hidden">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center space-x-2">
                    <Building2 className="w-4 h-4 text-slate-400" />
                    <div>
                      <span className="text-xs font-semibold text-slate-200 block">{card.bank_name || 'Ngân hàng phát hành'}</span>
                      <span className="text-[11px] text-slate-400">{card.alias}</span>
                    </div>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded font-medium bg-canvas-subtle text-slate-300 border border-canvas-border">
                    {card.card_type || 'VISA'}
                  </span>
                </div>

                <div className="my-2.5 font-mono text-sm tracking-widest text-slate-200 flex items-center space-x-2.5">
                  <span>{card.bin_6.slice(0, 4)}</span>
                  <span>{card.bin_6.slice(4)}••</span>
                  <span>••••</span>
                  <span className="text-brand-400 font-semibold">{card.card_last4}</span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 pt-2 border-t border-canvas-borderSubtle">
                  <span>Liên kết: <strong className="text-emerald-400">{recommendation.activeLinksCount} nick</strong></span>
                  <span>Lần dùng cuối: <strong className="text-slate-200">{recommendation.daysSinceLastUse !== null ? `${recommendation.daysSinceLastUse} ngày trước` : 'Chưa từng dùng'}</strong></span>
                </div>
              </div>

              {/* Recommendation Reason */}
              <div className="bg-canvas-subtle border border-canvas-border rounded-lg p-3">
                <div className="text-[11px] font-semibold text-amber-400 mb-1 flex items-center space-x-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Lý do đề xuất:</span>
                </div>
                <div className="text-xs text-slate-300">
                  {recommendation.reason}
                </div>
              </div>

              {/* Business Logic Note */}
              <div className="bg-canvas-subtle/50 border border-canvas-border rounded-lg p-3 text-[11px] text-slate-400 space-y-1">
                <div className="flex items-center space-x-1.5 text-slate-300 font-medium">
                  <Shield className="w-3.5 h-3.5 text-slate-400" />
                  <span>Quy tắc vận hành:</span>
                </div>
                <ul className="list-disc list-inside space-y-0.5 text-slate-400 pl-1 text-[11px]">
                  <li>Xem đề xuất này <strong>không</strong> tính là sử dụng thẻ.</li>
                  <li>Sao chép thông tin thẻ để nhập trên trang thanh toán.</li>
                  <li>Nếu đăng ký thành công: Bấm nút bên dưới để xác nhận liên kết và tăng lượt dùng.</li>
                </ul>
              </div>
            </>
          )}
        </div>

        {/* Pinned Footer Actions */}
        {card && !loading && !error && (
          <div className="shrink-0 px-5 py-3 flex items-center justify-between gap-2 border-t border-canvas-border bg-canvas-subtle/50">
            <button
              type="button"
              onClick={handleCopyCard}
              className="px-3 py-1.5 rounded-md border border-canvas-border hover:bg-canvas-card text-slate-300 text-xs font-medium transition-colors flex items-center space-x-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Đã sao chép' : 'Sao chép thông tin'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onGoToConfirmLink(card);
              }}
              className="px-4 py-1.5 rounded-md bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium transition-colors flex items-center space-x-1.5 shadow-subtle"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Xác Nhận Liên Kết</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
