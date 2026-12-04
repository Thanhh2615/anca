import React, { useState, useRef } from 'react';
import { QuotaTab } from './tabs/QuotaTab';
import { useTabNavigation } from './hooks/useTabNavigation';
import { useStartupPaintReady } from './hooks/useStartupPaintReady';
import { useAppData } from './hooks/useAppData';
import { useAccountActions } from './hooks/useAccountActions';
import {
  ChatGPTAccount,
  AntigravityAccount,
  BankCard,
  CardStatus,
  CreateCardInput,
  ConfirmLinkCardInput,
  CheckResultSaveInput,
  AccountSyncReport,
} from '../shared/types';
import { Sidebar } from './components/Sidebar';
import { ToastProvider, useToast } from './components/Toast';
import { HybridTabBoundary } from './components/HybridTabBoundary';
import { OmniRouteStartupNotice } from './components/OmniRouteStartupNotice';
import { ChatGPTTab } from './tabs/ChatGPTTab';
import { AntigravityTab } from './tabs/AntigravityTab';
import { CardsTab } from './tabs/CardsTab';
import { ActivityLogsTab } from './tabs/ActivityLogsTab';
import { DashboardTab } from './tabs/DashboardTab';
import { OmniRouteTab } from './tabs/OmniRouteTab';
const AiSettingsDialog = React.lazy(() => import('./components/AiSettingsDialog').then(module => ({ default: module.AiSettingsDialog })));
const OmoHybridTab = React.lazy(() => import('./tabs/OmoHybridTab').then(module => ({ default: module.OmoHybridTab })));
import { AddChatGPTModal } from './modals/AddChatGPTModal';
import { AddAntigravityModal } from './modals/AddAntigravityModal';
import { BulkAddAntigravityModal } from './modals/BulkAddAntigravityModal';
import { AddCardModal } from './modals/AddCardModal';
import { RecommendCardModal } from './modals/RecommendCardModal';
import { ConfirmLinkModal } from './modals/ConfirmLinkModal';
import { ChangeEmailModal } from './modals/ChangeEmailModal';
import { EditChatGPTModal } from './modals/EditChatGPTModal';
import { EditAntigravityModal } from './modals/EditAntigravityModal';
import { EditCardModal } from './modals/EditCardModal';
import { CheckResultModal } from './modals/CheckResultModal';
import { ConfirmModal } from './modals/ConfirmModal';
import { CardVaultModalMode, CardVaultModals, PhoneApprovalWatcher } from './modals/CardVaultModals';
import { WindowControls } from './components/WindowControls';
import { AccountSyncResultModal } from './components/AccountSyncResultModal';

import { IElectronAPI } from '../shared/ipc-events';
import { CreateCardWithSecretInput } from '../shared/card-vault';

declare global {
  interface Window {
    electronAPI: IElectronAPI;
  }
}

type ModalType =
  | { type: 'ADD_CHATGPT' }
  | { type: 'ADD_ANTIGRAVITY' }
  | { type: 'BULK_ADD_ANTIGRAVITY' }
  | { type: 'ADD_CARD' }
  | { type: 'RECOMMEND' }
  | { type: 'CONFIRM_LINK'; accountId?: number; cardId?: number }
  | { type: 'CHANGE_EMAIL'; account: ChatGPTAccount }
  | { type: 'CHANGE_EMAIL_SELECT' }
  | { type: 'EDIT_CHATGPT'; account: ChatGPTAccount }
  | { type: 'EDIT_ANTIGRAVITY'; account: AntigravityAccount }
  | { type: 'EDIT_CARD'; card: BankCard }
  | { type: 'CHECK_RESULT'; account: AntigravityAccount }
  | null;

