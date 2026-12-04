import type { AccountSource } from './types';

const accountSourceLabels: Record<AccountSource, string> = {
  MANUAL: 'Thủ công',
  OMNIROUTE: 'OmniRoute',
  COCKPIT: 'Cockpit',
  OMNIROUTE_COCKPIT: 'OmniRoute + Cockpit',
};

export const formatAccountSource = (source: AccountSource): string => accountSourceLabels[source];

export const matchesAccountSource = (source: AccountSource, filter: string): boolean => {
  if (filter === 'ALL' || source === filter) return true;
  return source === 'OMNIROUTE_COCKPIT' && (filter === 'OMNIROUTE' || filter === 'COCKPIT');
};
