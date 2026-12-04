import { ChevronRight } from 'lucide-react';
import type { CockpitControlSnapshot } from '../../../shared/cockpit';
import type { TrayQuotaAccount, TrayRecentCall } from '../../../shared/tray-panel';
import { formatOmniRoutePackage, formatOmniRouteRoute } from '../../../shared/omniroute-calls';
import { formatRelativeTime } from '../../utils/timeFormat';
import { OmniRouteRequestSpeed } from '../OmniRouteRequestSpeed';
import { formatPoolPercent, formatQuotaRemaining, quotaStatuses } from './format';

export function TrayQuotaMeterMicro({
  label, remaining, capacity, percent, resetAt, title,
}: {
  label: string;
  remaining: string;
  capacity?: string;
  percent: number | null;
  resetAt?: number | null;
  title?: string;
}) {
  const color = percent === null ? 'bg-slate-500' : percent <= 0 ? 'bg-rose-400' : percent < 25 ? 'bg-amber-400' : 'bg-emerald-400';
  const resetDate = resetAt ? new Date(resetAt) : null;
  const resetLabel = resetDate && Number.isFinite(resetDate.getTime())
    ? resetDate.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
    : null;
  const hint = percent === null ? 'Chưa xác minh' : resetAt === undefined ? 'còn lại' : resetLabel ? `Reset ${resetLabel}` : 'Reset —';
  return (
    <div className="min-w-0" title={title}>
      <div className="flex min-w-0 items-baseline justify-between gap-1 leading-3">
        <span className="shrink-0 text-[9px] font-medium text-slate-400">{label}</span>
        <div className="flex min-w-0 items-baseline justify-end gap-0.5 whitespace-nowrap tabular-nums">
          <span className={`truncate text-[9px] font-medium ${percent === null ? 'text-slate-400' : 'text-slate-100'}`} title={remaining}>{remaining}</span>
          {capacity && <span className="shrink-0 text-[8px] text-slate-500">/ {capacity}</span>}
        </div>
      </div>
      <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-white/[0.08]" role="meter" aria-label={`Quota ${label} còn lại`} aria-valuenow={percent ?? 0} aria-valuetext={percent === null ? 'Chưa xác minh' : remaining} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${color}`} style={{ width: `${percent ?? 0}%` }} />
      </div>
      <div className="mt-0.5 whitespace-nowrap text-[8px] leading-[10px] text-slate-400" title={title}>{hint}</div>
    </div>
  );
}

export function TrayCockpitPoolMicro({
  pool, onOpenCockpit,
}: {
  pool: CockpitControlSnapshot['pool'] | null;
  onOpenCockpit: () => void;
}) {
  if (!pool?.configured || !pool.quota) {
    return (
      <div className="flex h-full min-w-0 flex-col items-center justify-center rounded-lg border border-dashed border-white/10 px-2 text-center text-[10px] leading-[14px] text-slate-500">
        <span>Chưa có quota Cockpit.</span>
        <button type="button" onClick={onOpenCockpit} className="mt-1 text-indigo-400 hover:text-indigo-300">Mở Cockpit <ChevronRight className="inline h-2.5 w-2.5" /></button>
      </div>
    );
  }
  const quota = pool.quota;
  const verified = !quota.stale && pool.enabled && pool.connection === 'ONLINE';
  const windows = [
    { label: '5 giờ', remaining: quota.fiveHourRemainingPercent, capacity: quota.fiveHourCapacityPercent },
    { label: 'Tuần', remaining: quota.weeklyRemainingPercent, capacity: quota.weeklyCapacityPercent },
  ];
  const freshness = !pool.enabled ? 'Đã tắt' : pool.connection !== 'ONLINE' ? 'Mất kết nối' : quota.stale ? 'Chưa xác minh' : quota.updatedAt ? formatRelativeTime(quota.updatedAt) : 'Chưa cập nhật';
  return (
    <article className="flex h-full min-h-0 min-w-0 flex-col justify-center gap-1 rounded-lg border border-[#252936] bg-[#12141a] px-2.5 py-1.5" aria-label="Quota pool Cockpit">
      <div className="grid min-w-0 grid-cols-2 gap-3">
        {windows.map((window) => {
          const valid = verified && window.remaining !== null && Number.isFinite(window.remaining) && window.capacity !== null && Number.isFinite(window.capacity) && window.capacity > 0;
          const percent = valid && window.remaining !== null && window.capacity !== null ? Math.min(100, Math.max(0, window.remaining / window.capacity * 100)) : null;
          return <TrayQuotaMeterMicro key={window.label} label={window.label} remaining={valid ? formatPoolPercent(window.remaining) : '—'} capacity={window.capacity !== null && window.capacity > 0 ? formatPoolPercent(window.capacity) : '—'} percent={percent} />;
        })}
      </div>
      <div className="flex min-w-0 items-center justify-between gap-1 border-t border-white/5 pt-1 text-[8px] leading-[10px] text-slate-500">
        <span className="shrink-0">{quota.availableAccountCount}/{quota.accountCount} sẵn sàng</span>
        <span className={`truncate ${verified ? '' : 'text-amber-400'}`} title={freshness}>{freshness}</span>
      </div>
    </article>
  );
}

