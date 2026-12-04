import React, { useState } from 'react';
import { useModalTransition } from '../hooks/useModalTransition';
import { CARD_FUNDING_LABELS, CARD_FUNDING_TYPES, CardFundingType, CreateCardInput, isCardFundingType } from '../../shared/types';
import { formatCardExpiryInput, normalizeCardExpiry } from '../../shared/card-expiry';
import { CardVaultStatus, CreateCardWithSecretInput, validateAndNormalizePan } from '../../shared/card-vault';
import { FULL_CARD_INPUT_PATTERN, lookupBin, parseCardText } from '../../shared/bin-lookup';
import { X, CreditCard, Plus, Shield, Building2, AlertCircle, Wand2, Loader2, Globe, Lock } from 'lucide-react';
import { PhoneConnectionBadge } from '../components/PhoneConnectionBadge';

interface AddCardModalProps {
  isOpen: boolean;
  vaultStatus?: CardVaultStatus | null;
  onClose: () => void;
  onSubmit: (data: CreateCardInput) => Promise<void>;
  onSubmitWithSecret?: (data: CreateCardWithSecretInput) => Promise<void>;
}

export const AddCardModal: React.FC<AddCardModalProps> = ({
  isOpen,
  vaultStatus,
  onClose,
  onSubmit,
  onSubmitWithSecret,
}) => {
  const { shouldRender, isClosing } = useModalTransition(isOpen, 150);
  const [alias, setAlias] = useState('');
  const [bin6, setBin6] = useState('');
  const [last4, setLast4] = useState('');
  const [bankName, setBankName] = useState('');
  const [cardType, setCardType] = useState('VISA');
  const [fundingType, setFundingType] = useState<CardFundingType | ''>('');
  const [expiry, setExpiry] = useState('');
  const [notes, setNotes] = useState('');
  const [storeEncryptedPan, setStoreEncryptedPan] = useState(false);
  const [fullPan, setFullPan] = useState('');
  const [secretNote, setSecretNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quickInput, setQuickInput] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupSource, setLookupSource] = useState<'online' | 'offline' | null>(null);

  const isVaultReady = vaultStatus?.state === 'READY' || vaultStatus?.state === 'RATE_LIMITED';

  const lookupSeqRef = React.useRef(0);
  const isBackdropMouseDownRef = React.useRef(false);
  const submittingCard = React.useRef(false);

  React.useEffect(() => {
    if (isOpen) return;
    lookupSeqRef.current += 1;
    setAlias(''); setBin6(''); setLast4(''); setBankName(''); setCardType('VISA');
    setFundingType('');
    setExpiry(''); setNotes(''); setFullPan(''); setSecretNote(''); setQuickInput('');
    setStoreEncryptedPan(false); setError(null); setLookupSource(null); setIsLookingUp(false);
  }, [isOpen]);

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

  // Tra cứu online ưu tiên hoàn toàn từ hệ thống
  const doOnlineLookup = async (binDigits: string) => {
    if (binDigits.length < 6) return;
    const currentSeq = ++lookupSeqRef.current;
    setIsLookingUp(true);
    try {
      if (window.electronAPI?.lookupBinOnline) {
        const res = await window.electronAPI.lookupBinOnline(binDigits);
        if (currentSeq === lookupSeqRef.current) {
          if (res.bankName) {
            setBankName(res.bankName);
          }
          if (res.cardType) {
            setCardType(res.cardType);
          }
          setLookupSource(res.source);
        }
      } else {
        const info = lookupBin(binDigits);
        if (currentSeq === lookupSeqRef.current) {
          setBankName(info.bankName);
          setCardType(info.cardType);
          setLookupSource('offline');
        }
      }
    } catch {
      const info = lookupBin(binDigits);
      if (currentSeq === lookupSeqRef.current) {
        setBankName(info.bankName);
        setCardType(info.cardType);
        setLookupSource('offline');
      }
    } finally {
      if (currentSeq === lookupSeqRef.current) {
        setIsLookingUp(false);
      }
    }
  };

  if (!shouldRender) return null;

  // Xử lý tự động tra cứu BIN (ưu tiên online hoàn toàn)
  const handleBinChange = (val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 6);
    setBin6(clean);
    if (clean.length >= 6) {
      // 1. Phản hồi tức thì bằng offline để giao diện hiển thị ngay lập tức
      const info = lookupBin(clean);
      setBankName(info.bankName);
      setCardType(info.cardType);
      setLookupSource('offline');

      // 2. Ưu tiên online: Gọi ngay API online để nhận diện chuẩn xác nhất từ hệ thống ngân hàng
      doOnlineLookup(clean);
    } else {
      lookupSeqRef.current += 1;
      setBankName('');
      setCardType('');
      setIsLookingUp(false);
      setLookupSource(null);
    }
  };

  const applyParsedCard = (text: string) => {
    if (!text.trim()) {
      setError('Vui lòng nhập hoặc copy chuỗi thẻ trước khi trích xuất.');
      return false;
    }
    const parsed = parseCardText(text);
    if (parsed.success && parsed.bin_6 && parsed.card_last4) {
      if (storeEncryptedPan) {
        const panInput = FULL_CARD_INPUT_PATTERN.exec(text)?.[1] || '';
        const panCheck = validateAndNormalizePan(panInput, parsed.bin_6, parsed.card_last4);
        if (!panCheck.valid) {
          setError('Chuỗi dán chưa chứa số thẻ đầy đủ hợp lệ. Hãy nhập số thẻ 13–19 chữ số, không kèm CVV.');
          return false;
        }
        setFullPan(panCheck.normalizedPan);
      }
      setBin6(parsed.bin_6);
      setLast4(parsed.card_last4);
      if (parsed.expiry_month_year) setExpiry(parsed.expiry_month_year);
      if (parsed.bank_name) setBankName(parsed.bank_name);
      if (parsed.card_type) setCardType(parsed.card_type);
      setError(null);
      setQuickInput('');

      // Gọi online lookup ngay để đảm bảo chuẩn hoá đúng tên ngân hàng
      doOnlineLookup(parsed.bin_6);
      return true;
    } else {
      setError(parsed.message || 'Không nhận diện được chuỗi thẻ hợp lệ (cần ít nhất 6 số đầu và 4 số cuối)');
      return false;
    }
  };

  // Keep only metadata unless the user explicitly opts into encrypted full-number storage.
  const handleSmartPaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      applyParsedCard(text);
    } catch {
      setError('Không thể đọc clipboard. Vui lòng dán trực tiếp vào ô "Dán nhanh chuỗi thẻ" bên dưới.');
    }
  };

  const handleLast4Change = (val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 4);
    setLast4(clean);
  };

  const handleFullPanChange = (value: string) => {
    setFullPan(value);
    const digits = value.replace(/[\s-]/g, '');
    if (!/^\d*$/.test(digits)) return;
    if (digits.slice(0, 6) !== bin6) handleBinChange(digits.slice(0, 6));
    setLast4(digits.length >= 13 ? digits.slice(-4) : '');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingCard.current) return;
    if (!alias.trim()) {
      setError('Vui lòng nhập tên gợi nhớ cho thẻ');
      return;
    }
    if (bin6.length < 6) {
      setError('Vui lòng nhập đủ 6 chữ số đầu của thẻ');
      return;
    }
    if (last4.length < 4) {
      setError('Vui lòng nhập 4 chữ số cuối của thẻ');
      return;
    }
    const normalizedExpiry = normalizeCardExpiry(expiry);
    if (normalizedExpiry === null) {
      setError('Hạn thẻ phải có dạng MM/YY, ví dụ 12/28.');
      return;
    }

    if (storeEncryptedPan && (!isVaultReady || !onSubmitWithSecret)) {
      setError('Kho thẻ chưa sẵn sàng. Hãy hoàn tất thiết lập và xác minh file khôi phục trước.');
      return;
    }

    if (storeEncryptedPan && isVaultReady) {
      const panCheck = validateAndNormalizePan(fullPan, bin6, last4);
      if (!panCheck.valid) {
        setError(panCheck.error || 'Số thẻ đầy đủ không hợp lệ.');
        return;
      }
    }

    try {
      submittingCard.current = true;
      lookupSeqRef.current += 1;
      setLoading(true);
      setError(null);
      if (storeEncryptedPan && isVaultReady && onSubmitWithSecret) {
        await onSubmitWithSecret({
          alias: alias.trim(),
          bin_6: bin6,
          card_last4: last4,
          bank_name: bankName.trim() || undefined,
          card_type: cardType,
          funding_type: fundingType || undefined,
          expiry_month_year: normalizedExpiry || undefined,
          notes: notes.trim() || undefined,
          fullPan: fullPan.trim(),
          secretNote: secretNote.trim() || null,
        });
      } else {
        await onSubmit({
          alias: alias.trim(),
          bin_6: bin6,
          card_last4: last4,
          bank_name: bankName.trim() || undefined,
          card_type: cardType,
          funding_type: fundingType || undefined,
          expiry_month_year: normalizedExpiry || undefined,
          notes: notes.trim() || undefined,
        });
      }
      setAlias('');
      setBin6('');
      setLast4('');
      setBankName('');
      setFundingType('');
      setExpiry('');
      setNotes('');
      setStoreEncryptedPan(false);
      setFullPan('');
      setSecretNote('');
      setLookupSource(null);
      setIsLookingUp(false);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra khi thêm thẻ');
    } finally {
      submittingCard.current = false;
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Thêm thẻ thanh toán"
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
            <div className="w-7 h-7 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Thêm Thẻ Thanh Toán</h2>
              <p className="text-[11px] text-slate-400">Lưu thẻ mới vào kho an toàn</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            aria-label="Đóng thêm thẻ"
            className="text-slate-400 hover:text-slate-200 p-1 rounded-md hover:bg-canvas-card transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Security Alert & Smart Paste Bar */}
        <div className="bg-canvas-subtle/80 border-b border-canvas-border px-5 py-2.5 flex items-center justify-between gap-3 text-[11px] shrink-0">
          <div className="flex items-center space-x-2 text-slate-400">
            <Shield className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            <span>Mặc định lưu 6 số đầu & 4 số cuối; có thể lưu thêm số thẻ đầy đủ. Không bao giờ lưu CVV.</span>
          </div>
          <button
            type="button"
            onClick={handleSmartPaste}
            disabled={loading}
            className="flex items-center space-x-1.5 px-2.5 py-1 rounded bg-brand-500/10 hover:bg-brand-500/20 text-brand-300 border border-brand-500/30 transition-colors font-medium text-[11px] shrink-0"
            title={storeEncryptedPan ? 'Điền số thẻ đầy đủ và hạn thẻ; bỏ qua CVV' : 'Chỉ trích xuất 6 số đầu, 4 số cuối và hạn thẻ; bỏ qua CVV'}
          >
            <Wand2 className="w-3 h-3 text-brand-400" />
            <span>Smart Paste</span>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto" data-card-form-scroll>
          <fieldset disabled={loading} className="min-w-0 p-5 space-y-4">
          {error && (
            <div className="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/30 flex items-center space-x-2 text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Quick Paste Input Field */}
          <div className="p-2.5 rounded-lg bg-canvas-card/80 border border-dashed border-canvas-border hover:border-brand-500/40 transition-colors">
            <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
              <label className="text-[11px] font-medium text-brand-300 flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-brand-400" />
                <span>Dán nhanh chuỗi thẻ (tự tách thông tin)</span>
              </label>
              <span className="text-[10px] text-slate-400">vd: 412975xxxxxx1234|12/28</span>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={quickInput}
                onChange={(e) => {
                  setQuickInput(e.target.value);
                  if (e.target.value.includes('|') || e.target.value.length >= 16) {
                    applyParsedCard(e.target.value);
                  }
                }}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData('text');
                  if (pasted) {
                    e.preventDefault();
                    applyParsedCard(pasted);
                  }
                }}
                placeholder="Dán số thẻ hoặc chuỗi thẻ…"
                autoComplete="off"
                className="flex-1 min-w-0 bg-canvas-subtle border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 font-mono focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              />
              <button
                type="button"
                onClick={() => applyParsedCard(quickInput)}
                className="px-3 py-1.5 bg-brand-500/20 hover:bg-brand-500/30 text-brand-300 border border-brand-500/30 rounded-md text-xs font-medium transition-colors shrink-0"
              >
                Trích xuất
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Tên gợi nhớ của thẻ *
            </label>
            <input
              type="text"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="VD: Thẻ Techcombank ảo #01, Visa Cake #2..."
              required
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </div>

          {isVaultReady && onSubmitWithSecret && (
            <label className="flex items-start gap-2 rounded-lg border border-canvas-border bg-canvas-subtle p-3 text-xs text-emerald-300 cursor-pointer">
              <input type="checkbox" checked={storeEncryptedPan} onChange={e => { setStoreEncryptedPan(e.target.checked); if (!e.target.checked) { setFullPan(''); setSecretNote(''); } }} className="mt-0.5 shrink-0" />
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Lưu số thẻ đầy đủ, xác nhận trên iPhone<span className="mt-1 block text-[11px] text-slate-400">Chỉ nhập số thẻ một lần; 6 số đầu và 4 số cuối được tách tự động.</span></span>
            </label>
          )}

          {storeEncryptedPan ? (
            <div>
              <label htmlFor="add-card-full-pan" className="mb-1 block text-xs font-medium text-slate-300">Số thẻ đầy đủ (13–19 chữ số, không kèm CVV) *</label>
              <input id="add-card-full-pan" type="text" inputMode="numeric" autoComplete="off" maxLength={64} value={fullPan} onChange={e => handleFullPanChange(e.target.value)} required placeholder="412345••••••6789" className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-500" />
              <p className="mt-1 text-[11px] text-slate-400">Ngân hàng, tổ chức thẻ, 6 số đầu và 4 số cuối tự nhận diện từ số thẻ.</p>
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                6 số đầu của thẻ *
              </label>
              <input
                type="text"
                maxLength={6}
                value={bin6}
                onChange={(e) => handleBinChange(e.target.value)}
                placeholder="VD: 457353"
                required
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                4 số cuối của thẻ *
              </label>
              <input
                type="text"
                maxLength={4}
                value={last4}
                onChange={(e) => handleLast4Change(e.target.value)}
                placeholder="VD: 1234"
                required
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              />
            </div>
          </div>

          )}

          {/* Masked Card Display Preview */}
          <div className="bg-canvas-card border border-canvas-border rounded-lg p-3 flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <Building2 className="w-4 h-4 text-slate-400" />
              <div>
                <div className="text-xs font-medium text-slate-200">
                  {bankName || 'Ngân hàng phát hành'}
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  {bin6 ? `${bin6.slice(0, 4)} ${bin6.slice(4)}•• •••• ${last4 || '••••'}` : '•••• •••• •••• ••••'}
                </div>
              </div>
            </div>
            <span className="text-[10px] px-2 py-0.5 rounded font-medium bg-canvas-panel border border-canvas-border text-brand-300">
              {cardType}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label className="text-xs font-medium text-slate-300">
                  Ngân hàng (nhận diện tự động)
                </label>
                {isLookingUp ? (
                  <span className="text-[10px] text-brand-400 flex items-center space-x-1 animate-pulse">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span>Đang tra cứu online...</span>
                  </span>
                ) : lookupSource === 'online' ? (
                  <span className="text-[10px] text-emerald-400 flex items-center space-x-1">
                    <Globe className="w-2.5 h-2.5" />
                    <span>✓ Đã nhận diện online</span>
                  </span>
                ) : lookupSource === 'offline' ? (
                  <span className="text-[10px] text-slate-400">
                    Bản địa (offline)
                  </span>
                ) : null}
              </div>
              <input
                type="text"
                value={bankName}
                onChange={(e) => { lookupSeqRef.current += 1; setIsLookingUp(false); setLookupSource(null); setBankName(e.target.value); }}
                placeholder="Tên ngân hàng"
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Hạn thẻ MM/YY (tuỳ chọn)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={7}
                value={expiry}
                onChange={(e) => setExpiry(formatCardExpiryInput(e.target.value))}
                onBlur={() => setExpiry(normalizeCardExpiry(expiry) ?? expiry)}
                placeholder="12/28"
                className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="add-card-funding" className="block text-xs font-medium text-slate-300 mb-1">Loại thẻ</label>
            <select id="add-card-funding" aria-label="Loại thẻ" value={fundingType} onChange={e => setFundingType(isCardFundingType(e.target.value) ? e.target.value : '')} className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200">
              <option value="">Chưa xác định</option>
              {CARD_FUNDING_TYPES.map(type => <option key={type} value={type}>{CARD_FUNDING_LABELS[type]}</option>)}
            </select>
            <p className="mt-1 text-[11px] text-slate-400">Chọn theo thông tin ngân hàng; thẻ 2 trong 1 chọn Hybrid.</p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Ghi chú công khai (không nhập số thẻ đầy đủ hoặc CVV)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ghi chú chung về thẻ..."
              className="w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-brand-500/80 focus:ring-1 focus:ring-brand-500/20"
            />
          </div>

          {storeEncryptedPan && (
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-300">
                Ghi chú bảo mật được mã hóa (tuỳ chọn)
                <input type="text" autoComplete="off" value={secretNote} onChange={e => setSecretNote(e.target.value)} placeholder="Ghi chú riêng (không nhập CVV)..." className="mt-1 w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200" />
              </label>
              <p className="text-[11px] text-indigo-200">Bấm lưu trên PC → nhập PIN và duyệt trên Safari của iPhone đã ghép nối. Anca tự lưu thẻ khi xác nhận thành công.</p>
              <PhoneConnectionBadge />
            </div>
          )}

          {/* Footer Actions */}
          </fieldset>
          </div>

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
              <Plus className="w-3.5 h-3.5" />
              <span>
                {loading
                  ? storeEncryptedPan
                    ? 'Đang chờ xác nhận...'
                    : 'Đang lưu...'
                  : storeEncryptedPan
                  ? 'Xác Nhận & Lưu Thẻ'
                  : 'Lưu Thẻ'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
