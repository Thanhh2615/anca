import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { AntigravityAccount, ChatGPTAccount, QuotaAccount } from '../../shared/types';
import { useCtrlScroll } from '../hooks/useCtrlScroll';
import { formatRemainingTime } from '../utils/timeFormat';
import {
  Search,
  Copy,
  Check,
  Trash2,
  Edit3,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  Plus,
  Layers,
  HelpCircle,
  Calendar,
  Clock,
  Zap,
  Loader2,
  Sparkles,
  RefreshCw,
  ExternalLink,
  RotateCcw,
  ArchiveRestore,
  Bot,
  KeyRound,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import { AccountSourceBadge } from '../components/AccountSourceBadge';
import { matchesAccountSource } from '../../shared/account-sources';

const ClaudeIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    role="img"
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    aria-hidden="true"
  >
    <path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" />
  </svg>
);

interface ClaudeAccountInfo {
  name: string;
  hasAccessKey: boolean;
  plan?: string;
}

function parseJsonObject(raw?: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractClaudeAccountMeta(acc: QuotaAccount): { isExpired: boolean; plan?: string } {
  const snapshot = parseJsonObject(acc.quotaData);
  const rawResponse = typeof snapshot?.rawResponse === 'string' ? parseJsonObject(snapshot.rawResponse) : null;
  const rawStatus = typeof rawResponse?.status === 'string' ? rawResponse.status : undefined;
  const rawPlan = typeof rawResponse?.subscription_plan === 'string' ? rawResponse.subscription_plan.trim() : '';
  const noteMatch = acc.note?.match(/^Gói:\s*([^(\n]+)/i);
  const plan = rawPlan || noteMatch?.[1]?.trim() || undefined;
  const isExpired =
    Boolean(snapshot?.authRequired) ||
    (acc.lastStatus === 'ERROR' && typeof rawStatus === 'string' && rawStatus !== 'active');
  return { isExpired, plan };
}

interface AntigravityTabProps {
  accounts: AntigravityAccount[];
  chatgptAccounts?: ChatGPTAccount[];
  loading: boolean;
  onRefresh: () => void;
  onEditAccount: (acc: AntigravityAccount) => void;
  onDeleteAccount: (id: number) => void;
  onArchiveAccount?: (id: number) => void;
  onRestoreAccount?: (id: number) => void;
  onAddClick: () => void;
  onBulkAddClick: () => void;
  onCheckAccount?: (acc: AntigravityAccount) => void;
  onAutoCheckAccount: (acc: AntigravityAccount) => void;
  onBulkCheck?: () => void;
  onBulkAutoCheck: () => void;
  onToggleUsedForChatGPT?: (acc: AntigravityAccount) => void;
  checkingId?: number | null;
}

export const AntigravityTab: React.FC<AntigravityTabProps> = ({
  accounts,
  chatgptAccounts,
  loading,
  onRefresh: _onRefresh,
  onEditAccount,
  onDeleteAccount,
  onArchiveAccount,
  onRestoreAccount,
  onAddClick,
  onBulkAddClick,
  onCheckAccount,
  onAutoCheckAccount,
  onBulkCheck: _onBulkCheck,
  onBulkAutoCheck,
  onToggleUsedForChatGPT,
  checkingId,
}) => {
  const [viewMode, setViewMode] = useState<'active' | 'archive'>('active');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [checkFilter, setCheckFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [chatgptFilter, setChatgptFilter] = useState<string>('ALL');
  const [claudeFilter, setClaudeFilter] = useState<'ALL' | 'HAS_KEY' | 'NO_KEY'>('ALL');
  const [claudeAccountsMap, setClaudeAccountsMap] = useState<Record<string, ClaudeAccountInfo>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const { showToast } = useToast();
  const [twoFactorTokens, setTwoFactorTokens] = useState<Record<number, { token: string; expiresAt: number }>>({});
  const [loading2FAId, setLoading2FAId] = useState<number | null>(null);
  const [claudeLoginKey, setClaudeLoginKey] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(Date.now());
  const tableScrollRef = useCtrlScroll<HTMLDivElement>();
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
    };
  }, []);

  const refreshClaudeAccounts = useCallback(async () => {
    if (!window.electronAPI?.getQuotaAccounts) return;
    try {
      if (window.electronAPI.syncClaude2ApiQuotaAccounts) {
        await window.electronAPI.syncClaude2ApiQuotaAccounts().catch(() => {});
      }
      const quotaAccounts = await window.electronAPI.getQuotaAccounts('claude');
      const map: Record<string, ClaudeAccountInfo> = {};
      quotaAccounts.forEach((acc) => {
        const email = acc.name?.trim().toLowerCase();
        if (!email) return;
        const { isExpired, plan } = extractClaudeAccountMeta(acc);
        map[email] = {
          name: acc.name,
          hasAccessKey: !isExpired,
          plan,
        };
      });
      setClaudeAccountsMap(map);
    } catch (err) {
      console.error('Lỗi nạp danh sách tài khoản Claude2API:', err);
    }
  }, []);

  useEffect(() => {
    void refreshClaudeAccounts();
    if (!window.electronAPI?.onQuotaUpdated) return;
    const cleanup = window.electronAPI.onQuotaUpdated(() => {
      void refreshClaudeAccounts();
    });
    return () => cleanup();
  }, [refreshClaudeAccounts]);

  const handleLoginClaudeToClaude2Api = async (emailHint?: string, rowId?: number) => {
    if (!window.electronAPI?.loginClaudeToClaude2Api) {
      showToast('Chưa sẵn sàng kết nối Claude2API. Hãy khởi động lại ứng dụng.', 'error');
      return;
    }
    if (claudeLoginKey) return;
    const key = rowId ? `row-${rowId}` : 'header';
    setClaudeLoginKey(key);
    try {
      const result = await window.electronAPI.loginClaudeToClaude2Api(emailHint ? { emailHint } : undefined);
      if (!result.success) {
        showToast(result.error || 'Chưa hoàn tất đăng nhập Claude.', 'error');
        return;
      }
      showToast(
        `Đã lấy sessionKey của ${result.email || emailHint || 'Claude'} và truyền thẳng vào Claude2API${result.subscriptionPlan ? ` (${result.subscriptionPlan})` : ''}`,
        'success'
      );
      void refreshClaudeAccounts();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(`Lỗi đăng nhập Claude → Claude2API: ${message}`, 'error');
    } finally {
      setClaudeLoginKey(null);
    }
  };

  useEffect(() => {
    const hasActive = Object.values(twoFactorTokens).some((t) => t.expiresAt > Date.now());
    if (!hasActive) return;

    const interval = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [twoFactorTokens]);

  const handleGet2FAInternal = async (acc: AntigravityAccount) => {
    if (!window.electronAPI?.get2FAToken) {
      showToast('Không gọi được tính năng 2FA. Hãy đóng hẳn ứng dụng (kể cả ở khay hệ thống) rồi mở lại.', 'error');
      return;
    }
    if (!acc.two_factor_secret || !acc.two_factor_secret.trim()) {
      showToast('Tài khoản này chưa điền mã 2FA. Vui lòng cập nhật mã 2FA trước.', 'error');
      return;
    }

    setLoading2FAId(acc.id);
    try {
      const res = await window.electronAPI.get2FAToken(acc.two_factor_secret);
      if (res.success && res.token) {
        const token = res.token;
        await navigator.clipboard.writeText(token);
        const expiresAt = Date.now() + (res.expiresInSeconds ?? 30) * 1000;
        setTwoFactorTokens((prev) => ({
          ...prev,
          [acc.id]: { token, expiresAt },
        }));
        setCopiedId(`2fa-token-${acc.id}`);
        showToast(`Mã 2FA của ${acc.google_email}: ${token} (đã sao chép)`, 'success');
        setTimeout(() => {
          setCopiedId((curr) => (curr === `2fa-token-${acc.id}` ? null : curr));
        }, 2000);
      } else {
        showToast(res.error || 'Không lấy được mã 2FA', 'error');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(`Lỗi lấy mã 2FA: ${message}`, 'error');
    } finally {
      setLoading2FAId(null);
    }
  };

  const copyToClipboard = (text: string, identifier: string, label = 'email') => {
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopiedId(identifier);
        showToast(`Đã sao chép ${label}`, 'success');
        if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = setTimeout(() => setCopiedId(null), 1500);
      },
      () => {
        showToast(`Không sao chép được ${label}`, 'error');
      }
    );
  };

  const activeCount = accounts.filter((a) => !a.is_archived).length;
  const archiveCount = accounts.filter((a) => Boolean(a.is_archived)).length;

  const linkedClaudeCount = useMemo(() => {
    return accounts.filter((acc) => {
      return !acc.is_archived && Boolean(claudeAccountsMap[acc.google_email.trim().toLowerCase()]?.hasAccessKey);
    }).length;
  }, [accounts, claudeAccountsMap]);

  const usedChatGPTEmailSet = React.useMemo(() => {
    const set = new Set<string>();
    chatgptAccounts?.forEach((cg) => {
      if (cg.is_email_changed === 1 && cg.current_email) {
        set.add(cg.current_email.trim().toLowerCase());
      }
    });
    return set;
  }, [chatgptAccounts]);

  const isAccountUsedForChatGPT = (acc: AntigravityAccount) => {
    return Boolean(acc.is_used_for_chatgpt) || usedChatGPTEmailSet.has(acc.google_email.trim().toLowerCase());
  };

  const filteredAccounts = accounts.filter((acc) => {
    const isArchived = Boolean(acc.is_archived);
    if (viewMode === 'active' && isArchived) return false;
    if (viewMode === 'archive' && !isArchived) return false;

    if (statusFilter !== 'ALL' && acc.verification_status !== statusFilter) return false;
    if (checkFilter !== 'ALL' && (acc.check_status || 'UNKNOWN') !== checkFilter) return false;
    if (!matchesAccountSource(acc.source, sourceFilter)) return false;
    if (chatgptFilter === 'USED' && !isAccountUsedForChatGPT(acc)) return false;
    if (chatgptFilter === 'UNUSED' && isAccountUsedForChatGPT(acc)) return false;

    const hasClaudeKey = Boolean(claudeAccountsMap[acc.google_email.trim().toLowerCase()]?.hasAccessKey);
    if (claudeFilter === 'HAS_KEY' && !hasClaudeKey) return false;
    if (claudeFilter === 'NO_KEY' && hasClaudeKey) return false;

    if (search.trim() !== '') {
      const q = search.toLowerCase();
      const matchEmail = acc.google_email.toLowerCase().includes(q);
      const matchPhone = acc.phone_masked?.toLowerCase().includes(q);
      const matchNote = acc.notes?.toLowerCase().includes(q);
      if (!matchEmail && !matchPhone && !matchNote) return false;
    }
    return true;
  });

  const formatCheckTime = (iso?: string | null) => {
    if (!iso) return 'Chưa check';
    try {
      const d = new Date(iso);
      return d.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const getExpiryBadge = (endDateStr?: string | null): { className: string; label: string; dateText: string } => {
    if (!endDateStr) {
      return { className: 'bg-slate-800 border border-slate-700 text-slate-400', label: 'Không có hạn', dateText: '—' };
    }
    const remaining = formatRemainingTime(endDateStr);
    const dateText = new Date(endDateStr).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
    if (remaining.isExpired) {
      return { className: 'bg-red-500/15 border border-red-500/30 text-red-300', label: 'Hết hạn', dateText };
    }
    if (remaining.isExpiringSoon) {
      return { className: 'bg-amber-500/15 border border-amber-500/30 text-amber-300', label: `Còn ${remaining.text}`, dateText };
    }
    return { className: 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300', label: `Còn ${remaining.text}`, dateText };
  };

  return (
    <div className="space-y-3">
      {/* Header and Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-canvas-borderSubtle">
        <div className="flex items-center space-x-2.5">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2">
              <span>Antigravity Google</span>
              <span className="text-[11px] text-slate-400 font-normal">
                ({accounts.length} nick)
              </span>
            </h2>
            <p className="text-[11px] text-slate-500">Google OAuth session độc lập, kiểm tra trạng thái nick và quota</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={onBulkAutoCheck}
            disabled={checkingId !== null && checkingId !== undefined}
            title="Tự động kiểm tra trạng thái sống/chết (ALIVE/DIE) qua Cockpit cho tất cả tài khoản"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600/20 border border-indigo-500/40 hover:bg-indigo-600/30 text-indigo-300 transition-colors disabled:opacity-50 shadow-sm"
          >
            {checkingId !== null && checkingId !== undefined ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            ) : (
              <Zap className="w-3.5 h-3.5 text-amber-400 fill-amber-400/20" />
            )}
            <span>Auto Check Tất Cả</span>
          </button>

          <button
            onClick={() => { void handleLoginClaudeToClaude2Api(); }}
            disabled={claudeLoginKey !== null}
            title="Đăng nhập Claude và lấy sessionKey truyền thẳng vào Claude2API"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 border border-amber-500/40 hover:bg-amber-500/25 text-amber-300 transition-colors disabled:opacity-50 shadow-sm"
          >
            {claudeLoginKey === 'header' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            ) : (
              <ClaudeIcon className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>Đăng nhập Claude → Claude2API</span>
            {linkedClaudeCount > 0 && (
              <span
                title={`${linkedClaudeCount} tài khoản đã liên kết Claude2API`}
                className="text-[10px] px-1.5 py-0.2 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-full font-mono font-medium"
              >
                {linkedClaudeCount}
              </span>
            )}
          </button>

          <button
            onClick={onBulkAddClick}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors"
          >
            <Layers className="w-3.5 h-3.5 text-indigo-400" />
            <span>Thêm Nhiều Nick</span>
          </button>

          <button
            onClick={onAddClick}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 transition-colors shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm Nick Đơn</span>
          </button>
        </div>
      </div>

      {/* Main Table Card */}
      <div className="bg-canvas-panel border border-canvas-border rounded-xl overflow-hidden shadow-subtle flex flex-col h-[calc(100vh-175px)]">
        {/* Search and Filters Bar */}
        <div className="px-3 py-2 border-b border-canvas-borderSubtle bg-canvas-subtle/50 flex flex-wrap items-center justify-between gap-2">
          {/* Segmented View Mode Toggle */}
          <div className="flex items-center bg-canvas-card border border-canvas-border rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('active')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'active'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>Đang sử dụng</span>
              <span className="text-[10px] px-1.5 py-0.2 bg-white/20 rounded-full font-mono">
                {activeCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('archive')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                viewMode === 'archive'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ArchiveRestore className="w-3.5 h-3.5" />
              <span>Kho</span>
              <span className="text-[10px] px-1.5 py-0.2 bg-white/20 rounded-full font-mono">
                {archiveCount}
              </span>
            </button>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Tìm email Google, số điện thoại, ghi chú..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md pl-8 pr-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          <div className="flex items-center space-x-1.5">
            <select
              value={checkFilter}
              onChange={(e) => setCheckFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả kết quả</option>
              <option value="ALIVE">🟢 ALIVE</option>
              <option value="DIE">🔴 DIE</option>
              <option value="UNKNOWN">⚪ UNKNOWN</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả xác minh</option>
              <option value="VERIFIED">Đã xác minh</option>
              <option value="PHONE_PENDING">Chờ SĐT</option>
              <option value="UNVERIFIED">Chưa xác minh</option>
              <option value="GOOGLE_CHECKPOINT">Google Checkpoint</option>
            </select>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả nguồn</option>
              <option value="OMNIROUTE">Từ OmniRoute</option>
              <option value="COCKPIT">Từ Cockpit</option>
              <option value="OMNIROUTE_COCKPIT">Từng nhập từ cả hai nguồn</option>
              <option value="MANUAL">Thủ công</option>
            </select>

            <select
              value={chatgptFilter}
              onChange={(e) => setChatgptFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả đổi mail</option>
              <option value="USED">✓ Đã đổi mail ChatGPT</option>
              <option value="UNUSED">○ Chưa dùng đổi mail</option>
            </select>

            <select
              value={claudeFilter}
              onChange={(e) => setClaudeFilter(e.target.value as 'ALL' | 'HAS_KEY' | 'NO_KEY')}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả Claude2API</option>
              <option value="HAS_KEY">✨ Đã có Claude2API</option>
              <option value="NO_KEY">⚪ Chưa có Claude2API</option>
            </select>
          </div>
        </div>

        {/* Table Content */}
        <div ref={tableScrollRef} className="flex-1 overflow-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[1050px]">
            <thead className="bg-canvas-subtle sticky top-0 z-10 border-b border-canvas-border text-slate-400 uppercase text-[10px] font-semibold tracking-wider">
              <tr>
                <th className="py-2 px-3 w-12 text-center">ID</th>
                <th className="py-2 px-3 min-w-[220px]">Email Google</th>
                <th className="py-2 px-3 min-w-[130px]">Trạng Thái Check</th>
                <th className="py-2 px-3 min-w-[175px]">SĐT / Mật khẩu / 2FA</th>
                <th className="py-2 px-3 min-w-[130px]">Xác Minh</th>
                <th className="py-2 px-3 min-w-[90px]">Quota</th>
                <th className="py-2 px-3 min-w-[140px]">Hạn Dùng</th>
                <th className="py-2 px-3 min-w-[160px]">Ghi Chú</th>
                <th className="py-2 px-3 text-right min-w-[120px]">Hành Động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-canvas-borderSubtle text-slate-300">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500 text-xs">
                    Đang tải danh sách nick Antigravity...
                  </td>
                </tr>
              ) : filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500 text-xs">
                    Không tìm thấy nick Antigravity nào.
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-canvas-cardHover/50 transition-colors group">
                    <td className="py-2 px-3 text-center text-slate-500 text-[11px]">
                      #{acc.id}
                    </td>

                    {/* Google Email */}
                    <td className="py-2 px-3">
                      <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                        <span className="font-medium text-slate-200 select-text leading-tight">
                          {acc.google_email}
                        </span>
                        <button
                          onClick={() => copyToClipboard(acc.google_email, `email-${acc.id}`, 'email')}
                          title="Sao chép email"
                          className="text-slate-500 hover:text-slate-200 p-0.5 rounded transition-colors"
                        >
                          {copiedId === `email-${acc.id}` ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>

                        <AccountSourceBadge source={acc.source} syncedAt={acc.synced_at} />

                        {isAccountUsedForChatGPT(acc) && (
                          <span
                            onClick={() => onToggleUsedForChatGPT?.(acc)}
                            title="Nick đã được dùng để đổi email cho tài khoản ChatGPT. Bấm để bỏ đánh dấu."
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 shadow-sm cursor-pointer hover:bg-emerald-500/25 transition-colors"
                          >
                            <Check className="w-3 h-3 text-emerald-400 stroke-[2.5]" />
                            <span>Đã đổi mail ChatGPT</span>
                          </span>
                        )}

                        {(() => {
                          const claudeInfo = claudeAccountsMap[acc.google_email.trim().toLowerCase()];
                          if (!claudeInfo?.hasAccessKey) return null;
                          return (
                            <span
                              title={`Đã có sessionKey trong Claude2API${claudeInfo.plan ? ` (${claudeInfo.plan})` : ''}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 border border-amber-500/30 text-amber-300 shadow-sm"
                            >
                              <ClaudeIcon className="w-3 h-3 text-amber-400" />
                              <span>Claude2API</span>
                            </span>
                          );
                        })()}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-[10px] text-slate-500">Google OAuth</span>
                        {acc.source !== 'MANUAL' && acc.synced_at && (
                          <span
                            className="text-[9px] text-cyan-400/70"
                            title={`Lần đồng bộ gần nhất: ${new Date(acc.synced_at).toLocaleString('vi-VN')}`}
                          >
                            Sync: {new Date(acc.synced_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Check Status */}
                    <td className="py-2 px-3">
                      <div className="flex flex-col">
                        <div className="flex items-center gap-1.5">
                          {acc.check_status === 'ALIVE' ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 w-fit">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                              ALIVE
                            </span>
                          ) : acc.check_status === 'DIE' ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-rose-500/10 border border-rose-500/30 text-rose-400 w-fit">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-400"></span>
                              DIE
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium bg-slate-800 border border-slate-700 text-slate-400 w-fit">
                              <HelpCircle className="w-3 h-3" />
                              UNKNOWN
                            </span>
                          )}
                          {acc.check_reason && (
                            <span title={acc.check_reason} className="cursor-help inline-flex items-center">
                              <HelpCircle className="w-3 h-3 text-amber-300/80 hover:text-amber-200 transition-colors" />
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-500 mt-0.5">
                          {formatCheckTime(acc.last_checked_at)}
                        </span>
                      </div>
                    </td>

                    {/* SĐT / Mật khẩu / 2FA */}
                    <td className="py-2 px-3 text-[11px]">
                      <div className="flex flex-col gap-1">
                        {/* Dòng SĐT */}
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-slate-500 shrink-0">SĐT:</span>
                          {acc.phone_masked ? (
                            <span className="inline-flex items-center gap-1">
                              <span className="text-slate-300 select-text">{acc.phone_masked}</span>
                              <button
                                onClick={() => copyToClipboard(acc.phone_masked || '', `phone-${acc.id}`, 'số điện thoại')}
                                title="Sao chép số điện thoại"
                                className="text-slate-500 hover:text-slate-200 p-0.5 rounded transition-colors"
                              >
                                {copiedId === `phone-${acc.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </span>
                          ) : (
                            <span className="text-slate-600 text-[10px]">Chưa có SĐT</span>
                          )}
                        </div>

                        {/* Dòng Mật khẩu */}
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-slate-500 shrink-0">Pass:</span>
                          {acc.password ? (
                            <span className="inline-flex items-center gap-1">
                              <span className="text-slate-300 select-text font-mono">••••••</span>
                              <button
                                onClick={() => copyToClipboard(acc.password || '', `pwd-${acc.id}`, 'mật khẩu')}
                                title="Sao chép mật khẩu"
                                className="text-slate-500 hover:text-slate-200 p-0.5 rounded transition-colors"
                              >
                                {copiedId === `pwd-${acc.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </span>
                          ) : (
                            <span className="text-slate-600 text-[10px]">—</span>
                          )}
                        </div>

                        {/* Dòng 2FA: chỉ hiện khi có mã 2FA */}
                        {acc.two_factor_secret && (
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] text-slate-500 shrink-0">2FA:</span>
                            <span className="text-slate-300 truncate max-w-[70px] select-text font-mono">
                              {acc.two_factor_secret}
                            </span>
                            <button
                              onClick={() => copyToClipboard(acc.two_factor_secret || '', `2fa-${acc.id}`, 'mã 2FA')}
                              title="Sao chép 2FA"
                              className="text-slate-500 hover:text-slate-200 p-0.5 rounded transition-colors"
                            >
                              {copiedId === `2fa-${acc.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            </button>
                            <button
                              onClick={() => handleGet2FAInternal(acc)}
                              disabled={loading2FAId === acc.id}
                              title="Lấy mã 2FA nhanh"
                              className="p-0.5 rounded text-slate-500 hover:text-amber-400 hover:bg-canvas-card transition-colors disabled:opacity-50"
                            >
                              <KeyRound
                                className={`w-3 h-3 ${
                                  loading2FAId === acc.id ? 'animate-spin text-amber-400' : ''
                                }`}
                              />
                            </button>
                          </div>
                        )}

                        {/* Dòng OTP nếu có */}
                        {twoFactorTokens[acc.id] && (
                          <div className="flex items-center space-x-1 mt-0.5 pt-0.5 border-t border-canvas-borderSubtle">
                            <span className="text-amber-500 font-semibold text-[10px]">OTP:</span>
                            <button
                              onClick={() =>
                                copyToClipboard(twoFactorTokens[acc.id].token, `otp-${acc.id}`, 'mã OTP 2FA')
                              }
                              title="Bấm để sao chép mã OTP"
                              className={`font-mono font-bold px-1.5 py-0.2 rounded text-[11px] flex items-center space-x-1 transition-all ${
                                twoFactorTokens[acc.id].expiresAt > currentTime
                                  ? 'text-amber-300 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40'
                                  : 'text-slate-500 bg-slate-800 line-through border border-slate-700'
                              }`}
                            >
                              <span>{twoFactorTokens[acc.id].token}</span>
                              {copiedId === `otp-${acc.id}` ? (
                                <Check className="w-2.5 h-2.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-2.5 h-2.5 opacity-60" />
                              )}
                            </button>
                            <span className="text-[10px] text-slate-500">
                              {twoFactorTokens[acc.id].expiresAt > currentTime
                                ? `${Math.max(0, Math.ceil((twoFactorTokens[acc.id].expiresAt - currentTime) / 1000))}s`
                                : 'hết hạn'}
                            </span>
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Verification Status */}
                    <td className="py-2 px-3">
                      {acc.verification_status === 'VERIFIED' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                          <ShieldCheck className="w-3 h-3" />
                          <span>Đã xác minh</span>
                        </span>
                      ) : acc.verification_status === 'PHONE_PENDING' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium bg-amber-500/10 border border-amber-500/20 text-amber-400">
                          <ShieldAlert className="w-3 h-3" />
                          <span>Chờ SĐT</span>
                        </span>
                      ) : acc.verification_status === 'GOOGLE_CHECKPOINT' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium bg-orange-500/10 border border-orange-500/20 text-orange-400">
                          <ShieldAlert className="w-3 h-3" />
                          <span>Google Checkpoint</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium bg-slate-800 border border-slate-700 text-slate-400">
                          <ShieldX className="w-3 h-3" />
                          <span>Chưa xác minh</span>
                        </span>
                      )}
                    </td>

                    {/* Quota Plan */}
                    <td className="py-2 px-3">
                      {acc.quota_plan?.toUpperCase().includes('PRO') ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
                          <Sparkles className="w-2.5 h-2.5 text-indigo-400" />
                          PRO
                        </span>
                      ) : acc.quota_plan?.toUpperCase().includes('ENTERPRISE') ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-purple-500/15 border border-purple-500/30 text-purple-300">
                          <ShieldCheck className="w-2.5 h-2.5 text-purple-400" />
                          ENTERPRISE
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 border border-slate-700 text-slate-400">
                          {acc.quota_plan || 'FREE'}
                        </span>
                      )}
                    </td>

                    {/* Expiry / Trial End Date */}
                    <td className="py-2 px-3">
                      {(() => {
                        const expiry = getExpiryBadge(acc.trial_end_date);
                        return (
                          <div className="flex flex-col gap-0.5">
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold w-fit ${expiry.className}`}>
                              <Clock className="w-2.5 h-2.5" />
                              <span>{expiry.label}</span>
                            </span>
                            {expiry.dateText !== '—' && (
                              <span className="text-[10px] text-slate-500 flex items-center gap-1">
                                <Calendar className="w-2.5 h-2.5" />
                                {expiry.dateText}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </td>

                    {/* Notes */}
                    <td className="py-2 px-3 text-slate-400 text-[11px] max-w-[200px]" title={acc.notes || ''}>
                      {acc.notes ? (
                        <span className="inline-flex items-center gap-1 max-w-full">
                          <span className="truncate select-text">{acc.notes}</span>
                          <button
                            onClick={() => copyToClipboard(acc.notes || '', `notes-${acc.id}`, 'ghi chú')}
                            title="Sao chép ghi chú"
                            className="text-slate-500 hover:text-slate-200 p-0.5 rounded transition-colors shrink-0"
                          >
                            {copiedId === `notes-${acc.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          </button>
                        </span>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="py-2 px-3 text-right">
                      <div className="flex items-center justify-end space-x-1">
                        {/* Nút copy nhanh tk|mk|2fa|sdt */}
                        <button
                          onClick={() =>
                            copyToClipboard(
                              `${acc.google_email}|${acc.password || ''}|${acc.two_factor_secret || ''}|${acc.phone_masked || ''}`,
                              `full-${acc.id}`,
                              'tk|mk|2fa|sdt'
                            )
                          }
                          title="Sao chép toàn bộ tk|mk|2fa|sdt"
                          className="p-1 rounded text-slate-400 hover:text-white hover:bg-canvas-card transition-colors"
                        >
                          {copiedId === `full-${acc.id}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {/* Nút toggle đánh dấu đã dùng cho ChatGPT */}
                        {onToggleUsedForChatGPT && (
                          <button
                            onClick={() => onToggleUsedForChatGPT(acc)}
                            title={
                              isAccountUsedForChatGPT(acc)
                                ? 'Bỏ đánh dấu nick này đã dùng đổi mail ChatGPT'
                                : 'Đánh dấu nick này đã dùng đổi mail ChatGPT'
                            }
                            className={`p-1 rounded transition-colors ${
                              isAccountUsedForChatGPT(acc)
                                ? 'text-emerald-400 hover:text-emerald-300 hover:bg-canvas-card'
                                : 'text-slate-500 hover:text-emerald-400 hover:bg-canvas-card'
                            }`}
                          >
                            <Bot className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Nút Auto Check Cockpit */}
                        <button
                          onClick={() => onAutoCheckAccount(acc)}
                          disabled={checkingId !== null && checkingId !== undefined}
                          title="Tự động kiểm tra sống/chết (ALIVE/DIE) qua Cockpit"
                          className={`p-1 rounded transition-colors disabled:opacity-50 ${
                            checkingId === acc.id
                              ? 'text-amber-400 cursor-wait'
                              : 'text-slate-400 hover:text-cyan-400 hover:bg-canvas-card'
                          }`}
                        >
                          {checkingId === acc.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {/* Nút mở trình duyệt thủ công (nếu cần kiểm tra web) */}
                        {onCheckAccount && (
                          <button
                            onClick={() => onCheckAccount(acc)}
                            title="Đăng nhập Google để xác nhận nick còn sống (mở trình duyệt mặc định)"
                            className="p-1 rounded text-slate-400 hover:text-cyan-400 hover:bg-canvas-card transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Nút Đăng nhập Claude → lấy sessionKey truyền thẳng vào Claude2API */}
                        {(() => {
                          const claudeInfo = claudeAccountsMap[acc.google_email.trim().toLowerCase()];
                          const hasClaudeKey = Boolean(claudeInfo?.hasAccessKey);
                          const isThisLoggingIn = claudeLoginKey === `row-${acc.id}`;
                          return (
                            <button
                              onClick={() => { void handleLoginClaudeToClaude2Api(acc.google_email, acc.id); }}
                              disabled={claudeLoginKey !== null}
                              title={
                                hasClaudeKey
                                  ? `Đã liên kết Claude2API (SessionKey hoạt động${claudeInfo?.plan ? ` - ${claudeInfo.plan}` : ''}). Bấm để đăng nhập hoặc cập nhật lại.`
                                  : `Chưa có SessionKey trong Claude2API. Bấm để đăng nhập ${acc.google_email} và lưu vào Claude2API.`
                              }
                              className={`p-1 rounded transition-colors disabled:opacity-50 ${
                                hasClaudeKey
                                  ? 'text-amber-400 hover:text-amber-300 hover:bg-canvas-card'
                                  : 'text-slate-500 hover:text-slate-300 hover:bg-canvas-card opacity-60 hover:opacity-100'
                              }`}
                            >
                              {isThisLoggingIn ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                              ) : (
                                <ClaudeIcon className={`w-3.5 h-3.5 ${hasClaudeKey ? 'text-amber-400' : 'text-slate-500'}`} />
                              )}
                            </button>
                          );
                        })()}

                        <button
                          onClick={() => onEditAccount(acc)}
                          title="Sửa thông tin"
                          className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-canvas-card transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        {viewMode === 'active' ? (
                          onArchiveAccount && (
                            <button
                              onClick={() => onArchiveAccount(acc.id)}
                              title="Chuyển vào kho"
                              className="p-1 rounded text-slate-400 hover:text-amber-400 hover:bg-canvas-card transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        ) : (
                          <>
                            {onRestoreAccount && (
                              <button
                                onClick={() => onRestoreAccount(acc.id)}
                                title="Khôi phục về danh sách đang sử dụng"
                                className="p-1 rounded text-slate-400 hover:text-emerald-400 hover:bg-canvas-card transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => onDeleteAccount(acc.id)}
                              title="Xóa vĩnh viễn"
                              className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-canvas-card transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Info */}
        <div className="px-3 py-1.5 border-t border-canvas-borderSubtle bg-canvas-subtle/60 flex items-center justify-between text-[11px] text-slate-500">
          <span>
            {filteredAccounts.length} / {viewMode === 'active' ? activeCount : archiveCount} nick ({viewMode === 'active' ? 'Đang sử dụng' : 'Kho'})
          </span>
          <span>Phiên Google tách biệt</span>
        </div>
      </div>
    </div>
  );
};
