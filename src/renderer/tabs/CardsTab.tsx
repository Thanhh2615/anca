import React, { useState } from 'react';
import { BankCard, CARD_FUNDING_LABELS, CardStatus } from '../../shared/types';
import { CARD_VAULT_CLIPBOARD_TTL_SECONDS, CardVaultStatus } from '../../shared/card-vault';
import { normalizeCardExpiry } from '../../shared/card-expiry';
import {
  Search,
  CreditCard,
  Trash2,
  Edit3,
  Shield,
  CheckCircle2,
  Plus,
  Sparkles,
  Copy,
  Check,
  Eye,
  Lock,
  KeyRound,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import { useCtrlScroll } from '../hooks/useCtrlScroll';
import { PhoneConnectionBadge } from '../components/PhoneConnectionBadge';

// Bảng màu nhận diện ngân hàng (hash tên ngân hàng -> màu)
const BANK_COLOR_PALETTE: { bg: string; border: string; text: string }[] = [
  { bg: 'bg-indigo-500/10', border: 'border-indigo-500/30', text: 'text-indigo-300' },
  { bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', text: 'text-emerald-300' },
  { bg: 'bg-amber-500/10', border: 'border-amber-500/30', text: 'text-amber-300' },
  { bg: 'bg-rose-500/10', border: 'border-rose-500/30', text: 'text-rose-300' },
  { bg: 'bg-cyan-500/10', border: 'border-cyan-500/30', text: 'text-cyan-300' },
  { bg: 'bg-violet-500/10', border: 'border-violet-500/30', text: 'text-violet-300' },
  { bg: 'bg-orange-500/10', border: 'border-orange-500/30', text: 'text-orange-300' },
  { bg: 'bg-teal-500/10', border: 'border-teal-500/30', text: 'text-teal-300' },
];

function getBankColor(bankName?: string | null) {
  if (!bankName) return BANK_COLOR_PALETTE[0];
  let hash = 0;
  for (let i = 0; i < bankName.length; i++) {
    hash = (hash * 31 + bankName.charCodeAt(i)) >>> 0;
  }
  return BANK_COLOR_PALETTE[hash % BANK_COLOR_PALETTE.length];
}

interface CardsTabProps {
  cards: BankCard[];
  loading: boolean;
  vaultStatus?: CardVaultStatus | null;
  onRefresh: () => void;
  onEditCard: (card: BankCard) => void;
  onDeleteCard: (card: BankCard) => void;
  onStatusChange: (id: number, status: CardStatus) => void;
  onAddClick: () => void;
  onRecommendClick: () => void;
  onConfirmLinkClick: () => void;
  onSetupVaultClick?: () => void;
  onManageVaultClick?: () => void;
  onStoreCardPanClick?: (card: BankCard) => void;
  onRevealCardPanClick?: (card: BankCard) => void;
  onCopyCardPanClick?: (card: BankCard) => void;
}

export const CardsTab: React.FC<CardsTabProps> = ({
  cards,
  loading,
  vaultStatus,
  onRefresh: _onRefresh,
  onEditCard,
  onDeleteCard,
  onStatusChange,
  onAddClick,
  onRecommendClick,
  onConfirmLinkClick,
  onSetupVaultClick,
  onManageVaultClick,
  onStoreCardPanClick,
  onRevealCardPanClick,
  onCopyCardPanClick,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyingPasskeyCardId, setCopyingPasskeyCardId] = useState<number | null>(null);
  const { showToast } = useToast();
  const tableScrollRef = useCtrlScroll<HTMLDivElement>();

  const isVaultConfigured =
    vaultStatus?.state === 'READY' || vaultStatus?.state === 'RATE_LIMITED';
  const isBackupStale = vaultStatus?.recoveryStatus === 'STALE_BACKUP_REQUIRED';

  const handleCopyPanAction = async (card: BankCard) => {
    if (!isVaultConfigured) {
      showToast('Vui lòng thiết lập Kho bảo vệ thẻ trước khi lưu và copy số thẻ đầy đủ.', 'info');
      onSetupVaultClick?.();
      return;
    }
    if (!card.has_full_number) {
      showToast('Thẻ này chưa lưu số thẻ đầy đủ (16 số). Hãy nhập và mã hóa số thẻ trước.', 'info');
      onStoreCardPanClick?.(card);
      return;
    }
    if (window.electronAPI?.copyCardNumber) {
      try {
        setCopyingPasskeyCardId(card.id);
        showToast('Đang chờ xác thực an toàn từ iPhone...', 'info');
        const res = await window.electronAPI.copyCardNumber({
          cardId: card.id,
          cardUid: card.card_uid || '',
        });
        if (!res.success) {
          showToast(res.error.message, 'error');
          onCopyCardPanClick?.(card);
          return;
        }
        setCopiedId(`pan-${card.id}`);
        setTimeout(() => setCopiedId(null), 2000);
        showToast(
          `Đã xác thực & sao chép số thẻ vào Clipboard bảo vệ (tự xóa sau ${res.data.ttlSeconds}s).`,
          'success'
        );
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : 'Lỗi sao chép số thẻ qua iPhone.', 'error');
      } finally {
        setCopyingPasskeyCardId(null);
      }
      return;
    }
    onCopyCardPanClick?.(card);
  };

  const copyToClipboard = async (text: string, identifier: string, label = 'số thẻ') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(identifier);
      showToast(`Đã sao chép ${label}`, 'success');
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      showToast(`Không thể sao chép ${label}. Hãy thử lại.`, 'error');
    }
  };

  const filteredCards = cards.filter((card) => {
    if (statusFilter !== 'ALL' && card.status !== statusFilter) return false;
    if (search.trim() !== '') {
      const q = search.toLowerCase();
      const matchAlias = card.alias.toLowerCase().includes(q);
      const matchBin = card.bin_6.includes(q);
      const matchLast4 = card.card_last4.includes(q);
      const matchBank = card.bank_name?.toLowerCase().includes(q);
      if (!matchAlias && !matchBin && !matchLast4 && !matchBank) return false;
    }
    return true;
  });

  const formatDate = (isoString?: string | null) => {
    if (!isoString) return 'Chưa dùng';
    const date = new Date(isoString);
    return date.toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  return (
    <div className="space-y-3">
      {/* Header and Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-canvas-borderSubtle">
        <div className="flex items-center space-x-2.5">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <CreditCard className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2 flex-wrap">
              <span>Kho Thẻ Thanh Toán</span>
              <span className="text-[11px] text-slate-400 font-normal">
                ({cards.length} thẻ)
              </span>
              {isVaultConfigured ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>Kho Thẻ: Sẵn sàng</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-amber-500/10 border border-amber-500/20 text-amber-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  <span>Chưa ghép nối thiết bị</span>
                </span>
              )}
              {isBackupStale && (
                <button
                  type="button"
                  onClick={onManageVaultClick}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20 transition-colors"
                  title="Dữ liệu thẻ đã thay đổi so với bản sao lưu gần nhất. Bấm để cập nhật."
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                  <span>Cần cập nhật sao lưu</span>
                </button>
              )}
            </h2>
            <p className="text-[11px] text-slate-500">
              Lưu số thẻ an toàn, xác nhận thao tác trên iPhone đã ghép nối
            </p>
            <PhoneConnectionBadge />
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {!isVaultConfigured ? (
            <button
              onClick={onSetupVaultClick}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors"
              title="Ghép nối với iPhone để kích hoạt lớp bảo vệ hai lớp cho kho thẻ"
            >
              <Shield className="w-3.5 h-3.5 text-indigo-400" />
              <span>Ghép Nối Thiết Bị</span>
            </button>
          ) : (
            <button
              onClick={onManageVaultClick}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors"
              title="Quản lý thiết bị ghép nối và sao lưu kho thẻ"
            >
              <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
              <span>Quản Lý Kho Thẻ</span>
            </button>
          )}
          <button
            onClick={onRecommendClick}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            <span>Đề Xuất Thẻ</span>
          </button>
          <button
            onClick={onConfirmLinkClick}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />
            <span>Gắn Thẻ</span>
          </button>
          <button
            onClick={onAddClick}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 transition-colors shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm Thẻ</span>
          </button>
        </div>
      </div>

      <div className="bg-canvas-panel border border-canvas-border rounded-xl overflow-hidden shadow-subtle flex flex-col h-[calc(100vh-175px)]">
        {/* Search and Filters Bar */}
        <div className="px-3 py-2 border-b border-canvas-borderSubtle bg-canvas-subtle/50 flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[240px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Tìm tên gợi nhớ, 6 số đầu, 4 số cuối, ngân hàng..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md pl-8 pr-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          <div className="flex items-center space-x-1.5">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang dùng</option>
              <option value="BLOCKED">Tạm khóa</option>
              <option value="EXPIRED">Hết hạn</option>
            </select>
          </div>
        </div>

        {/* Cards Table */}
        <div ref={tableScrollRef} className="flex-1 overflow-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[950px]">
            <thead className="bg-canvas-subtle sticky top-0 z-10 border-b border-canvas-border text-slate-400 uppercase text-[10px] font-semibold tracking-wider">
              <tr>
                <th className="py-2 px-3 w-12 text-center">ID</th>
                <th className="py-2 px-3 min-w-[200px]">Tên Gợi Nhớ & Ngân Hàng</th>
                <th className="py-2 px-3 min-w-[170px]">Số Thẻ (6 Đầu & 4 Cuối)</th>
                <th className="py-2 px-3 min-w-[90px]">Loại Thẻ</th>
                <th className="py-2 px-3 min-w-[100px]">Hạn Thẻ</th>
                <th className="py-2 px-3 min-w-[140px]">Liên Kết Hoạt Động</th>
                <th className="py-2 px-3 min-w-[130px]">Lần Dùng Cuối</th>
                <th className="py-2 px-3 min-w-[100px]">Trạng Thái</th>
                <th className="py-2 px-3 text-right min-w-[90px]">Hành Động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-canvas-borderSubtle text-slate-300">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500 text-xs">
                    Đang tải danh sách thẻ...
                  </td>
                </tr>
              ) : filteredCards.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500 text-xs">
                    Chưa có thẻ nào trong kho.
                  </td>
                </tr>
              ) : (
                filteredCards.map((card) => {
                  const activeCount = card.active_linked_accounts_count || 0;
                  const bankColor = getBankColor(card.bank_name);
                  const normalizedExpiry = normalizeCardExpiry(card.expiry_month_year || '');

                  return (
                    <tr key={card.id} className="hover:bg-canvas-cardHover/50 transition-colors group">
                      <td className="py-2 px-3 text-center text-slate-500 text-[11px]">
                        #{card.id}
                      </td>

                      {/* Card & Bank */}
                      <td className="py-2 px-3">
                        <div className="flex items-center space-x-2.5">
                          <div className="w-7 h-7 rounded bg-canvas-card border border-canvas-border flex items-center justify-center text-slate-400 shrink-0">
                            <CreditCard className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="font-medium text-slate-200 select-text leading-tight">{card.alias}</div>
                            <div className="flex items-center space-x-1 mt-0.5">
                              {card.bank_name && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-semibold border w-fit ${bankColor.bg} ${bankColor.border} ${bankColor.text}`}
                                >
                                  {card.bank_name}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-500">
                                {card.card_type || 'VISA'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Masked Card Number */}
                      <td className="py-2 px-3 font-mono text-xs">
                        <div className="flex items-center space-x-1.5">
                          <span className="text-slate-300 select-text">{card.bin_6}</span>
                          <span className="text-slate-600">••••</span>
                          <span className="text-slate-200 font-semibold select-text">{card.card_last4}</span>
                          <button
                            onClick={() => copyToClipboard(`${card.bin_6}******${card.card_last4}`, `card-${card.id}`, 'định dạng ẩn')}
                            title="Sao chép dạng ẩn 6 số đầu và 4 số cuối"
                            className="text-slate-500 hover:text-slate-200 p-0.5 rounded transition-colors"
                          >
                            {copiedId === `card-${card.id}` ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-sans">
                          {card.has_full_number ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                              <Lock className="w-2.5 h-2.5" />
                              <span>Đã lưu số thẻ</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] bg-slate-800/80 border border-slate-700/80 text-slate-400">
                              Chưa lưu số thẻ
                            </span>
                          )}

                          <button
                            type="button"
                            disabled={copyingPasskeyCardId === card.id}
                            onClick={() => void handleCopyPanAction(card)}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                              card.has_full_number
                                ? 'bg-indigo-500/15 border-indigo-500/40 hover:bg-indigo-500/25 text-indigo-300'
                                : 'bg-canvas-card border-canvas-border hover:border-indigo-500/40 text-slate-300 hover:text-indigo-300'
                            }`}
                            title={
                              card.has_full_number
                                ? `Sao chép số thẻ đầy đủ (Xác thực iPhone, tự xóa sau ${CARD_VAULT_CLIPBOARD_TTL_SECONDS} giây)`
                                : 'Bổ sung số thẻ đầy đủ để có thể sao chép'
                            }
                          >
                            {copiedId === `pan-${card.id}` ? (
                              <Check className="w-2.5 h-2.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-2.5 h-2.5" />
                            )}
                            <span>
                              {copyingPasskeyCardId === card.id ? 'Đang chờ duyệt...' : 'Copy số thẻ'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (!isVaultConfigured) {
                                showToast('Vui lòng ghép nối iPhone bảo vệ kho thẻ trước.', 'info');
                                onSetupVaultClick?.();
                              } else if (!card.has_full_number) {
                                showToast('Thẻ này chưa lưu số thẻ đầy đủ (16 số). Hãy nhập và mã hóa số thẻ trước.', 'info');
                                onStoreCardPanClick?.(card);
                              } else {
                                onRevealCardPanClick?.(card);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 text-amber-300 transition-colors"
                            title={
                              card.has_full_number
                                ? 'Xem số thẻ đầy đủ trong 20 giây'
                                : 'Bổ sung số thẻ đầy đủ để xem'
                            }
                          >
                            <Eye className="w-2.5 h-2.5" />
                            <span>Xem</span>
                          </button>

                          {!card.has_full_number && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!isVaultConfigured) {
                                  onSetupVaultClick?.();
                                } else {
                                  onStoreCardPanClick?.(card);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 text-emerald-300 transition-colors"
                              title="Nhập và mã hóa số thẻ đầy đủ (16 số) vào kho bảo vệ"
                            >
                              <Lock className="w-2.5 h-2.5" />
                              <span>+ Nhập 16 số</span>
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-3">
                        <span className="rounded border border-canvas-border px-2 py-1 text-[11px] text-slate-300">{card.funding_type ? CARD_FUNDING_LABELS[card.funding_type] : 'Chưa xác định'}</span>
                      </td>
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <span className="font-mono text-slate-300">{(normalizedExpiry ?? card.expiry_month_year) || '—'}</span>
                          {normalizedExpiry && (
                            <button type="button" aria-label="Sao chép hạn thẻ" title="Sao chép hạn thẻ MM/YY" onClick={() => void copyToClipboard(normalizedExpiry, `expiry-${card.id}`, 'hạn thẻ')} className="rounded p-1 text-slate-400 hover:text-indigo-300">
                              {copiedId === `expiry-${card.id}` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                            </button>
                          )}
                        </div>
                      </td>

                      {/* LFU Active Link Count */}
                      <td className="py-2 px-3">
                        <div className="flex items-center space-x-1.5">
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${
                              activeCount === 0
                                ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400'
                                : activeCount < 3
                                ? 'bg-indigo-500/10 border border-indigo-500/20 text-indigo-300'
                                : 'bg-amber-500/10 border border-amber-500/20 text-amber-400'
                            }`}
                          >
                            {activeCount} tài khoản
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-500 mt-0.5 block">
                          {card.usage_count} lần gán
                        </span>
                      </td>

                      {/* LRU Last used */}
                      <td className="py-2 px-3 text-[11px] text-slate-400">
                        {formatDate(card.last_used_at)}
                      </td>

                      {/* Status */}
                      <td className="py-2 px-3">
                        <select
                          value={card.status}
                          onChange={(e) => onStatusChange(card.id, e.target.value as CardStatus)}
                          className={`text-[10px] font-medium rounded px-1.5 py-0.5 border transition-colors ${
                            card.status === 'ACTIVE'
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                              : card.status === 'BLOCKED'
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                              : 'bg-slate-800 border-slate-700 text-slate-400'
                          }`}
                        >
                          <option value="ACTIVE">Đang dùng</option>
                          <option value="BLOCKED">Tạm khóa</option>
                          <option value="EXPIRED">Hết hạn</option>
                        </select>
                      </td>

                      {/* Actions */}
                      <td className="py-2 px-3 text-right">
                        <div className="flex items-center justify-end space-x-1">
                          <button
                            disabled={copyingPasskeyCardId === card.id}
                            onClick={() => void handleCopyPanAction(card)}
                            title="Sao chép số thẻ đầy đủ (Xác thực iPhone)"
                            className="p-1 rounded text-indigo-400 hover:text-indigo-200 hover:bg-canvas-card transition-colors"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={() => {
                              if (!isVaultConfigured) {
                                onSetupVaultClick?.();
                              } else {
                                onStoreCardPanClick?.(card);
                              }
                            }}
                            title={card.has_full_number ? 'Cập nhật lại số thẻ đầy đủ' : 'Nhập & mã hóa số thẻ đầy đủ'}
                            className="p-1 rounded text-emerald-400 hover:text-emerald-200 hover:bg-canvas-card transition-colors"
                          >
                            <Lock className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={() => onEditCard(card)}
                            title="Chỉnh sửa thông tin thẻ"
                            className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-canvas-card transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={() => onDeleteCard(card)}
                            title={card.has_full_number || card.has_secret_note ? 'Xóa thẻ (yêu cầu xác thực iPhone)' : 'Xóa thẻ khỏi kho'}
                            className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-canvas-card transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Safety Notice Footer */}
        <div className="px-3 py-1.5 border-t border-canvas-borderSubtle bg-canvas-subtle/60 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center space-x-1 text-slate-400">
            <Shield className="w-3 h-3 text-emerald-400 shrink-0" />
            <span>
              Số thẻ đầy đủ (nếu lưu) được mã hóa và cần xác nhận trên iPhone cho từng thao tác. Không bao giờ lưu CVV.
            </span>
          </div>
          <span>{filteredCards.length} thẻ</span>
        </div>
      </div>
    </div>
  );
};