const AppContent: React.FC = () => {
  const { activeTab, navigateToTab, initialQuotaSource } = useTabNavigation();
  const {
    chatgptAccounts,
    antigravityAccounts,
    cards,
    cardVaultStatus,
    logs,
    summary,
    expiringAccounts,
    appVersion,
    currentAiModel,
    setCurrentAiModel,
    globalLoading,
    pollingEnabled,
    setPollingEnabled,
    lastQuotaPollTime,
    lastHealthCheckNote,
    refreshAll,
  } = useAppData();
  const [cardVaultModal, setCardVaultModal] = useState<CardVaultModalMode>(null);
  const [modal, setModal] = useState<ModalType>(null);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    confirmType?: 'danger' | 'warning' | 'primary';
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [syncingOmniRoute, setSyncingOmniRoute] = useState(false);
  const [accountSyncReport, setAccountSyncReport] = useState<AccountSyncReport | null>(null);
  const [omniRouteLoginRequest, setOmniRouteLoginRequest] = useState<{ id: number; provider: 'codex' | 'antigravity'; email: string } | null>(null);
  const omniRouteLoginSequence = useRef(0);
  const syncRequestState = useRef(false);
  const expirySyncRequestState = useRef(false);
  const [syncingExpiry, setSyncingExpiry] = useState(false);
  const { showToast } = useToast();
  useStartupPaintReady();
  const {
    handleAddChatGPTBulk,
    handleAddAntigravity,
    handleAddAntigravityBulk,
    handleUpdateChatGPT,
    handleUpdateAntigravity,
    handleArchiveChatGPT,
    handleRestoreChatGPT,
    handleArchiveAntigravity,
    handleRestoreAntigravity,
    handleToggleAntigravityUsedForChatGPT,
    handleChangeEmail,
    handleStatusChangeChatGPT,
  } = useAccountActions({ refreshAll, chatgptAccounts });

  const handleTogglePolling = async () => {
    const newState = !pollingEnabled;
    const res = await window.electronAPI.setPollingState(newState);
    setPollingEnabled(res);
    showToast(
      res ? 'Đã bật kiểm tra trạng thái ChatGPT và Antigravity qua Cockpit mỗi 60 giây' : 'Đã tạm dừng kiểm tra trạng thái qua Cockpit',
      'info'
    );
  };

  // ===== Handlers =====
  const handleAddCard = async (data: CreateCardInput) => {
    await window.electronAPI.createCard(data);
    await refreshAll();
    showToast('Đã thêm thẻ mới vào kho', 'success');
  };

  const handleAddCardWithSecret = async (data: CreateCardWithSecretInput) => {
    const res = await window.electronAPI.createCardWithSecret(data);
    if (!res.success) {
      throw new Error(res.error.message);
    }
    await refreshAll();
    showToast('Đã thêm thẻ mới và mã hóa số thẻ đầy đủ (2FA)', 'success');
  };

  const handleUpdateCard = async (id: number, data: Partial<BankCard>) => {
    await window.electronAPI.updateCard(id, data);
    await refreshAll();
    showToast('Đã cập nhật thẻ', 'success');
  };

  const handleDeleteChatGPT = (id: number) => {
    setConfirmModal({
      isOpen: true,
      title: 'Xóa vĩnh viễn tài khoản ChatGPT',
      message: 'Bạn có chắc muốn xóa vĩnh viễn tài khoản ChatGPT này? Thao tác này sẽ ẩn tài khoản hoàn toàn khỏi hệ thống.',
      confirmText: 'Xóa vĩnh viễn',
      confirmType: 'danger',
      onConfirm: async () => {
        setConfirmModal(null);
        await window.electronAPI.deleteChatGPTAccount(id);
        await refreshAll();
        showToast('Đã xóa tài khoản ChatGPT', 'info');
      },
    });
  };

  const handleDeleteAntigravity = (id: number) => {
    setConfirmModal({
      isOpen: true,
      title: 'Xóa vĩnh viễn nick Antigravity',
      message: 'Bạn có chắc muốn xóa vĩnh viễn tài khoản Antigravity này? Thao tác này sẽ ẩn nick hoàn toàn khỏi hệ thống.',
      confirmText: 'Xóa vĩnh viễn',
      confirmType: 'danger',
      onConfirm: async () => {
        setConfirmModal(null);
        await window.electronAPI.deleteAntigravityAccount(id);
        await refreshAll();
        showToast('Đã xóa nick Antigravity', 'info');
      },
    });
  };

  const handleDeleteCard = (card: BankCard) => {
    if (card.has_full_number || card.has_secret_note) {
      setCardVaultModal({ type: 'DELETE_PROTECTED', card });
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Xóa thẻ ngân hàng',
      message: 'Bạn có chắc muốn xóa thẻ này khỏi kho?',
      confirmText: 'Xóa thẻ',
      confirmType: 'danger',
      onConfirm: async () => {
        setConfirmModal(null);
        await window.electronAPI.deleteCard(card.id);
        await refreshAll();
        showToast('Đã xóa thẻ khỏi kho', 'info');
      },
    });
  };

  const handleConfirmLink = async (input: ConfirmLinkCardInput) => {
    await window.electronAPI.confirmLinkCard(input);
    await refreshAll();
    showToast('Đã xác nhận liên kết thẻ thành công', 'success');
  };

  const handleStatusChangeCard = async (id: number, status: CardStatus) => {
    await window.electronAPI.updateCard(id, { status });
    await refreshAll();
  };

  const handleCheckTrial = async () => {
    await window.electronAPI.checkTrialNotifications();
    await refreshAll();
    showToast('Đã quét thông báo trial', 'info');
  };

  const handleSyncCockpitExpiry = async () => {
    if (expirySyncRequestState.current) return;
    expirySyncRequestState.current = true;
    setSyncingExpiry(true);
    try {
      if (!window.electronAPI.syncCockpitExpiry) throw new Error('Cần mở lại Anca sau khi cập nhật ứng dụng.');
      const result = await window.electronAPI.syncCockpitExpiry();
      if (!result.success) throw new Error(result.error || 'Không đọc được hạn dùng từ Cockpit.');
      await refreshAll();
      showToast(result.warnings.length > 0 ? result.warnings.slice(0, 2).join(' ') : result.totalCodexFound > 0
        ? 'Đã đọc lại hạn dùng Cockpit đã lưu. Nick thiếu hạn hoặc có nhiều hạn khác nhau giữ nguyên ngày cũ.'
        : 'Chưa tìm thấy tài khoản Codex trong Cockpit.', 'info');
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Không cập nhật được hạn dùng.', 'error');
    } finally {
      expirySyncRequestState.current = false;
      setSyncingExpiry(false);
    }
  };

  // Kiểm tra nick Antigravity: mở Google OAuth loopback trên trình duyệt mặc định
  const handleOpenCheck = async (acc: AntigravityAccount) => {
    showToast(`Đang mở trình duyệt đăng nhập Google cho ${acc.google_email}...`, 'info');
    const res = await window.electronAPI.openAntigravityCheck(acc.id);
    if (res?.success && res.status === 'ALIVE') {
      showToast(`✅ ${acc.google_email} còn sống${res.quota_plan ? ` — ${res.quota_plan}` : ''}`, 'success');
    } else if (res?.error) {
      showToast(`⚠️ ${res.error}`, 'error');
    } else {
      showToast(`Đã hủy / chưa xác nhận ${acc.google_email}`, 'info');
    }
    await refreshAll();
  };

  // Kiểm tra hàng loạt: mở lần lượt từng account qua trình duyệt mặc định
  const handleBulkCheck = async () => {
    if (antigravityAccounts.length === 0) {
      showToast('Chưa có nick nào để kiểm tra', 'info');
      return;
    }
    showToast(`Bắt đầu kiểm tra ${antigravityAccounts.length} nick qua trình duyệt...`, 'info');
    let aliveCount = 0;
    for (const acc of antigravityAccounts) {
      const res = await window.electronAPI.openAntigravityCheck(acc.id);
      if (res?.success && res.status === 'ALIVE') {
        aliveCount++;
        showToast(`✅ ${acc.google_email} còn sống`, 'success');
      } else if (res?.error) {
        showToast(`⚠️ ${acc.google_email}: ${res.error}`, 'error');
      }
    }
    await refreshAll();
    showToast(`Hoàn tất kiểm tra: ${aliveCount} / ${antigravityAccounts.length} nick còn sống`, 'info');
  };

  // Tự động kiểm tra Antigravity qua OAuth Loopback + loadCodeAssist API
  const handleAutoCheck = async (acc: AntigravityAccount) => {
    setCheckingId(acc.id);
    showToast(`Đang tự động kiểm tra ${acc.google_email}...`, 'info');
    try {
      const res = await window.electronAPI.checkAntigravityAuto(acc.id, acc.google_email);
      await refreshAll();
      if (res.success && res.status === 'ALIVE') {
        showToast(`[${acc.google_email}] Sống (ALIVE) - Gói: ${res.quota_plan || 'FREE'}`, 'success');
      } else if (res.status === 'DIE') {
        showToast(`[${acc.google_email}] Chết (DIE): ${res.error || 'Tài khoản bị khóa hoặc vô hiệu hóa'}`, 'error');
      } else {
        showToast(`[${acc.google_email}] Kết quả: ${res.status} - ${res.error || 'Không xác định'}`, 'error');
      }
      } catch (err: unknown) {
        showToast(`Lỗi kiểm tra: ${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
      setCheckingId(null);
    }
  };

  // Tự động kiểm tra hàng loạt lần lượt từng tài khoản
  const handleBulkAutoCheck = async () => {
    if (antigravityAccounts.length === 0) {
      showToast('Chưa có nick nào để kiểm tra', 'info');
      return;
    }
    showToast(`Bắt đầu tự động kiểm tra ${antigravityAccounts.length} nick...`, 'info');
    let aliveCount = 0;
    let dieCount = 0;
    for (const acc of antigravityAccounts) {
      setCheckingId(acc.id);
      try {
        const res = await window.electronAPI.checkAntigravityAuto(acc.id, acc.google_email);
        if (res.success && res.status === 'ALIVE') {
          aliveCount++;
        } else if (res.status === 'DIE') {
          dieCount++;
        }
      } catch {
        // Bỏ qua lỗi và tiếp tục tài khoản tiếp theo
      }
    }
    setCheckingId(null);
    await refreshAll();
    showToast(`Hoàn tất auto check: ${aliveCount} Sống, ${dieCount} Chết / ${antigravityAccounts.length} tài khoản`, 'info');
  };

  // Kiểm tra trạng thái sống/chết của tài khoản ChatGPT qua Cockpit
  const handleCheckChatGPTOmni = async (acc: ChatGPTAccount) => {
    setCheckingId(acc.id);
    showToast(`Đang kiểm tra ${acc.current_email} qua Cockpit...`, 'info');
    try {
      const res = await window.electronAPI.checkChatGPTAuto(acc.id, acc.current_email);
      await refreshAll();
      if (res.status === 'ALIVE') {
        showToast(`[${acc.current_email}] Sống (ALIVE)${res.plan ? ` - Gói: ${res.plan}` : ''} trong Cockpit`, 'success');
      } else if (res.status === 'DIE') {
        showToast(`[${acc.current_email}] Chết (DIE): ${res.error || 'Trạng thái không hoạt động'}`, 'error');
      } else {
        showToast(`[${acc.current_email}] Chưa xác minh: ${res.error || 'Không có bằng chứng kiểm tra mới.'}`, 'info');
      }
    } catch (err: unknown) {
      showToast(`Lỗi kiểm tra Cockpit: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setCheckingId(null);
    }
  };

  // Kiểm tra hàng loạt tài khoản ChatGPT qua Cockpit
  const handleBulkCheckChatGPTOmni = async () => {
    if (chatgptAccounts.length === 0) {
      showToast('Chưa có tài khoản ChatGPT nào để kiểm tra', 'info');
      return;
    }
    showToast(`Đang xác minh ${chatgptAccounts.length} tài khoản ChatGPT qua dữ liệu Cockpit...`, 'info');
    try {
      const res = await window.electronAPI.checkAllOmniRoute('chatgpt');
      await refreshAll();
      showToast(res.success ? `Đã check ${res.chatgptChecked} tài khoản qua Cockpit; ${res.unknownCount ?? 0} chưa xác minh được.` : res.error || 'Không check được dữ liệu Cockpit.', res.success ? 'success' : 'error');
    } catch (err: unknown) {
      showToast(`Lỗi kiểm tra hàng loạt: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleSaveCheckResult = async (id: number, data: CheckResultSaveInput) => {
    await window.electronAPI.saveAntigravityCheckResult(id, data);
    await refreshAll();
    showToast('Đã lưu kết quả kiểm tra', 'success');
  };

  const handleExport = async () => {
    const res = await window.electronAPI.exportData();
    if (res.success) {
      showToast(`Đã sao lưu dữ liệu: ${res.filePath}`, 'success');
      await refreshAll();
    } else if (!res.canceled) {
      showToast(res.error || 'Sao lưu thất bại', 'error');
    }
  };

  const handleImport = () => {
    setConfirmModal({
      isOpen: true,
      title: 'Phục hồi dữ liệu',
      message: 'Phục hồi dữ liệu sẽ GHI ĐÈ toàn bộ dữ liệu hiện tại trong hệ thống.\nBạn có chắc chắn muốn tiếp tục?',
      confirmText: 'Ghi đè & Phục hồi',
      confirmType: 'danger',
      onConfirm: async () => {
        setConfirmModal(null);
        const res = await window.electronAPI.importData();
        if (res.success) {
          showToast(`Đã phục hồi ${res.restoredCount} bản ghi`, 'success');
          await refreshAll();
        } else if (!res.canceled) {
          showToast(res.error || 'Phục hồi thất bại', 'error');
        }
      },
    });
  };

  const handleSyncOmniRoute = async () => {
    if (syncRequestState.current) return;
    syncRequestState.current = true;
    setSyncingOmniRoute(true);
    showToast('Đang đồng bộ danh sách Anca, Cockpit và OmniRoute...', 'info');
    try {
      const result = await window.electronAPI.syncAccountSources();
      setAccountSyncReport(result);
      setOmniRouteLoginRequest(previous => {
        if (!previous || !result.omniRouteLogin.available || result.omniRouteLogin.missing.some(account =>
          account.provider === previous.provider && account.email === previous.email)) return previous;
        return null;
      });
      await refreshAll();
      const completedSources = Number(result.omniRoute.success) + Number(result.cockpit.success);
      const syncMessage = result.success ? 'Đã đồng bộ danh sách từ cả hai nguồn.' : completedSources > 0 ? 'Đã nhập danh sách; xem các nick còn thiếu hoặc nguồn chưa đọc được.' : 'Chưa đồng bộ được nguồn nào; xem chi tiết lỗi.';
      showToast(syncMessage, completedSources === 0 ? 'error' : result.success && result.warnings.length === 0 ? 'success' : 'info');
    } catch (error: unknown) {
      showToast(`Lỗi đồng bộ tài khoản: ${error instanceof Error ? error.message : 'Không kết nối được dịch vụ đồng bộ.'}`, 'error');
    } finally {
      syncRequestState.current = false;
      setSyncingOmniRoute(false);
    }
  };

  const handleOpenCockpit = async (account?: AccountSyncReport['cockpitLogin']['missing'][number]) => {
    try {
      const result = await window.electronAPI.openCockpitTools();
      if (!result.success) showToast(result.error || 'Không mở được Cockpit Tools.', 'error');
      else if (account) showToast(`Trong Cockpit, chọn ${account.provider === 'codex' ? 'Codex' : 'Antigravity'} và đăng nhập riêng ${account.email}, sau đó quay lại đồng bộ.`, 'info');
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Không mở được Cockpit Tools.', 'error');
    }
  };

  // ===== Render =====
  return (
    <div className="h-screen flex overflow-hidden bg-canvas-bg text-slate-200 font-sans">
      {/* Sidebar Navigation */}
      <Sidebar
        activeTab={activeTab}
        onTabChange={navigateToTab}
        counts={{
          chatgpt: chatgptAccounts.filter((a) => !a.is_archived).length,
          antigravity: antigravityAccounts.filter((a) => !a.is_archived).length,
          cards: cards.filter((c) => c.status === 'ACTIVE').length,
        }}
        onOpenAiSettings={() => setAiSettingsOpen(true)}
        onExport={handleExport}
        onImport={handleImport}
        onSyncOmniRoute={handleSyncOmniRoute}
        isSyncingOmniRoute={syncingOmniRoute}
        onOpenCockpitTools={handleOpenCockpit}
        appVersion={appVersion}
        currentAiModel={currentAiModel}
      />

      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header toolbar with drag region, Polling state indicator, and window controls */}
        <div
          className={`h-9 shrink-0 flex items-center justify-between px-3 ${
            aiSettingsOpen || modal !== null || confirmModal?.isOpen || accountSyncReport !== null ? '' : 'app-region-drag'
          } bg-canvas-bg border-b border-canvas-borderSubtle/40`}
          onDoubleClick={() => window.electronAPI?.toggleMaximizeWindow?.()}
        >
          <div className="flex items-center space-x-2 text-xs app-region-no-drag">
            <button
              onClick={handleTogglePolling}
              title={`Kiểm tra trạng thái, phiên đăng nhập và gói của ChatGPT/Antigravity qua Cockpit mỗi 60 giây khi cửa sổ đang hiển thị. Bấm để ${pollingEnabled ? 'tắt' : 'bật'}. ${lastHealthCheckNote}`}
              className={`flex items-center space-x-1.5 px-2 py-0.5 rounded text-[11px] font-medium transition-colors border ${
                pollingEnabled
                  ? 'bg-emerald-950/40 text-emerald-400 border-emerald-800/50 hover:bg-emerald-900/50'
                  : 'bg-slate-800/60 text-slate-400 border-slate-700/60 hover:bg-slate-700/60'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${pollingEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
              <span>{pollingEnabled ? 'Trạng thái qua Cockpit: 60s' : 'Trạng thái qua Cockpit: Tắt'}</span>
            </button>
            {lastQuotaPollTime && (
              <span className="text-[10px] text-slate-500 hidden sm:inline">
                (Lần kiểm tra: {new Date(lastQuotaPollTime).toLocaleTimeString('vi-VN')})
                {lastHealthCheckNote && <span className="ml-2 text-amber-400">{lastHealthCheckNote}</span>}
              </span>
            )}
          </div>
          <WindowControls />
        </div>

        {/* Main Content */}
        <main className="flex-1 overflow-hidden bg-canvas-bg">
          {/* OmniRouteTab luôn được mount để giữ nguyên webview và trang đã duyệt; chỉ ẩn/hiện bằng CSS */}
          <div className={activeTab === 'omniroute' ? 'h-full' : 'hidden'}>
            <OmniRouteTab isActive={activeTab === 'omniroute'} loginRequest={omniRouteLoginRequest} />
          </div>

            <div className={activeTab !== 'omniroute' ? 'h-full overflow-auto' : 'hidden'}>
              <div key={activeTab} className="p-5 max-w-[1600px] mx-auto w-full animate-tab-enter">
                {globalLoading ? (
                  <div className="py-24 text-center text-slate-500 text-xs">Đang tải dữ liệu hệ thống...</div>
                ) : (
                  <>
                    {activeTab === 'dashboard' && (
                      <DashboardTab
                        summary={summary}
                        expiringAccounts={expiringAccounts}
                        cards={cards}
                        onNavigate={navigateToTab}
                      />
                    )}

                    {activeTab === 'chatgpt' && (
                      <ChatGPTTab
                        accounts={chatgptAccounts}
                        loading={globalLoading}
                        checkingId={checkingId}
                        onRefresh={refreshAll}
                        onEditAccount={(acc) => setModal({ type: 'EDIT_CHATGPT', account: acc })}
                        onDeleteAccount={handleDeleteChatGPT}
                        onArchiveAccount={handleArchiveChatGPT}
                        onRestoreAccount={handleRestoreChatGPT}
                        onChangeEmail={(acc) => setModal({ type: 'CHANGE_EMAIL', account: acc })}
                        onLinkCard={(acc) => setModal({ type: 'CONFIRM_LINK', accountId: acc.id })}
                        onStatusChange={handleStatusChangeChatGPT}
                        onAddClick={() => setModal({ type: 'ADD_CHATGPT' })}
                        onChangeEmailSelect={() => setModal({ type: 'CHANGE_EMAIL_SELECT' })}
                        onCheckTrial={handleCheckTrial}
                        onBulkCheckOmni={handleBulkCheckChatGPTOmni}
                        onSyncExpiry={handleSyncCockpitExpiry}
                        syncingExpiry={syncingExpiry}
                        onCheckAccount={handleCheckChatGPTOmni}
                      />
                    )}

                    {activeTab === 'antigravity' && (
                      <AntigravityTab
                        accounts={antigravityAccounts}
                        chatgptAccounts={chatgptAccounts}
                        loading={globalLoading}
                        checkingId={checkingId}
                        onRefresh={refreshAll}
                        onEditAccount={(acc) => setModal({ type: 'EDIT_ANTIGRAVITY', account: acc })}
                        onDeleteAccount={handleDeleteAntigravity}
                        onArchiveAccount={handleArchiveAntigravity}
                        onRestoreAccount={handleRestoreAntigravity}
                        onAddClick={() => setModal({ type: 'ADD_ANTIGRAVITY' })}
                        onBulkAddClick={() => setModal({ type: 'BULK_ADD_ANTIGRAVITY' })}
                        onCheckAccount={handleOpenCheck}
                        onBulkCheck={handleBulkCheck}
                        onAutoCheckAccount={handleAutoCheck}
                        onBulkAutoCheck={handleBulkAutoCheck}
                        onToggleUsedForChatGPT={handleToggleAntigravityUsedForChatGPT}
                      />
                    )}

                    {activeTab === 'cards' && (
                      <CardsTab
                        cards={cards}
                        loading={globalLoading}
                        vaultStatus={cardVaultStatus}
                        onRefresh={refreshAll}
                        onEditCard={(card) => setModal({ type: 'EDIT_CARD', card })}
                        onDeleteCard={handleDeleteCard}
                        onStatusChange={handleStatusChangeCard}
                        onAddClick={() => setModal({ type: 'ADD_CARD' })}
                        onRecommendClick={() => setModal({ type: 'RECOMMEND' })}
                        onConfirmLinkClick={() => setModal({ type: 'CONFIRM_LINK' })}
                        onSetupVaultClick={() => setCardVaultModal({ type: 'SETUP_PASSKEY' })}
                        onManageVaultClick={() => setCardVaultModal({ type: 'MANAGE_VAULT' })}
                        onStoreCardPanClick={(card) => setCardVaultModal({ type: 'STORE_PAN', card })}
                        onRevealCardPanClick={(card) => setCardVaultModal({ type: 'REVEAL_PAN', card })}
                        onCopyCardPanClick={(card) => setCardVaultModal({ type: 'COPY_PAN', card })}
                      />
                    )}

                    {activeTab === 'omo-hybrid' && (
                      <HybridTabBoundary><React.Suspense fallback={<p className="p-3 text-xs text-slate-400">Đang mở Hybrid OmO…</p>}><OmoHybridTab /></React.Suspense></HybridTabBoundary>
                    )}

                    {activeTab === 'logs' && (
                      <ActivityLogsTab
                        logs={logs}
                        loading={globalLoading}
                        onRefresh={refreshAll}
                        onClear={async () => {
                          await window.electronAPI.clearActivityLogs();
                          await refreshAll();
                        }}
                      />
                    )}

                    <div className={activeTab === 'quota' ? 'block h-full' : 'hidden'}>
                      <QuotaTab isActive={activeTab === 'quota'} chatgptAccounts={chatgptAccounts} initialQuotaSource={initialQuotaSource} />
                    </div>
                  </>
                )}
              </div>
            </div>
        </main>
      </div>

      {/* ===== All Modals ===== */}
      {accountSyncReport && <AccountSyncResultModal report={accountSyncReport} onClose={() => setAccountSyncReport(null)} onOpenCockpit={handleOpenCockpit} onOpenCockpitLogin={handleOpenCockpit} onOpenOmniRoute={account => {
        // Keep request IDs increasing after completed login instructions are cleared.
        omniRouteLoginSequence.current += 1;
        setOmniRouteLoginRequest({ id: omniRouteLoginSequence.current, provider: account.provider, email: account.email });
        setAccountSyncReport(null);
        navigateToTab('omniroute');
      }} />}
      <AddChatGPTModal
        isOpen={modal?.type === 'ADD_CHATGPT'}
        onClose={() => setModal(null)}
        onSubmit={handleAddChatGPTBulk}
      />

      <AddAntigravityModal
        isOpen={modal?.type === 'ADD_ANTIGRAVITY'}
        onClose={() => setModal(null)}
        onSubmit={handleAddAntigravity}
      />

      <BulkAddAntigravityModal
        isOpen={modal?.type === 'BULK_ADD_ANTIGRAVITY'}
        onClose={() => setModal(null)}
        onSubmit={handleAddAntigravityBulk}
      />

      <AddCardModal
        isOpen={modal?.type === 'ADD_CARD'}
        vaultStatus={cardVaultStatus}
        onClose={() => setModal(null)}
        onSubmit={handleAddCard}
        onSubmitWithSecret={handleAddCardWithSecret}
      />

      <RecommendCardModal
        isOpen={modal?.type === 'RECOMMEND'}
        onClose={() => setModal(null)}
        onGoToConfirmLink={(card) => setModal({ type: 'CONFIRM_LINK', cardId: card.id })}
      />

      <ConfirmLinkModal
        isOpen={modal?.type === 'CONFIRM_LINK'}
        onClose={() => setModal(null)}
        accounts={chatgptAccounts}
        cards={cards}
        initialAccountId={modal?.type === 'CONFIRM_LINK' ? modal.accountId : null}
        initialCardId={modal?.type === 'CONFIRM_LINK' ? modal.cardId : null}
        onSubmit={handleConfirmLink}
      />

      <ChangeEmailModal
        isOpen={modal?.type === 'CHANGE_EMAIL' || modal?.type === 'CHANGE_EMAIL_SELECT'}
        onClose={() => setModal(null)}
        account={modal?.type === 'CHANGE_EMAIL' ? modal.account : null}
        accounts={chatgptAccounts}
        antigravityAccounts={antigravityAccounts}
        onSubmit={handleChangeEmail}
      />

      <EditChatGPTModal
        isOpen={modal?.type === 'EDIT_CHATGPT'}
        onClose={() => setModal(null)}
        account={modal?.type === 'EDIT_CHATGPT' ? modal.account : null}
        onSubmit={handleUpdateChatGPT}
      />

      <EditAntigravityModal
        isOpen={modal?.type === 'EDIT_ANTIGRAVITY'}
        onClose={() => setModal(null)}
        account={modal?.type === 'EDIT_ANTIGRAVITY' ? modal.account : null}
        onSubmit={handleUpdateAntigravity}
      />

      <EditCardModal
        isOpen={modal?.type === 'EDIT_CARD'}
        onClose={() => setModal(null)}
        card={modal?.type === 'EDIT_CARD' ? modal.card : null}
        onSubmit={handleUpdateCard}
      />

      <CheckResultModal
        isOpen={modal?.type === 'CHECK_RESULT'}
        onClose={() => setModal(null)}
        account={modal?.type === 'CHECK_RESULT' ? modal.account : null}
        onSubmit={handleSaveCheckResult}
      />

      <ConfirmModal
        isOpen={Boolean(confirmModal?.isOpen)}
        onClose={() => setConfirmModal(null)}
        title={confirmModal?.title}
        message={confirmModal?.message || ''}
        confirmText={confirmModal?.confirmText}
        confirmType={confirmModal?.confirmType}
        onConfirm={() => confirmModal?.onConfirm()}
      />

      <CardVaultModals
        mode={cardVaultModal}
        vaultStatus={cardVaultStatus}
        onClose={() => setCardVaultModal(null)}
        onSuccess={refreshAll}
      />

      {aiSettingsOpen && (
        <React.Suspense fallback={null}>
          <AiSettingsDialog
            onClose={() => {
              setAiSettingsOpen(false);
              window.electronAPI.inspectAncaAi?.().then(inspect => {
                if (inspect?.config?.model) setCurrentAiModel(inspect.config.model);
              }).catch(() => {});
            }}
          />
        </React.Suspense>
      )}
      <PhoneApprovalWatcher />
      <OmniRouteStartupNotice />
    </div>
  );
};

export const App: React.FC = () => (
  <ToastProvider>
    <AppContent />
  </ToastProvider>
);

export default App;
