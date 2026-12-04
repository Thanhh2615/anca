import { IPC_CHANNELS } from '../../shared/ipc-events';
import type { AppDatabase } from '../database';
import type { GuardedHandle } from './types';
import type { BankCard, ConfirmLinkCardInput, CreateCardInput } from '../../shared/types';

export function registerCardHandlers(handle: GuardedHandle, db: AppDatabase): void {
  // Cards
  handle(
    IPC_CHANNELS.GET_CARDS,
    async (_, filter?: { search?: string; status?: string }) => {
      return db.getCards(filter);
    }
  );

  handle(IPC_CHANNELS.CREATE_CARD, async (_, data: CreateCardInput) => {
    return db.createCard(data);
  });

  handle(
    IPC_CHANNELS.UPDATE_CARD,
    async (_, id: number, data: Partial<BankCard>) => {
      return db.updateCard(id, data);
    }
  );

  handle(IPC_CHANNELS.DELETE_CARD, async (_, id: number) => {
    return db.deleteCard(id);
  });

  handle(IPC_CHANNELS.RECOMMEND_CARD, async () => {
    return db.recommendCard();
  });

  handle(
    IPC_CHANNELS.CONFIRM_LINK_CARD,
    async (_, input: ConfirmLinkCardInput) => {
      return db.confirmLinkCard(input);
    }
  );
}
