import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { X, ShieldCheck, Smartphone, RefreshCw, CheckCircle2 } from 'lucide-react';
import { BankCard } from '../../shared/types';
import { CardVaultResult, CardVaultStatus, RevealCardNumberResult, validateAndNormalizePan } from '../../shared/card-vault';
import { PhonePairingView, PhoneApprovalProgress } from '../../shared/card-vault-phone';
import { useToast } from '../components/Toast';
import { PhoneConnectionBadge } from '../components/PhoneConnectionBadge';

export type CardVaultModalMode =
  | { type: 'SETUP_PASSKEY' }
  | { type: 'MANAGE_VAULT' }
  | { type: 'STORE_PAN'; card: BankCard }
  | { type: 'REVEAL_PAN'; card: BankCard }
  | { type: 'COPY_PAN'; card: BankCard }
  | { type: 'DELETE_PROTECTED'; card: BankCard }
  | null;

interface CardVaultModalsProps {
  mode: CardVaultModalMode;
  vaultStatus: CardVaultStatus | null;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}

const inputClass =
  'w-full bg-canvas-card border border-canvas-border rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors';
const buttonClass =
  'inline-flex shrink-0 whitespace-nowrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 transition-colors shadow-sm disabled:opacity-40';
const secondaryButtonClass =
  'inline-flex shrink-0 whitespace-nowrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors disabled:opacity-40';

/**
 * Global watcher: receives CARD_VAULT_APPROVAL_PENDING from main and shows the
 * action details while the user approves with the phone PIN. It never receives U or the full PAN.
 */
