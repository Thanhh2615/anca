import { z } from 'zod';

export const cockpitInventoryAccountSchema = z.object({
  provider: z.enum(['codex', 'antigravity']),
  id: z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/),
  email: z.email().max(254).transform(value => value.toLowerCase()),
  plan: z.string().max(200).nullable(),
  subscriptionEndDate: z.iso.date().nullable().optional(),
});

export function selectCockpitInventoryAccounts(accounts: z.infer<typeof cockpitInventoryAccountSchema>[]) {
  const grouped = new Map<string, z.infer<typeof cockpitInventoryAccountSchema>[]>();
  for (const account of accounts) {
    const key = `${account.provider}:${account.id}`;
    grouped.set(key, [...grouped.get(key) ?? [], account]);
  }
  const groups = [...grouped.values()];
  return {
    accounts: groups.filter(rows => rows.every(row => JSON.stringify(row) === JSON.stringify(rows[0]))).map(rows => rows[0]),
    conflicts: groups.filter(rows => rows.some(row => JSON.stringify(row) !== JSON.stringify(rows[0]))).length,
  };
}

export interface AccountLoginPlan {
  available: boolean;
  existing: number;
  missing: z.infer<typeof cockpitInventoryAccountSchema>[];
  warnings: string[];
}

function buildAccountLoginPlan(accounts: AccountLoginPlan['missing'], existing: AccountLoginPlan['missing'], source: string, target: string): AccountLoginPlan {
  const uniqueAccounts = [...new Map(accounts.map(account => [`${account.provider}:${account.email}`, account])).values()];
  const existingIdentities = new Set(existing.map(account => `${account.provider}:${account.email}`));
  // Existing records are left alone even when disabled or awaiting reauthentication.
  const missing = uniqueAccounts.filter(account => !existingIdentities.has(`${account.provider}:${account.email}`));
  return { available: true, existing: uniqueAccounts.length - missing.length, missing, warnings: missing.length > 0
    ? [`${missing.length} tài khoản ${source} chưa có trong ${target}. Đăng nhập OAuth riêng tại ${target} rồi bấm đồng bộ lại.`] : [] };
}

export function buildAccountLoginPlans(input: unknown, connections: { id: string; provider: string; email: string | null; name?: string | null; authType?: string }[]) {
  const selection = selectCockpitInventoryAccounts(z.array(cockpitInventoryAccountSchema).max(2000).parse(input));
  if (selection.conflicts > 0) throw new Error('Conflicting Cockpit account identities');
  // Project metadata explicitly; provider-specific fields and credentials never enter the report.
  const omniCandidates = connections.flatMap(connection => {
    if (connection.authType?.trim().toLowerCase() === 'apikey') return [];
    const provider = connection.provider.trim().toLowerCase().replace(/^agy$/, 'antigravity');
    if (provider !== 'codex' && provider !== 'antigravity') return [];
    return [{ provider, id: connection.id, email: (connection.email || connection.name || '').trim().toLowerCase(), plan: null }];
  });
  const omniAccounts = z.array(cockpitInventoryAccountSchema).max(1000).parse(omniCandidates);
  return {
    omniRouteLogin: buildAccountLoginPlan(selection.accounts, omniAccounts, 'Cockpit', 'OmniRoute'),
    cockpitLogin: buildAccountLoginPlan(omniAccounts, selection.accounts, 'OmniRoute', 'Cockpit'),
  };
}
