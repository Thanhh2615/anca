import { Database } from 'sql.js';
import { AntigravityAccount, BankCard, ChatGPTAccount } from '../../shared/types';

export interface ReadModelContext {
  getDb(): Database | null;
  getCards(filter?: { search?: string; status?: string }): BankCard[];
  getChatGPTAccounts(filter?: {
    search?: string;
    status?: string;
    isEmailChanged?: boolean;
    archived?: boolean;
  }): ChatGPTAccount[];
  getAntigravityAccounts(filter?: {
    search?: string;
    verificationStatus?: string;
    archived?: boolean;
  }): AntigravityAccount[];
}

export interface ChatGPTRepositoryContext {
  getDb(): Database | null;
  protectCredential(value: string | null | undefined): string | null;
  decryptCredential(value: string | null): string | null;
  parseChatGPTAccountRow(row: unknown): ChatGPTAccount;
  save(): void;
  addLog(
    actionType: string,
    entityType: 'CHATGPT',
    entityId: number | null,
    description: string,
    details?: unknown
  ): void;
  syncCodexQuotaAccounts(): Promise<unknown>;
}

export interface AntigravityRepositoryContext {
  getDb(): Database | null;
  protectCredential(value: string | null | undefined): string | null;
  decryptCredential(value: string | null): string | null;
  parseAntigravityAccountRow(row: unknown): AntigravityAccount;
  save(): void;
  addLog(
    actionType: string,
    entityType: 'ANTIGRAVITY',
    entityId: number | null,
    description: string,
    details?: unknown
  ): void;
}

export interface QuotaStoreContext {
  getDb(): Database | null;
  protectCredential(value: string | null | undefined): string | null;
  decryptCredential(value: string | null): string | null;
  save(): void;
  saveQuotaResult?(): void;
  runInSaveBatch<T>(fn: () => T): T;
  addLog(
    actionType: string,
    entityType: 'SYSTEM',
    entityId: number | null,
    description: string,
    details?: unknown
  ): void;
}