export function TrayAccountQuotaMicro({
  account, onOpenQuota,
}: {
  account: TrayQuotaAccount | null;
  onOpenQuota: () => void;
}) {
  if (!account) {
    return (
      <div className="flex h-full min-w-0 flex-col items-center justify-center rounded-lg border border-dashed border-white/10 px-2 text-center text-[10px] leading-[14px] text-slate-500">
        <span>Chưa có tài khoản quota.</span>
        <button type="button" onClick={onOpenQuota} className="mt-1 text-indigo-400 hover:text-indigo-300">Mở Quota <ChevronRight className="inline h-2.5 w-2.5" /></button>
      </div>
    );
  }
  const status = quotaStatuses[account.status] ?? quotaStatuses.UNKNOWN;
  return (
    <article className="flex h-full min-h-0 min-w-0 flex-col justify-center gap-1 rounded-lg border border-[#252936] bg-[#12141a] px-2.5 py-1.5" aria-label="Quota tài khoản">
      <div className="flex min-w-0 items-center justify-between gap-1 leading-3">
        <span className="truncate text-[10px] font-semibold text-slate-100" title={account.name}>{account.name}</span>
        <span className={`shrink-0 text-[8px] ${status.color}`}>{status.label}</span>
      </div>
      {account.limits.length > 0 ? (
        <div className="grid min-w-0 grid-cols-2 gap-3">
          {account.limits.slice(0, 2).map((limit) => (
            <TrayQuotaMeterMicro
              key={limit.label}
              label={limit.label}
              remaining={formatQuotaRemaining(limit)}
              percent={account.status === 'OK' || account.status === 'EXHAUSTED' ? Math.min(100, Math.max(0, limit.remainingPercent)) : null}
              resetAt={limit.resetAt}
              title={limit.resetAt ? `Reset: ${new Date(limit.resetAt).toLocaleString('vi-VN')}` : 'Chưa có lịch reset'}
            />
          ))}
        </div>
      ) : (
        <div className="text-[9px] leading-[14px] text-slate-400">{account.status === 'ERROR' ? 'Lỗi kết nối tài khoản.' : 'Chưa có dữ liệu hạn mức.'}</div>
      )}
    </article>
  );
}