export const PhoneApprovalWatcher: React.FC = () => {
  const { showToast } = useToast();
  const [request, setRequest] = useState<PhoneApprovalProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    const unsubscribePending = window.electronAPI.onCardVaultApprovalPending((pending) => {
      setRequest(pending);
      setError('');
      setBusy(false);
      setSecondsLeft(Math.max(0, Math.ceil((pending.expiresAt - Date.now()) / 1000)));
    });
    const unsubscribeSettled = window.electronAPI.onCardVaultApprovalSettled((view) => {
      const settled = view;
      setRequest((current) => (current && current.requestId === settled.requestId ? null : current));
      setBusy(false);
      if (settled.state === 'DENIED') {
        showToast('Yêu cầu duyệt bị từ chối. Thao tác không được thực hiện.', 'error');
      } else if (settled.state === 'EXPIRED') {
        showToast('Yêu cầu duyệt đã hết hạn. Hãy thử lại thao tác.', 'error');
      }
    });
    return () => {
      unsubscribePending();
      unsubscribeSettled();
    };
  }, [showToast]);

  useEffect(() => {
    if (!request) return;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((request.expiresAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) {
        setRequest(null);
        showToast('Yêu cầu duyệt đã hết hạn. Hãy thử lại thao tác.', 'error');
      }
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [request, showToast]);

  const denyRequest = async () => {
    if (!request || busy) return;
    setBusy(true);
    try {
      await window.electronAPI.cancelCardVaultApproval(request.requestId);
      setRequest(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không hủy được yêu cầu.');
    } finally {
      setBusy(false);
    }
  };

  if (!request) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Duyệt thao tác trên iPhone"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 animate-modal-backdrop-in app-region-no-drag overflow-y-auto"
    >
      <div className="bg-canvas-panel border border-canvas-border rounded-xl w-full max-w-md max-h-[calc(100vh-2rem)] my-auto shadow-modal overflow-y-auto app-region-no-drag animate-modal-dialog-in">
        <div className="px-5 py-3.5 border-b border-canvas-border flex items-center justify-between bg-canvas-subtle">
          <div className="flex items-center space-x-2.5">
            <div className="w-7 h-7 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">Yêu Cầu Xác Thực Từ iPhone</h2>
              <p className="text-[11px] text-slate-400">Nhập PIN trên iPhone để duyệt thao tác</p>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <PhoneConnectionBadge showAccess />
          <p className="text-xs text-slate-400">Kiểm tra đúng thẻ, hành động và mã đối chiếu trên iPhone. Nhập PIN trên iPhone rồi bấm <strong>Mở khóa & Duyệt</strong>. Anca sẽ tự tiếp tục khi nhận được xác nhận hợp lệ.</p>

          <div className="rounded-lg border border-canvas-border bg-canvas-card/60 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="text-slate-400">Thẻ:</span>
              <span className="font-mono font-medium text-indigo-300">{request.maskedCard}</span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="text-slate-400">Hành động:</span>
              <span className="font-medium text-slate-200">{request.actionLabel}</span>
            </div>
            <div className="mt-2 rounded-md bg-canvas-subtle border border-canvas-border p-2.5 text-center">
              <div className="text-[11px] text-slate-500">Mã đối chiếu (khớp với iPhone)</div>
              <div className="font-mono text-xl font-bold tracking-widest text-amber-400 mt-0.5">
                {request.comparisonCode.slice(0, 3)} {request.comparisonCode.slice(3)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void denyRequest()}
              disabled={busy}
              className={secondaryButtonClass}
            >
              Hủy
            </button>
          </div>
          <p role="status" className="text-xs text-indigo-300">Đang chờ bạn nhập PIN và duyệt trên iPhone…</p>
          {error && <p className="text-xs text-rose-400">{error}</p>}
          <p className="text-[11px] text-slate-500">Hết hạn sau {secondsLeft} giây. Mã đối chiếu chỉ dùng để kiểm tra đúng yêu cầu.</p>
        </div>
      </div>
    </div>
  );
};

export const CardVaultModals: React.FC<CardVaultModalsProps> = ({ mode, vaultStatus, onClose, onSuccess }) => {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [label] = useState('Thiết bị di động');
  const [credentialId, setCredentialId] = useState('');
  const [fullPan, setFullPan] = useState('');
  const [secretNote, setSecretNote] = useState('');
  const [recoveryPassphrase, setRecoveryPassphrase] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [exportedPath, setExportedPath] = useState('');
  const [generatedKey, setGeneratedKey] = useState('');
  const [revealed, setRevealed] = useState<RevealCardNumberResult | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Phone Network Approval states
  const [pairingView, setPairingView] = useState<PhonePairingView | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairingTtl, setPairingTtl] = useState<number>(0);
  const [pendingCandidateId, setPendingCandidateId] = useState<string | null>(null);
  const [pairingComplete, setPairingComplete] = useState(false);

  const requestGeneration = useRef(0);
  const activeRequest = useRef(false);
  const hasCredential = Boolean(vaultStatus?.activeCredentialsCount);
  const isV3PhoneApproval = vaultStatus?.mode === 'V3_PHONE_APPROVAL';
  const managesVault = mode?.type === 'SETUP_PASSKEY' || mode?.type === 'MANAGE_VAULT';

  const wipeSecrets = useCallback(() => {
    setFullPan('');
    setSecretNote('');
    setRecoveryPassphrase('');
    setRecoveryKey('');
    setGeneratedKey('');
    setRevealed(null);
    setSecondsLeft(0);
  }, []);

  const closeModal = useCallback(() => {
    requestGeneration.current += 1;
    activeRequest.current = false;
    void window.electronAPI.cancelPhonePairing();
    wipeSecrets();
    setPairingView(null);
    setQrDataUrl('');
    setPendingCandidateId(null);
    setBusy(false);
    onClose();
  }, [onClose, wipeSecrets]);

  useEffect(() => {
    requestGeneration.current += 1;
    activeRequest.current = false;
    wipeSecrets();
    setBusy(false);
    setError('');
    setExportedPath('');
    setCredentialId('');
    setPairingView(null);
    setQrDataUrl('');
    setPendingCandidateId(null);
    return () => {
      requestGeneration.current += 1;
    };
  }, [mode, wipeSecrets]);

  useEffect(() => {
    if (!mode) return;
    const clearVisibleSecrets = () => {
      setRevealed(null);
      setGeneratedKey('');
      setRecoveryPassphrase('');
      setRecoveryKey('');
    };
    const unsubscribe = window.electronAPI.onCardVaultLockedEvent((reason) => {
      if (reason === 'window_blur_keep_ceremony' || reason === 'window_blur') {
        clearVisibleSecrets();
        return;
      }
      closeModal();
    });
    const onBlur = () => {
      setRevealed(null);
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') closeModal();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [mode, closeModal]);

  useEffect(() => {
    if (!revealed) return;
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((Date.parse(revealed.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) setRevealed(null);
    };
    const preventCopy = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ['a', 'c', 'x'].includes(event.key.toLowerCase())) {
        event.preventDefault();
      }
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 250);
    window.addEventListener('keydown', preventCopy, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', preventCopy, true);
    };
  }, [revealed]);

  // Handle phone pairing session polling & TTL countdown
  useEffect(() => {
    if (!pairingView) return;

    const pollInterval = window.setInterval(async () => {
      try {
        const statusRes = await window.electronAPI.getPhonePairingStatus();
        if (statusRes.status === 'CONFIRMED') {
          // Phone delivered U and the V3 vault was created successfully.
          setPairingView(null);
          setQrDataUrl('');
          setPairingTtl(0);
          setPendingCandidateId(null);
          setPairingComplete(true);
          void onSuccess();
        } else if (statusRes.status === 'CANDIDATE_PENDING' && statusRes.candidateId) {
          setPendingCandidateId(statusRes.candidateId);
        } else if (statusRes.status === 'EXPIRED') {
          setError('Phiên ghép nối mã QR đã hết hạn. Hãy bấm tạo mã mới.');
          setPairingView(null);
          setQrDataUrl('');
          setPendingCandidateId(null);
        }
      } catch {
        // silent polling catch
      }
    }, 1000);

    const ttlInterval = window.setInterval(() => {
      setPairingTtl((prev) => {
        if (prev <= 1) {
          window.clearInterval(ttlInterval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      window.clearInterval(pollInterval);
      window.clearInterval(ttlInterval);
    };
  }, [pairingView]);

  const handleStartPairing = async () => {
    setBusy(true);
    setError('');
    setPendingCandidateId(null);
    setPairingComplete(false);
    try {
      const view = await window.electronAPI.beginPhonePairing();
      setPairingView(view);
      setPairingTtl(Math.max(0, Math.floor((view.expiresAt - Date.now()) / 1000)) || 180);
      const url = await QRCode.toDataURL(view.qrUrl, {
        width: 220,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' },
      });
      setQrDataUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể khởi tạo phiên ghép nối.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCandidate = async () => {
    if (!pendingCandidateId) return;
    setBusy(true);
    setError('');
    try {
      await window.electronAPI.confirmPhoneCandidate(pendingCandidateId);
      setPendingCandidateId(null);
      setError('Đã xác nhận iPhone. Đang chờ iPhone gửi khóa bảo vệ để hoàn tất tạo kho (vài giây)...');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xác nhận ghép nối thiết bị thất bại.');
    } finally {
      setBusy(false);
    }
  };

  async function runVaultAction<T>(action: () => Promise<CardVaultResult<T>>, completed: (value: T) => void) {
    if (activeRequest.current) return;
    activeRequest.current = true;
    const generation = requestGeneration.current;
    setBusy(true);
    setError('');
    setRevealed(null);
    try {
      const result = await action();
      if (generation !== requestGeneration.current) return;
      if (!result.success) {
        setError(result.error.message);
        return;
      }
      completed(result.data);
      await onSuccess();
    } catch (caught: unknown) {
      if (generation === requestGeneration.current) {
        setError(caught instanceof Error ? caught.message : 'Không thể hoàn tất thao tác.');
      }
    } finally {
      if (generation === requestGeneration.current) {
        setBusy(false);
        activeRequest.current = false;
      }
    }
  }

  const executeCardAction = (actionMode: CardVaultModalMode) => {
    if (!actionMode || !('card' in actionMode)) return;
    const proof = { cardId: actionMode.card.id, cardUid: actionMode.card.card_uid ?? '', credentialId: credentialId || undefined };
    if (actionMode.type === 'STORE_PAN') {
      const check = validateAndNormalizePan(fullPan, actionMode.card.bin_6, actionMode.card.card_last4);
      if (!check.valid) {
        setError(check.error ?? 'Số thẻ không hợp lệ.');
        return;
      }
      void runVaultAction(
        () => window.electronAPI.storeCardNumber({ ...proof, fullPan: check.normalizedPan, secretNote }),
        () => {
          wipeSecrets();
          showToast('Đã mã hóa số thẻ an toàn. Hãy cập nhật file khôi phục.', 'success');
          onClose();
        }
      );
    } else if (actionMode.type === 'REVEAL_PAN') {
      void runVaultAction(() => window.electronAPI.revealCardNumber(proof), setRevealed);
    } else if (actionMode.type === 'COPY_PAN') {
      void runVaultAction(() => window.electronAPI.copyCardNumber(proof), (result) => {
        showToast(`Đã sao chép vào Clipboard bảo vệ, tự động xóa sau ${result.ttlSeconds} giây.`, 'success');
        onClose();
      });
    } else if (actionMode.type === 'DELETE_PROTECTED') {
      void runVaultAction(() => window.electronAPI.deleteProtectedCard(proof), () => {
        showToast('Đã xóa thẻ.', 'success');
        onClose();
      });
    }
  };

  useEffect(() => {
    if (!mode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        closeModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mode, busy]);

  if (!mode) return null;
  const title = managesVault
    ? 'Kho Thẻ Thanh Toán'
    : mode.type === 'STORE_PAN'
      ? 'Lưu Số Thẻ Đầy Đủ'
      : mode.type === 'DELETE_PROTECTED'
        ? 'Xóa Thẻ'
        : mode.type === 'REVEAL_PAN'
          ? 'Xem Số Thẻ Đầy Đủ'
          : 'Sao Chép Số Thẻ Đầy Đủ';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 animate-modal-backdrop-in app-region-no-drag overflow-y-auto"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) closeModal();
      }}
    >
      <div
        className="bg-canvas-panel border border-canvas-border rounded-xl w-full max-w-lg shadow-modal overflow-hidden app-region-no-drag flex flex-col max-h-[calc(100vh-2rem)] my-auto animate-modal-dialog-in"
      >
        <div className="px-5 py-3.5 border-b border-canvas-border flex items-center justify-between bg-canvas-subtle shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="w-7 h-7 rounded-md bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">{title}</h2>
              <p className="text-[11px] text-slate-400">
                {managesVault
                  ? 'Lưu số thẻ an toàn, xác nhận thao tác trên iPhone'
                  : 'Xác nhận thao tác trên iPhone đã ghép nối'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={closeModal}
            className="text-slate-400 hover:text-slate-200 p-1 rounded-md hover:bg-canvas-card transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <p role="alert" className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5 text-xs text-rose-300">
              {error}
            </p>
          )}

          {busy && (
            <div role="status" className="flex items-center gap-2 rounded-lg bg-indigo-500/10 border border-indigo-500/30 p-2.5 text-xs text-indigo-300">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Đang thực hiện xác thực an toàn qua kết nối mạng...</span>
            </div>
          )}

          {managesVault ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-canvas-border bg-canvas-subtle p-3 text-xs text-slate-400 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Số thẻ đầy đủ được mã hóa và lưu an toàn. Mọi thao tác nhạy cảm cần xác nhận trên iPhone đã ghép nối.
                </span>
              </div>

              {/* 1. Ghép nối iPhone qua QR Code */}
              <div className="rounded-lg border border-canvas-border bg-canvas-card/40 p-3.5 space-y-3">
                <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-indigo-400" />
                  <span>{hasCredential ? 'Thiết bị đã ghép nối' : '1. Ghép nối thiết bị qua mã QR'}</span>
                </h3>

                {/* Khu vực tạo và hiển thị QR Code */}
                {pairingComplete ? (
                  <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-4 text-left space-y-2">
                    <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" /> iPhone đã ghép nối hoàn tất!
                    </p>
                    <p className="text-xs text-slate-300">
                      Kho thẻ đã được tạo và iPhone là thiết bị bảo vệ duy nhất của khóa. Bạn có thể thêm và quản lý thẻ —
                      mỗi thao tác nhạy cảm sẽ yêu cầu duyệt trên iPhone với mã 6 số.
                    </p>
                    <PhoneConnectionBadge showAccess />
                  </div>
                ) : hasCredential ? (
                  <PhoneConnectionBadge showAccess />
                ) : !pairingView ? (
                  <div>
                    <button
                      className={buttonClass}
                      disabled={busy}
                      onClick={handleStartPairing}
                    >
                      <Smartphone className="w-3.5 h-3.5 mr-1" />
                      <span>Tạo mã QR ghép nối iPhone</span>
                    </button>
                  </div>
                ) : (
                  <div className="rounded-lg border border-indigo-500/30 bg-canvas-card p-4 text-center space-y-3">
                    <p className="text-xs font-medium text-slate-300">
                      Dùng Camera iPhone quét mã QR bên dưới để mở giao diện xác nhận:
                    </p>

                    {qrDataUrl && (
                      <div className="flex justify-center my-3">
                        <img
                          src={qrDataUrl}
                          alt="Mã QR ghép nối iPhone"
                          className="rounded-lg bg-white p-2 shadow-md w-44 h-44"
                        />
                      </div>
                    )}
                    {pairingView?.qrUrl && (
                      <p className="text-center text-[10px] font-mono text-slate-500 break-all">
                        Link trong QR: {new URL(pairingView.qrUrl).host} — iPhone phải mở đúng host này (không phải localhost).
                      </p>
                    )}

                    <div>
                      <span className="text-xs text-slate-400">Mã so khớp bảo mật trên màn hình:</span>
                      <div className="mt-1 font-mono text-xl font-bold tracking-widest text-emerald-400">
                        {pairingView.comparisonCode.slice(0, 3)} {pairingView.comparisonCode.slice(3)}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Thời gian hiệu lực còn lại: <strong className="text-amber-400">{pairingTtl} giây</strong>
                      </p>
                    </div>

                    {pendingCandidateId ? (
                      <div className="rounded-lg border border-emerald-500/50 bg-emerald-950/40 p-3 text-left">
                        <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4" /> iPhone đã kết nối thành công!
                        </p>
                        <p className="mt-1 text-xs text-slate-300">
                          Hãy kiểm tra mã 6 chữ số trên iPhone có trùng với mã trên không. Bấm nút dưới để hoàn tất:
                        </p>
                        <button
                          className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors shadow-sm disabled:opacity-40"
                          disabled={busy}
                          onClick={handleConfirmCandidate}
                        >
                          Xác nhận kết nối iPhone này trên PC
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-indigo-300 animate-pulse">
                        Đang đợi iPhone quét mã và kết nối...
                      </p>
                    )}

                    <div className="pt-1">
                      <button
                        type="button"
                        className="text-xs text-slate-400 hover:text-slate-200 underline"
                        disabled={busy}
                        onClick={handleStartPairing}
                      >
                        Tạo lại mã QR mới
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. File khôi phục dự phòng */}
              {hasCredential && !isV3PhoneApproval && (
                <div className="rounded-lg border border-canvas-border bg-canvas-card/40 p-3.5 space-y-3">
                  <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>2. Tạo và xác minh file khôi phục dự phòng</span>
                  </h3>
                  <p className="text-xs text-amber-300">
                    {vaultStatus?.recoveryStatus === 'STALE_BACKUP_REQUIRED'
                      ? `Có ${vaultStatus.unbackedSecretChangesCount ?? 0} thay đổi chưa sao lưu. Vui lòng xuất lại file khôi phục.`
                      : vaultStatus?.recoveryStatus === 'READY'
                        ? 'File khôi phục đã được tạo và xác minh an toàn.'
                        : 'Cần tạo file khôi phục và xác minh đọc lại trước khi lưu số thẻ đầy đủ.'}
                  </p>

                  <label className="block text-xs font-medium text-slate-300">
                    Cụm mật khẩu khôi phục (ít nhất 15 ký tự)
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={recoveryPassphrase}
                      onChange={(event) => setRecoveryPassphrase(event.target.value)}
                      className={`${inputClass} mt-1`}
                      placeholder="Nhập cụm mật khẩu dài ít nhất 15 ký tự"
                    />
                  </label>

                  <div>
                    <button
                      className={buttonClass}
                      disabled={busy || recoveryPassphrase.length < 15}
                      onClick={() =>
                        void runVaultAction(
                          () =>
                            window.electronAPI.createPortableRecoveryContainer({
                              recoveryPassphrase,
                              credentialId: credentialId || undefined,
                            }),
                          (result) => {
                            setExportedPath(result.filePath);
                            setGeneratedKey(result.recoveryKeyDisplay);
                            setRecoveryPassphrase('');
                            setRecoveryKey('');
                          }
                        )
                      }
                    >
                      Lưu file khôi phục
                    </button>
                  </div>

                  {generatedKey && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                      <p className="text-xs text-amber-200 font-medium">
                        Ghi lại Recovery Key ở nơi an toàn. Khóa sẽ bị ẩn khi đóng cửa sổ hoặc khóa máy:
                      </p>
                      <output className="mt-1.5 block break-all font-mono text-xs font-bold text-amber-300 bg-black/30 p-2 rounded border border-amber-500/20">
                        {generatedKey}
                      </output>
                    </div>
                  )}

                  {(exportedPath || vaultStatus?.recoveryFilePath) && (
                    <div className="space-y-2 rounded-lg border border-canvas-border bg-canvas-card/60 p-3">
                      <p className="break-all text-xs text-slate-400 font-mono">{exportedPath || vaultStatus?.recoveryFilePath}</p>
                      <p className="text-xs text-slate-300">Nhập lại cụm mật khẩu và Recovery Key để kiểm tra file vừa lưu:</p>
                      <label className="block text-xs font-medium text-slate-300">
                        Recovery Key
                        <input
                          type="password"
                          autoComplete="off"
                          value={recoveryKey}
                          onChange={(event) => setRecoveryKey(event.target.value)}
                          className={`${inputClass} mt-1`}
                          placeholder="Nhập lại Recovery Key"
                        />
                      </label>
                      <div>
                        <button
                          className={buttonClass}
                          disabled={busy || !recoveryKey || !recoveryPassphrase}
                          onClick={() =>
                            void runVaultAction(
                              () =>
                                window.electronAPI.verifyPortableRecoveryContainer({
                                  filePath: exportedPath || vaultStatus?.recoveryFilePath || '',
                                  recoveryPassphrase,
                                  recoveryKeyDisplay: recoveryKey,
                                }),
                              () => {
                                wipeSecrets();
                                showToast('Đã xác minh file khôi phục thành công. Kho thẻ sẵn sàng sử dụng.', 'success');
                              }
                            )
                          }
                        >
                          Xác minh đọc lại file
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 3. Khôi phục từ file có sẵn */}
              {!isV3PhoneApproval && (
              <div className="rounded-lg border border-canvas-border bg-canvas-card/40 p-3.5 space-y-3">
                <div>
                  <h3 className="text-xs font-semibold text-slate-200">Khôi phục kho thẻ từ file đã lưu</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Sử dụng khi đổi máy hoặc cài lại hệ điều hành. Cần file khôi phục, cụm mật khẩu và Recovery Key.
                  </p>
                </div>
                <label className="block text-xs font-medium text-slate-300">
                  Cụm mật khẩu khôi phục
                  <input
                    type="password"
                    autoComplete="off"
                    value={recoveryPassphrase}
                    onChange={(event) => setRecoveryPassphrase(event.target.value)}
                    className={`${inputClass} mt-1`}
                    placeholder="Nhập cụm mật khẩu khôi phục"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-300">
                  Recovery Key
                  <input
                    type="password"
                    autoComplete="off"
                    value={recoveryKey}
                    onChange={(event) => setRecoveryKey(event.target.value)}
                    className={`${inputClass} mt-1`}
                    placeholder="Nhập chuỗi Recovery Key"
                  />
                </label>
                <div>
                  <button
                    className={buttonClass}
                    disabled={busy || !recoveryPassphrase || !recoveryKey}
                    onClick={() =>
                      void runVaultAction(
                        () =>
                          window.electronAPI.restoreVaultFromRecoveryContainer({
                            recoveryPassphrase,
                            recoveryKeyDisplay: recoveryKey,
                            enrollNewPasskeyLabel: label,
                          }),
                        () => {
                          wipeSecrets();
                          showToast('Đã khôi phục kho thẻ thành công.', 'success');
                        }
                      )
                    }
                  >
                    Chọn file và khôi phục
                  </button>
                </div>
              </div>
              )}

              </div>
          ) : (
            /* Chế độ thao tác thẻ cụ thể */
            <div className="space-y-4">
              {'card' in mode && (
                <div className="rounded-lg border border-canvas-border bg-canvas-subtle p-3 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">{mode.card.alias}</span>
                  <span className="font-mono text-indigo-400 font-medium">{mode.card.bin_6} •••• {mode.card.card_last4}</span>
                </div>
              )}

              {mode.type === 'STORE_PAN' && (
                <>
                  <label className="block text-xs font-medium text-slate-300">
                    Số thẻ đầy đủ (12 - 19 chữ số)
                    <input
                      type="password"
                      autoComplete="off"
                      maxLength={64}
                      value={fullPan}
                      onChange={(event) => setFullPan(event.target.value)}
                      className={`${inputClass} mt-1`}
                      placeholder="Nhập đầy đủ số thẻ"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-300">
                    Ghi chú mã hóa bí mật
                    <textarea
                      value={secretNote}
                      onChange={(event) => setSecretNote(event.target.value)}
                      maxLength={4000}
                      className={`${inputClass} mt-1`}
                      rows={2}
                      placeholder="Ghi chú thêm (không nhập mã CVV)"
                    />
                  </label>
                </>
              )}

              {hasCredential && !isV3PhoneApproval && (
                <label className="block text-xs font-medium text-slate-300">
                  Thiết bị phê duyệt
                  <select
                    className={`${inputClass} mt-1`}
                    value={credentialId}
                    onChange={(event) => setCredentialId(event.target.value)}
                  >
                    <option value="">Thiết bị mặc định</option>
                    {vaultStatus?.credentials
                      ?.filter((item) => item.status === 'ACTIVE')
                      .map((item) => (
                        <option key={item.credentialId} value={item.credentialId}>
                          {item.label}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <p className="text-[11px] text-slate-400">
                Thao tác này cần xác nhận trên thiết bị đã ghép nối. Không bao giờ lưu trữ CVV.
              </p>

              {revealed ? (
                <div
                  className="select-none rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4 text-center"
                  onCopy={(event) => event.preventDefault()}
                  onCut={(event) => event.preventDefault()}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  <span className="text-xs text-slate-400">Số thẻ giải mã an toàn:</span>
                  <output className="mt-1 block font-mono text-2xl font-bold tracking-wider text-emerald-400">
                    {revealed.fullPan.replace(/(\d{4})(?=\d)/g, '$1 ')}
                  </output>
                  {revealed.secretNote && (
                    <p className="mt-2 rounded bg-black/40 p-2 text-left text-xs text-slate-300 whitespace-pre-wrap">
                      {revealed.secretNote}
                    </p>
                  )}
                  <p className="mt-2 text-xs text-slate-400">
                    Tự động ẩn sau: <strong className="text-amber-400">{secondsLeft}s</strong>
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    className="mt-3 text-xs text-indigo-300 hover:text-indigo-200 underline disabled:opacity-40 disabled:cursor-wait"
                    onClick={() => {
                      if ('card' in mode) {
                        executeCardAction({ type: 'COPY_PAN', card: mode.card });
                      }
                    }}
                  >
                    Sao chép số thẻ vào Clipboard bảo vệ
                  </button>
                </div>
              ) : (
                <div>
                  <button className={buttonClass} disabled={busy} onClick={() => executeCardAction(mode)}>
                    {mode.type === 'DELETE_PROTECTED'
                      ? 'Xác thực và xóa thẻ'
                      : mode.type === 'STORE_PAN'
                        ? 'Mã hóa và lưu số thẻ'
                        : 'Xác thực qua iPhone'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-canvas-border bg-canvas-subtle/50 flex items-center justify-end shrink-0">
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={closeModal}
          >
            {busy ? 'Hủy thao tác' : 'Đóng'}
          </button>
        </div>
      </div>
    </div>
  );
};
