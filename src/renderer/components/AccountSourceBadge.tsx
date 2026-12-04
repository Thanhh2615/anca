import { Radio } from 'lucide-react';
import type { AccountSource } from '../../shared/types';
import { formatAccountSource } from '../../shared/account-sources';

export function AccountSourceBadge({ source, syncedAt }: { source: AccountSource; syncedAt?: string | null }) {
  const sourceLabel = formatAccountSource(source);
  const sourceTitle = source === 'MANUAL' ? 'Thêm thủ công' : `Nguồn danh sách: ${sourceLabel}${syncedAt ? ` · Nhập gần nhất: ${new Date(syncedAt).toLocaleString('vi-VN')}` : ''}`;
  return <span title={sourceTitle} className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium border cursor-help ${source === 'MANUAL' ? 'bg-slate-800/80 border-slate-700 text-slate-400' : 'bg-cyan-950/60 border-cyan-500/30 text-cyan-300'}`}>
    {source !== 'MANUAL' && <Radio className="w-2.5 h-2.5 shrink-0" />}
    <span>{sourceLabel}</span>
  </span>;
}
