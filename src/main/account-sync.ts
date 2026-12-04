import type { AppDatabase } from './database';
import { enrichCockpitAccountsWithHealth, readCockpitAccounts } from './cockpit-client';
import type { AccountSyncReport, CockpitInventoryAccount, OmniRouteSyncResult } from '../shared/types';
import { buildAccountLoginPlans, cockpitInventoryAccountSchema } from '../shared/account-inventory';
import type { AccountLoginPlan } from '../shared/account-inventory';
import type { OmniConnection } from './omniroute-client';
import { z } from 'zod';

function failedSource(error: string): OmniRouteSyncResult {
  return { success: false, error, antigravityCount: 0, codexCount: 0, totalAntigravityFound: 0, totalCodexFound: 0 };
}

type AccountSyncDatabase = Pick<AppDatabase, 'syncFromOmniRoute' | 'syncCockpitInventory' | 'syncCodexQuotaAccounts'>;

interface CockpitInventorySyncResult {
  result: OmniRouteSyncResult;
  warnings: string[];
  codexReadable: boolean;
  inventoryComplete: boolean;
  accounts: CockpitInventoryAccount[];
}

function unavailableLoginPlan(target: string): AccountLoginPlan {
  return { available: false, existing: 0, missing: [],
    warnings: [`Chưa đối chiếu được tài khoản cần đăng nhập tại ${target}. Danh sách đọc được trong Anca vẫn được giữ lại.`] };
}

export function createCockpitInventorySyncService(
  database: Pick<AppDatabase, 'syncCockpitInventory'>,
  readCockpit = readCockpitAccounts,
  cockpitRoot?: string,
): (options?: { forceLog?: boolean }) => Promise<CockpitInventorySyncResult> {
  const state: { pending: Promise<CockpitInventorySyncResult> | null; dirty: boolean } = { pending: null, dirty: false };
  const readLatest = async (options?: { forceLog?: boolean }): Promise<CockpitInventorySyncResult> => {
    state.dirty = false;
    const snapshot = await readCockpit().catch((error: unknown) => {
      if (state.dirty) return null;
      throw error;
    });
    // A source change during I/O invalidates this snapshot before it can overwrite newer dates.
    if (!snapshot || state.dirty) return readLatest(options);
    const accounts = z.array(cockpitInventoryAccountSchema).max(2000).parse(snapshot.accounts);
    const shouldEnrich = Boolean(cockpitRoot) || readCockpit === readCockpitAccounts;
    const healthResults = shouldEnrich
      ? await enrichCockpitAccountsWithHealth(accounts, cockpitRoot).catch(() => [])
      : [];
    if (state.dirty) return readLatest(options);
    return { result: database.syncCockpitInventory(accounts, { ...options, healthResults }), warnings: snapshot.warnings,
      codexReadable: snapshot.codexReadable !== false, inventoryComplete: snapshot.inventoryComplete !== false, accounts };
  };
  return (options?: { forceLog?: boolean }) => {
    if (state.pending) { state.dirty = true; return state.pending; }
    state.pending = readLatest(options).finally(() => { state.pending = null; });
    return state.pending;
  };
}

async function synchronizeAccountSources(database: AccountSyncDatabase, synchronizeCockpit: () => Promise<CockpitInventorySyncResult>,
  readOmniConnections: () => Promise<OmniConnection[]>): Promise<AccountSyncReport> {
  const warnings: string[] = [];
  const [snapshot, omniRoute] = await Promise.all([
    synchronizeCockpit().catch(() => null),
    database.syncFromOmniRoute().catch(() => failedSource('Không đọc được danh sách OmniRoute.')),
  ]);
  const cockpit = snapshot?.result ?? failedSource('Không đọc được danh sách Cockpit. Kiểm tra cài đặt hoặc dữ liệu Cockpit.');
  if (snapshot) warnings.push(...snapshot.warnings);
  const unavailablePlans = () => ({ omniRouteLogin: unavailableLoginPlan('OmniRoute'), cockpitLogin: unavailableLoginPlan('Cockpit') });
  const { omniRouteLogin, cockpitLogin } = snapshot?.result.success && snapshot.inventoryComplete && omniRoute.success
    ? await readOmniConnections().then(rows => buildAccountLoginPlans(snapshot.accounts, rows)).catch(unavailablePlans) : unavailablePlans();
  warnings.push(...omniRouteLogin.warnings, ...cockpitLogin.warnings);
  if (cockpit.success || omniRoute.success) {
    const quota = await database.syncCodexQuotaAccounts().catch(() => ({ success: false, count: 0 }));
    if (!quota.success) warnings.push('Chưa cập nhật được quota Codex; danh sách đã nhập được giữ lại.');
  }
  return { success: omniRoute.success && cockpit.success && omniRouteLogin.available && cockpitLogin.available
      && omniRouteLogin.missing.length === 0 && cockpitLogin.missing.length === 0,
    checkedAt: new Date().toISOString(), omniRoute, cockpit, omniRouteLogin, cockpitLogin, warnings: [...new Set(warnings)] };
}

export function createAccountSyncService(database: AccountSyncDatabase, readCockpit = readCockpitAccounts,
  synchronizeCockpit = createCockpitInventorySyncService(database, readCockpit),
  readOmniConnections: () => Promise<OmniConnection[]> = async () => { throw new Error('OmniRoute inventory access unavailable'); }): () => Promise<AccountSyncReport> {
  const state: { pending: Promise<AccountSyncReport> | null } = { pending: null };
  return () => {
    if (state.pending) return state.pending;
    state.pending = synchronizeAccountSources(database, synchronizeCockpit, readOmniConnections).finally(() => { state.pending = null; });
    return state.pending;
  };
}
