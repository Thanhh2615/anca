import {
  AccountStatus,
  AntigravityAccount,
  ChangeEmailInput,
  ChatGPTAccount,
  CreateAntigravityInput,
  CreateChatGPTInput,
} from '../../shared/types';
import { useToast } from '../components/Toast';

interface AccountActionOptions {
  refreshAll: () => Promise<void>;
  chatgptAccounts: ChatGPTAccount[];
}

export function useAccountActions({ refreshAll, chatgptAccounts }: AccountActionOptions) {
  const { showToast } = useToast();

  const handleAddChatGPTBulk = async (items: CreateChatGPTInput[]) => {
    const res = await window.electronAPI.createChatGPTAccountsBulk(items);
    await refreshAll();
    showToast(`Đã thêm ${res.count} tài khoản ChatGPT`, 'success');
  };

  const handleAddAntigravity = async (data: CreateAntigravityInput) => {
    await window.electronAPI.createAntigravityAccount(data);
    await refreshAll();
    showToast('Đã thêm nick Antigravity', 'success');
  };

  const handleAddAntigravityBulk = async (items: CreateAntigravityInput[]) => {
    const res = await window.electronAPI.createAntigravityAccountsBulk(items);
    await refreshAll();
    showToast(`Đã thêm ${res.count} nick Antigravity`, 'success');
  };

  const handleUpdateChatGPT = async (id: number, data: Partial<ChatGPTAccount>) => {
    await window.electronAPI.updateChatGPTAccount(id, data);
    await refreshAll();
    showToast('Đã cập nhật tài khoản ChatGPT', 'success');
  };

  const handleUpdateAntigravity = async (id: number, data: Partial<AntigravityAccount>) => {
    await window.electronAPI.updateAntigravityAccount(id, data);
    await refreshAll();
    showToast('Đã cập nhật nick Antigravity', 'success');
  };

  const handleArchiveChatGPT = async (id: number) => {
    await window.electronAPI.archiveChatGPTAccount(id);
    await refreshAll();
    showToast('Đã chuyển tài khoản ChatGPT vào kho', 'info');
  };

  const handleRestoreChatGPT = async (id: number) => {
    await window.electronAPI.restoreChatGPTAccount(id);
    await refreshAll();
    showToast('Đã khôi phục tài khoản ChatGPT về danh sách sử dụng', 'success');
  };

  const handleArchiveAntigravity = async (id: number) => {
    await window.electronAPI.archiveAntigravityAccount(id);
    await refreshAll();
    showToast('Đã chuyển nick Antigravity vào kho', 'info');
  };

  const handleRestoreAntigravity = async (id: number) => {
    await window.electronAPI.restoreAntigravityAccount(id);
    await refreshAll();
    showToast('Đã khôi phục nick Antigravity về danh sách sử dụng', 'success');
  };

  const handleToggleAntigravityUsedForChatGPT = async (acc: AntigravityAccount) => {
    const isCurrentlyUsed =
      Boolean(acc.is_used_for_chatgpt) ||
      chatgptAccounts.some(
        (cg) =>
          cg.is_email_changed === 1 &&
          cg.current_email.trim().toLowerCase() === acc.google_email.trim().toLowerCase()
      );
    const nextVal = isCurrentlyUsed ? 0 : 1;
    await window.electronAPI.updateAntigravityAccount(acc.id, { is_used_for_chatgpt: nextVal });
    await refreshAll();
    showToast(
      nextVal === 1
        ? `Đã đánh dấu "${acc.google_email}" dùng cho ChatGPT`
        : `Đã bỏ đánh dấu "${acc.google_email}"`,
      'info'
    );
  };

  const handleChangeEmail = async (input: ChangeEmailInput) => {
    await window.electronAPI.changeChatGPTEmail(input);
    await refreshAll();
    showToast('Đã đổi email tài khoản', 'success');
  };

  const handleStatusChangeChatGPT = async (id: number, status: AccountStatus) => {
    await window.electronAPI.updateChatGPTAccount(id, { status });
    await refreshAll();
  };

  return {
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
  };
}
