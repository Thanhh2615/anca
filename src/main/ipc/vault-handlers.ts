import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { BrowserWindow, Dialog } from 'electron';
import type { CardVaultService } from '../card-vault';
import type { PhoneApprovalService } from '../phone-approval';
import type { GuardedHandle } from './types';
import type {
  CopyCardNumberInput,
  CreateCardWithSecretInput,
  CreatePortableRecoveryContainerInput,
  DeleteProtectedCardInput,
  RestoreVaultFromRecoveryContainerInput,
  RevealCardNumberInput,
  StoreCardSecretInput,
  VerifyPortableRecoveryContainerInput,
} from '../../shared/card-vault';

export interface VaultDeps {
  mainWindow: BrowserWindow;
  cardVault: CardVaultService;
  phoneApproval?: PhoneApprovalService;
  dialog: Dialog;
}

export function registerVaultHandlers(handle: GuardedHandle, deps: VaultDeps): void {
  const { mainWindow, cardVault, phoneApproval, dialog } = deps;

  // Card Vault Passkey Security
  handle(IPC_CHANNELS.CARD_VAULT_GET_STATUS, async () => {
    return cardVault.getStatus();
  });




  handle(IPC_CHANNELS.CARD_VAULT_STORE_NUMBER, async (_, input: StoreCardSecretInput) => {
    return cardVault.storeCardNumber(input);
  });

  handle(IPC_CHANNELS.CARD_VAULT_CREATE_WITH_SECRET, async (_, input: CreateCardWithSecretInput) => {
    return cardVault.createCardWithOptionalSecret(input);
  });

  handle(IPC_CHANNELS.CARD_VAULT_REVEAL_NUMBER, async (_, input: RevealCardNumberInput) => {
    return cardVault.revealCardNumber(input);
  });

  handle(IPC_CHANNELS.CARD_VAULT_COPY_NUMBER, async (_, input: CopyCardNumberInput) => {
    return cardVault.copyCardNumber(input);
  });

  handle(IPC_CHANNELS.CARD_VAULT_DELETE_PROTECTED_CARD, async (_, input: DeleteProtectedCardInput) => {
    return cardVault.deleteProtectedCard(input);
  });





  handle(IPC_CHANNELS.CARD_VAULT_BEGIN_PHONE_PAIRING, async () => {
    const result = cardVault.beginPhoneSetup();
    if (!result.success) throw new Error(result.error.message);
    return result.data;
  });

  handle(IPC_CHANNELS.CARD_VAULT_GET_PHONE_PAIRING_STATUS, async (_, clientSessionId?: string) => {
    if (!phoneApproval) throw new Error('Phone Approval Service chưa sẵn sàng.');
    return phoneApproval.getPairingStatus(clientSessionId);
  });

  handle(IPC_CHANNELS.CARD_VAULT_GET_PHONE_CONNECTION, () => {
    if (!phoneApproval) throw new Error('Phone approval service is unavailable.');
    return phoneApproval.getConnectionStatus();
  });

  handle(IPC_CHANNELS.CARD_VAULT_CONFIRM_PHONE_CANDIDATE, async (_, candidateId: string) => {
    const result = cardVault.confirmPhoneCandidate(candidateId);
    if (!result.success) throw new Error(result.error.message);
    return true;
  });

  handle(IPC_CHANNELS.CARD_VAULT_CANCEL_PHONE_PAIRING, async () => {
    cardVault.cancelPhonePairing();
    return true;
  });

  handle(IPC_CHANNELS.CARD_VAULT_CANCEL_APPROVAL, async (_, requestId: string) => {
    if (!phoneApproval) throw new Error('Phone Approval Service chưa sẵn sàng.');
    phoneApproval.cancel(requestId);
    return true;
  });

  handle(IPC_CHANNELS.CARD_VAULT_CREATE_RECOVERY_CONTAINER, async (_, input: CreatePortableRecoveryContainerInput) => {
    let targetPath = input.targetFilePath?.trim();
    if (!targetPath) {
      const dateStr = new Date().toISOString().slice(0, 10);
      const saveSelection = await cardVault.selectRecoveryFile(() => dialog.showSaveDialog(mainWindow, {
        title: 'Lưu Portable Recovery Container (Kho thẻ)',
        defaultPath: `anca-card-vault-recovery-${dateStr}.anca-recovery.json`,
        filters: [{ name: 'Anca Recovery Container', extensions: ['json'] }],
      }));
      if (!saveSelection.success) return saveSelection;
      const saveRes = saveSelection.data;
      if (saveRes.canceled || !saveRes.filePath) {
        return {
          success: false as const,
          error: {
            code: 'VALIDATION_ERROR' as const,
            message: 'Đã hủy chọn đường dẫn lưu Portable Recovery Container.',
            traceId: 'dialog-canceled',
          },
        };
      }
      targetPath = saveRes.filePath;
    }
    return cardVault.createPortableRecoveryContainerFile({
      ...input,
      targetFilePath: targetPath,
    });
  });

  handle(IPC_CHANNELS.CARD_VAULT_VERIFY_RECOVERY_CONTAINER, async (_, input: VerifyPortableRecoveryContainerInput) => {
    return cardVault.verifyPortableRecoveryContainerFromDisk(input);
  });


  handle(IPC_CHANNELS.CARD_VAULT_RESTORE_FROM_CONTAINER, async (_, input: RestoreVaultFromRecoveryContainerInput) => {
    let targetPath = input.filePath?.trim();
    if (!targetPath) {
      const openSelection = await cardVault.selectRecoveryFile(() => dialog.showOpenDialog(mainWindow, {
        title: 'Chọn file Portable Recovery Container (.json)',
        filters: [{ name: 'Anca Recovery Container', extensions: ['json'] }],
        properties: ['openFile'],
      }));
      if (!openSelection.success) return openSelection;
      const openRes = openSelection.data;
      if (openRes.canceled || openRes.filePaths.length === 0) {
        return {
          success: false as const,
          error: {
            code: 'VALIDATION_ERROR' as const,
            message: 'Đã hủy chọn file Portable Recovery Container.',
            traceId: 'dialog-canceled',
          },
        };
      }
      targetPath = openRes.filePaths[0];
    }
    return cardVault.restoreVaultFromRecoveryContainer({
      ...input,
      filePath: targetPath,
    });
  });
}