export function TrayRecentCallMicro({ call, onOpenOmniRoute }: { call: TrayRecentCall; onOpenOmniRoute: () => void }) {
  const failed = Number(call.status) >= 400;
  const packageName = formatOmniRoutePackage(call.package);
  const route = call.route.trim() || 'main';
  const tokens = call.tokens?.toLocaleString('vi-VN', { notation: call.tokens >= 1000000 ? 'compact' : 'standard', maximumFractionDigits: 1 });
  return (
    <article className="h-full min-h-0 min-w-0 rounded-lg border border-[#252936] bg-[#12141a] px-2.5 py-1.5 transition-colors hover:border-indigo-500/40 hover:bg-[#161922]" aria-label="Hoạt động OmniRoute">
      <button type="button" onClick={onOpenOmniRoute} className="flex h-full w-full min-w-0 flex-col justify-center gap-0.5 text-left focus-visible:outline focus-visible:outline-1 focus-visible:outline-indigo-400" title="Nhấp để mở OmniRoute">
        <div className="flex w-full min-w-0 items-center gap-1.5 leading-[14px]">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${failed ? 'bg-rose-400' : 'bg-emerald-400'}`} />
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-slate-100" title={call.model}>{call.model}</span>
          <span className={`shrink-0 rounded border px-1 font-mono text-[8px] leading-3 ${failed ? 'border-rose-500/20 bg-rose-500/10 text-rose-300' : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'}`}>{call.status}</span>
        </div>
        <div className="flex w-full min-w-0 items-center justify-between gap-2 text-[9px] leading-3">
          <span className="truncate text-indigo-300" title={`Gói: ${packageName}`}>({packageName})</span>
          <time className="shrink-0 text-[8px] text-slate-500" dateTime={call.timestamp}>{formatRelativeTime(call.timestamp)}</time>
        </div>
        <div className="flex w-full min-w-0 items-center justify-between gap-2 text-[9px] leading-3 text-slate-400">
          <span className="truncate" title={call.account ? `Tài khoản: ${call.account}` : 'Chưa rõ tài khoản'}>{call.account || 'Chưa rõ tài khoản'}</span>
          {route !== packageName && <span className="max-w-[82px] shrink-0 truncate text-slate-500" title={`Route: ${route}`}>{route}</span>}
        </div>
        <div className="flex w-full min-w-0 items-center gap-1 whitespace-nowrap font-mono text-[9px] leading-3 text-slate-400">
          {tokens !== undefined && <span title={`${call.tokens?.toLocaleString('vi-VN')} tokens`}>{tokens} tok</span>}
          {tokens !== undefined && call.durationMs !== undefined && <span aria-hidden="true" className="text-slate-600">·</span>}
          {call.durationMs !== undefined && <span>{(call.durationMs / 1000).toFixed(1)}s</span>}
          {(tokens !== undefined || call.durationMs !== undefined) && <span aria-hidden="true" className="text-slate-600">·</span>}
          <OmniRouteRequestSpeed log={call} />
        </div>
      </button>
    </article>
  );
}

export function RecentCallRow({
  call,
  compact = false,
}: {
  call: TrayRecentCall;
  compact?: boolean;
}) {
  const failed = Number(call.status) >= 400;
  const packageName = formatOmniRoutePackage(call.package);
  const displayRoute = formatOmniRouteRoute(call);
  return (
    <li
      className={`flex ${
        compact ? 'min-h-[44px] py-1.5' : 'min-h-[50px] py-2'
      } items-start gap-2.5 px-2 rounded-lg border-b border-[#252936]/40 hover:bg-[#151821] transition-colors last:border-0`}
    >
      <span
        className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
          failed ? 'bg-rose-400' : 'bg-emerald-400'
        }`}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="min-w-0 truncate text-[11px] font-medium text-slate-100"
              title={call.model}
            >
              {call.model}
            </span>
            <span
              className="shrink truncate max-w-[120px] text-[10px] text-slate-400"
              title={`Gói: ${packageName}`}
            >
              ({packageName})
            </span>
          </div>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] ${
              failed
                ? 'bg-rose-400/10 text-rose-400'
                : 'bg-emerald-400/10 text-emerald-400'
            }`}
          >
            {call.status}
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[9px] text-slate-400">
          <div className="flex min-w-0 items-center gap-1.5">
            {call.account && (
              <span
                className="truncate font-mono text-slate-300"
                title={`Tài khoản: ${call.account}`}
              >
                {call.account}
              </span>
            )}
            {call.account && displayRoute && displayRoute !== packageName && <span>·</span>}
            {(!call.account || (displayRoute && displayRoute !== packageName)) && (
              <span className="truncate" title={displayRoute}>
                {displayRoute}
              </span>
            )}
          </div>
          <time className="shrink-0 text-slate-400">{formatRelativeTime(call.timestamp)}</time>
        </div>
        <div className="mt-0.5 min-h-4 text-[9px] tabular-nums text-slate-400">
          {call.tokens !== undefined && <span>{call.tokens.toLocaleString('vi-VN')} tokens</span>}
          {call.tokens !== undefined && call.durationMs !== undefined && <span> · </span>}
          {call.durationMs !== undefined && (
            <span>{(call.durationMs / 1000).toFixed(1)}s</span>
          )}
          {(call.tokens !== undefined || call.durationMs !== undefined) && <span> · </span>}
          <OmniRouteRequestSpeed log={call} />
        </div>
      </div>
    </li>
  );
}
