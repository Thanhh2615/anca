import type { AppDatabase } from './database';
import { QuotaAccount, QuotaSnapshot, QuotaProvider } from '../shared/types';
import { checkAccountQuota } from './quota-checker';

type QuotaRepository = Pick<AppDatabase, 'getQuotaAccountById' | 'updateQuotaResult'> &
  Partial<Pick<AppDatabase, 'checkCodexQuotaAccount' | 'runQuotaSweep'>>;
type PendingQuotaCheck = { account: QuotaAccount; operation: Promise<QuotaSnapshot>; alert: { notify: boolean } };
const pendingQuotaChecks = new WeakMap<QuotaRepository, Map<number, PendingQuotaCheck>>();

export async function checkAllStoredQuotaAccounts(
  repository: QuotaRepository & Pick<AppDatabase, 'getQuotaAccounts'>,
  onAuthenticationRequired: (id: number) => void,
  provider?: QuotaProvider,
  notify = false,
): Promise<{ success: number; failed: number }> {
  const executeSweep = async (): Promise<{ success: number; failed: number }> => {
    const progress = { success: 0, failed: 0, offset: 0 };
    while (true) {
      const accounts = repository.getQuotaAccounts(provider, { limit: 50, offset: progress.offset });
      for (const account of accounts) {
        const snapshot = await checkStoredQuotaAccount(account, repository, onAuthenticationRequired, undefined, notify).catch(() => null);
        if (snapshot?.status === 'OK' || snapshot?.status === 'EXHAUSTED') progress.success++;
        else progress.failed++;
      }
      if (accounts.length < 50) return { success: progress.success, failed: progress.failed };
      progress.offset += accounts.length;
    }
  };
  return typeof repository.runQuotaSweep === 'function'
    ? repository.runQuotaSweep(executeSweep)
    : executeSweep();
}

function hasSameQuotaSession(left: QuotaAccount, right: QuotaAccount): boolean {
  return left.cookie === right.cookie && left.apiKey === right.apiKey && left.endpoint === right.endpoint &&
    left.provider === right.provider && left.workspaceId === right.workspaceId && left.omniConnectionId === right.omniConnectionId;
}

export async function checkStoredQuotaAccount(
  account: QuotaAccount,
  repository: QuotaRepository,
  onAuthenticationRequired: (id: number) => void,
  checkQuota: (account: QuotaAccount) => Promise<QuotaSnapshot> = checkAccountQuota,
  notify = false,
): Promise<QuotaSnapshot> {
  const pending = pendingQuotaChecks.get(repository) ?? new Map<number, PendingQuotaCheck>();
  pendingQuotaChecks.set(repository, pending);
  const existing = pending.get(account.id);
  if (existing && hasSameQuotaSession(existing.account, account)) {
    if (!notify) existing.alert.notify = false;
    return existing.operation;
  }
  const alert = { notify };
  const operation = runStoredQuotaCheck(account, repository, onAuthenticationRequired, checkQuota, alert).finally(() => {
    if (pending.get(account.id)?.operation === operation) pending.delete(account.id);
  });
  pending.set(account.id, { account: { ...account }, operation, alert });
  return operation;
}

async function runStoredQuotaCheck(
  account: QuotaAccount,
  repository: QuotaRepository,
  onAuthenticationRequired: (id: number) => void,
  checkQuota: (account: QuotaAccount) => Promise<QuotaSnapshot>,
  alert: { notify: boolean },
): Promise<QuotaSnapshot> {
  const snapshot = account.provider === 'codex' && repository.checkCodexQuotaAccount ? await repository.checkCodexQuotaAccount(account) : await checkQuota(account);
  const current = repository.getQuotaAccountById(account.id);
  if (!current || !hasSameQuotaSession(current, account)) {
    return { checkedAt: Date.now(), status: 'UNKNOWN', errorMessage: 'Phiên vừa được cập nhật. Kết quả check cũ đã được bỏ qua.' };
  }
  if (snapshot.authRequired) onAuthenticationRequired(account.id);
  repository.updateQuotaResult(account.id, snapshot.status, JSON.stringify(snapshot), alert.notify);
  return snapshot;
}
