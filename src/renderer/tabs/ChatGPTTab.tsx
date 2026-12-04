import React, { useState, useEffect } from 'react';
import { ChatGPTAccount, AccountStatus } from '../../shared/types';
import { Bot, Search, Copy, Check, Link2, Mail, Trash2, Edit3, Plus, RefreshCw, KeyRound, PhoneOff, RotateCcw, ArchiveRestore, HelpCircle, CalendarClock } from 'lucide-react';
import { useToast } from '../components/Toast';
import { AccountSourceBadge } from '../components/AccountSourceBadge';
import { matchesAccountSource } from '../../shared/account-sources';
import { useCtrlScroll } from '../hooks/useCtrlScroll';
import { formatRemainingTime } from '../utils/timeFormat';

interface ChatGPTTabProps {
  accounts: ChatGPTAccount[];
  loading: boolean;
  checkingId?: number | null;
  onRefresh: () => void;
  onEditAccount: (acc: ChatGPTAccount) => void;
  onDeleteAccount: (id: number) => void;
  onArchiveAccount: (id: number) => void;
  onRestoreAccount: (id: number) => void;
  onChangeEmail: (acc: ChatGPTAccount) => void;
  onLinkCard: (acc: ChatGPTAccount) => void;
  onStatusChange: (id: number, status: AccountStatus) => void;
  onAddClick: () => void;
  onChangeEmailSelect: () => void;
  onCheckTrial?: () => void;
  onBulkCheckOmni?: () => void;
  onSyncExpiry?: () => void;
  syncingExpiry?: boolean;
  onCheckAccount?: (account: ChatGPTAccount) => void;
}

export const ChatGPTTab: React.FC<ChatGPTTabProps> = ({
  accounts,
  loading,
  checkingId,
  onRefresh: _onRefresh,
  onEditAccount,
  onDeleteAccount,
  onArchiveAccount,
  onRestoreAccount,
  onChangeEmail,
  onLinkCard,
  onStatusChange,
  onAddClick,
  onChangeEmailSelect,
  onBulkCheckOmni,
  onSyncExpiry,
  syncingExpiry = false,
  onCheckAccount,
}) => {
  const [viewMode, setViewMode] = useState<'active' | 'archive'>('active');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [checkStatusFilter, setCheckStatusFilter] = useState<string>('ALL');
  const [emailFilter, setEmailFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [phoneUpdateFilter, setPhoneUpdateFilter] = useState<string>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const { showToast } = useToast();
  const [twoFactorTokens, setTwoFactorTokens] = useState<Record<number, { token: string; expiresAt: number }>>({});
  const [loading2FAId, setLoading2FAId] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(Date.now());
  const tableScrollRef = useCtrlScroll<HTMLDivElement>();

  useEffect(() => {
    const hasActive = Object.values(twoFactorTokens).some((t) => t.expiresAt > Date.now());
    if (!hasActive) return;

    const interval = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [twoFactorTokens]);

  const handleGet2FAInternal = async (acc: ChatGPTAccount) => {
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
        showToast(`Mã 2FA của ${acc.current_email}: ${token} (đã sao chép)`, 'success');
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

  const copyToClipboard = (text: string, identifier: string, label = 'thông tin') => {
    navigator.clipboard.writeText(text);
    setCopiedId(identifier);
    showToast(`Đã sao chép ${label}`, 'success');
    setTimeout(() => setCopiedId(null), 1500);
  };

  const activeCount = accounts.filter((a) => !a.is_archived).length;
  const archiveCount = accounts.filter((a) => a.is_archived === 1).length;

  const filteredAccounts = accounts.filter((acc) => {
    if (viewMode === 'archive') {
      if (acc.is_archived !== 1) return false;
    } else {
      if (acc.is_archived === 1) return false;
    }
    if (statusFilter !== 'ALL' && acc.status !== statusFilter) return false;
    if (checkStatusFilter !== 'ALL' && (acc.check_status || 'UNKNOWN') !== checkStatusFilter) return false;
    if (emailFilter === 'CHANGED' && acc.is_email_changed !== 1) return false;
    if (emailFilter === 'ORIGINAL' && acc.is_email_changed === 1) return false;
    if (!matchesAccountSource(acc.source, sourceFilter)) return false;
    if (phoneUpdateFilter === 'NO_UPDATE' && acc.no_phone_update !== 1) return false;
    if (phoneUpdateFilter === 'NEED_UPDATE' && acc.no_phone_update === 1) return false;
    if (search.trim() !== '') {
      const q = search.toLowerCase();
      const matchEmail = acc.current_email.toLowerCase().includes(q) || acc.original_email.toLowerCase().includes(q);
      const matchNote = acc.notes?.toLowerCase().includes(q);
      const matchCard = acc.card_alias?.toLowerCase().includes(q) || acc.card_last4?.includes(q);
      if (!matchEmail && !matchNote && !matchCard) return false;
    }
    return true;
  });

  return (
    <div className="space-y-3">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-canvas-borderSubtle">
        <div className="flex items-center space-x-2.5">
          <div className="w-7 h-7 rounded-md bg-canvas-panel border border-canvas-border flex items-center justify-center text-slate-300">
            <Bot className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2">
              <span>ChatGPT Codex</span>
              <span className="text-[11px] text-slate-400 font-normal">
                ({viewMode === 'archive' ? archiveCount : activeCount} tài khoản)
              </span>
            </h2>
            <p className="text-[11px] text-slate-500">Quản lý kho tài khoản dùng thử, liên kết thẻ và đổi email chính</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {onSyncExpiry && (
            <button
              type="button"
              onClick={onSyncExpiry}
              disabled={syncingExpiry}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors disabled:opacity-50 disabled:cursor-wait"
              title="Lấy hạn dùng mới nhất Cockpit đã lưu và cập nhật số ngày còn lại"
            >
              <CalendarClock className={`w-3.5 h-3.5 ${syncingExpiry ? 'animate-pulse' : ''}`} />
              <span>{syncingExpiry ? 'Đang cập nhật hạn...' : 'Cập nhật hạn dùng'}</span>
            </button>
          )}
          {onBulkCheckOmni && (
            <button
              onClick={onBulkCheckOmni}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-cyan-300 transition-colors"
              title="Kiểm tra trạng thái sống/chết tất cả tài khoản ChatGPT qua dữ liệu Cockpit"
            >
              <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
              <span>Check Cockpit</span>
            </button>
          )}

          <button
            onClick={onChangeEmailSelect}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-canvas-card border border-canvas-border hover:bg-canvas-cardHover text-slate-300 transition-colors"
          >
            <Mail className="w-3.5 h-3.5 text-slate-400" />
            <span>Đổi Email Nhanh</span>
          </button>
          <button
            onClick={onAddClick}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 transition-colors shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm Tài Khoản</span>
          </button>
        </div>
      </div>

      {/* Main Table Container */}
      <div className="bg-canvas-panel border border-canvas-border rounded-xl overflow-hidden shadow-subtle flex flex-col h-[calc(100vh-175px)]">
        {/* Search and Filters Toolbar */}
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

          <div className="relative flex-1 min-w-[240px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Tìm email, ghi chú, thẻ liên kết..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-canvas-card border border-canvas-border rounded-md pl-8 pr-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          <div className="flex items-center space-x-1.5">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="HOLD">HOLD</option>
              <option value="EXPIRED">EXPIRED</option>
              <option value="DIE_SUB">DIE_SUB</option>
            </select>

            <select
              value={checkStatusFilter}
              onChange={(e) => setCheckStatusFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả live</option>
              <option value="ALIVE">ALIVE (Sống)</option>
              <option value="DIE">DIE (Chết)</option>
              <option value="UNKNOWN">UNKNOWN</option>
            </select>

            <select
              value={emailFilter}
              onChange={(e) => setEmailFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả email</option>
              <option value="CHANGED">Đã đổi email</option>
              <option value="ORIGINAL">Email gốc</option>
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
              value={phoneUpdateFilter}
              onChange={(e) => setPhoneUpdateFilter(e.target.value)}
              className="bg-canvas-card border border-canvas-border rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Tất cả SĐT</option>
              <option value="NO_UPDATE">Không cần update SĐT</option>
              <option value="NEED_UPDATE">Cần update SĐT</option>
            </select>
          </div>
        </div>

        {/* High-density Desktop Table */}
        <div ref={tableScrollRef} className="flex-1 overflow-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[1050px]">
            <thead className="bg-canvas-subtle sticky top-0 z-10 border-b border-canvas-border text-slate-400 uppercase text-[10px] font-semibold tracking-wider">
              <tr>
                <th className="py-2 px-3 w-12 text-center">ID</th>
                <th className="py-2 px-3 min-w-[220px]">Email Tài Khoản</th>
                <th className="py-2 px-3 w-[125px] min-w-[125px]">Sống/Chết (Cockpit)</th>
                <th className="py-2 px-3 w-[100px] min-w-[100px]">Gói</th>
                <th className="py-2 px-3 w-[175px] min-w-[175px] max-w-[175px]">Mật Khẩu / 2FA</th>
                <th className="py-2 px-3 w-[130px] min-w-[130px]">Hạn Dùng Thử</th>
                <th className="py-2 px-3 min-w-[150px]">Thẻ Liên Kết</th>
                <th className="py-2 px-3 w-[110px] min-w-[110px]">Trạng Thái</th>
                <th className="py-2 px-3 text-right w-[130px] min-w-[130px]">Hành Động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-canvas-borderSubtle text-slate-300">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500 text-xs">
                    Đang tải danh sách tài khoản...
                  </td>
                </tr>
              ) : filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500 text-xs">
                    Không tìm thấy tài khoản nào phù hợp.
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc) => {
                  const remaining = formatRemainingTime(acc.trial_end_date);
                  const daysLeft = remaining.daysLeft;
                  const isExpired = remaining.isExpired;
                  const isExpiringSoon = remaining.isExpiringSoon;

                  return (
                    <tr key={acc.id} className="hover:bg-canvas-cardHover/50 transition-colors group">
                      <td className="py-2 px-3 text-center text-slate-500 text-[11px]">
                        #{acc.id}
                      </td>

                      {/* Email */}
                      <td className="py-2 px-3">
                        <div className="flex flex-col">
                          <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                            <span className="font-medium text-slate-200 select-text leading-tight">
                              {acc.current_email}
                            </span>
                            <button
                              onClick={() => copyToClipboard(acc.current_email, `email-${acc.id}`, 'email')}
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

                            {/* Badge Không cần update SĐT */}
                            {acc.no_phone_update === 1 && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 cursor-help"
                                title="Không cần update số điện thoại"
                              >
                                <PhoneOff className="w-2.5 h-2.5 text-emerald-400" />
                                <span>Không cần SĐT</span>
                              </span>
                            )}
                          </div>

                          {acc.is_email_changed === 1 && (
                            <div className="flex items-center space-x-1 mt-0.5 text-[10px]">
                              <span className="px-1 py-0.2 rounded bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 font-medium">
                                Đã đổi
                              </span>
                              <span
                                className="text-slate-500 truncate max-w-[200px] select-text"
                                title={`Gốc: ${acc.original_email}`}
                              >
                                Gốc: {acc.original_email}
                              </span>
                            </div>
                          )}

                          {acc.notes && (
                            <span
                              className="text-[10px] text-slate-400 mt-0.5 truncate max-w-[260px]"
                              title={acc.notes}
                            >
                              {acc.notes}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Omni Check Status */}
                      <td className="py-2 px-3">
                        <div className="flex flex-col space-y-0.5">
                          <div className="flex items-center space-x-1">
                            {acc.check_status === 'ALIVE' ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 w-fit">
                                ALIVE
                              </span>
                            ) : acc.check_status === 'DIE' ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/10 border border-rose-500/30 text-rose-400 w-fit">
                                DIE
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 border border-slate-700 text-slate-400 w-fit">
                                UNKNOWN
                              </span>
                            )}
                            {acc.check_reason && (
                              <span title={acc.check_reason} className="cursor-help inline-flex items-center">
                                <HelpCircle className="w-3 h-3 text-amber-300/80 hover:text-amber-200 transition-colors" />
                              </span>
                            )}
                          </div>
                          {acc.last_checked_at && (
                            <span className="text-[9px] text-slate-500">
                              {new Date(acc.last_checked_at).toLocaleDateString('vi-VN', {
                                day: '2-digit',
                                month: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Plan / Gói */}
                      <td className="py-2 px-3">
                        {acc.plan ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 w-fit">
                            {acc.plan}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-500">—</span>
                        )}
                      </td>

                      {/* Password & 2FA */}
                      <td className="py-2 px-3">
                        <div className="flex flex-col space-y-0.5 text-[11px]">
                          {acc.password ? (
                            <div className="flex items-center space-x-1">
                              <span className="text-slate-500">P:</span>
                              <span className="text-slate-300 select-text font-mono">••••••</span>
                              <button
                                onClick={() => copyToClipboard(acc.password || '', `pwd-${acc.id}`, 'mật khẩu')}
                                title="Sao chép mật khẩu"
                                className="text-slate-500 hover:text-slate-200 p-0.5"
                              >
                                {copiedId === `pwd-${acc.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-600 text-[10px]">-</span>
                          )}

                          {acc.two_factor_secret && (
                            <div className="flex items-center space-x-1">
                              <span className="text-slate-500">2FA:</span>
                              <span className="text-slate-300 truncate max-w-[70px] select-text font-mono">
                                {acc.two_factor_secret}
                              </span>
                              <button
                                onClick={() => copyToClipboard(acc.two_factor_secret || '', `2fa-${acc.id}`, 'mã 2FA')}
                                title="Sao chép 2FA"
                                className="text-slate-500 hover:text-slate-200 p-0.5"
                              >
                                {copiedId === `2fa-${acc.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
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

                          {twoFactorTokens[acc.id] && (
                            <div className="flex items-center space-x-1 mt-1 pt-0.5 border-t border-canvas-borderSubtle">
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

                      {/* Trial Deadline */}
                      <td className="py-2 px-3">
                        {!acc.trial_end_date ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 border border-slate-700 text-slate-400 w-fit">
                            Không có hạn
                          </span>
                        ) : (
                          <div className="flex flex-col text-[11px]">
                            <span className="text-slate-300">{acc.trial_end_date}</span>
                            <span className="mt-0.5">
                              {isExpired ? (
                                <span className="text-rose-400 font-medium text-[10px]">
                                  Quá hạn {Math.abs(daysLeft)} ngày
                                </span>
                              ) : isExpiringSoon ? (
                                <span className="text-amber-400 font-medium text-[10px]">
                                  Còn {daysLeft === 0 ? 'hôm nay' : remaining.text}
                                </span>
                              ) : (
                                <span className="text-emerald-400 font-medium text-[10px]">
                                  Còn {remaining.text}
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Card Link */}
                      <td className="py-2 px-3">
                        <div className="flex flex-col space-y-1">
                          {acc.linked_card_id ? (
                            <>
                              <div className="flex items-center space-x-1.5">
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 w-fit">
                                  ✓ Đã gắn thẻ
                                </span>
                              </div>
                              <div className="flex flex-col text-[11px]">
                                <div className="flex items-center space-x-1 text-slate-200 font-medium">
                                  <span>{acc.card_alias || 'Thẻ'}</span>
                                </div>
                                {acc.bank_name && (
                                  <span className="text-[10px] text-slate-500">{acc.bank_name}</span>
                                )}
                              </div>
                              <button
                                disabled
                                title="Tài khoản này đã gắn thẻ rồi (không thể gắn thêm)"
                                className="flex items-center space-x-1 text-[10px] text-slate-500 bg-slate-800/40 border border-slate-700/60 rounded px-1.5 py-0.5 cursor-not-allowed opacity-60 w-fit"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>Gắn thẻ</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 border border-amber-500/30 text-amber-400 w-fit">
                                Chưa gắn thẻ
                              </span>
                              <button
                                onClick={() => onLinkCard(acc)}
                                className="flex items-center space-x-1 text-[11px] text-indigo-400 hover:text-indigo-300 font-medium hover:underline w-fit"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>Gắn thẻ</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-2 px-3">
                        <select
                          value={acc.status}
                          onChange={(e) => onStatusChange(acc.id, e.target.value as AccountStatus)}
                          className={`text-[10px] font-medium rounded px-1.5 py-0.5 border transition-colors ${
                            acc.status === 'ACTIVE'
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                              : acc.status === 'HOLD'
                              ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                              : acc.status === 'EXPIRED'
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                              : 'bg-slate-800 border-slate-700 text-slate-400'
                          }`}
                        >
                          <option value="ACTIVE">ACTIVE</option>
                          <option value="HOLD">HOLD</option>
                          <option value="EXPIRED">EXPIRED</option>
                          <option value="DIE_SUB">DIE_SUB</option>
                        </select>
                      </td>

                      {/* Actions */}
                      <td className="py-2 px-3 text-right w-[130px] min-w-[130px]">
                        <div className="flex items-center justify-end space-x-1">
                          <button
                            onClick={() =>
                              copyToClipboard(
                                `${acc.current_email}|${acc.password || ''}|${acc.two_factor_secret || ''}`,
                                `full-${acc.id}`,
                                'email|pass|2fa'
                              )
                            }
                            title="Sao chép toàn bộ email|pass|2fa"
                            className="p-1 rounded text-slate-400 hover:text-white hover:bg-canvas-card transition-colors"
                          >
                            {copiedId === `full-${acc.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {onCheckAccount && (
                            <button
                              onClick={() => onCheckAccount(acc)}
                              disabled={checkingId === acc.id}
                              title="Kiểm tra trạng thái sống/chết (ALIVE/DIE) qua Cockpit"
                              className="p-1 rounded text-slate-400 hover:text-cyan-400 hover:bg-canvas-card transition-colors disabled:opacity-50"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${checkingId === acc.id ? 'animate-spin text-amber-400' : ''}`} />
                            </button>
                          )}

                          <button
                            onClick={() => onChangeEmail(acc)}
                            title="Quy trình đổi email"
                            className="p-1 rounded text-slate-400 hover:text-indigo-400 hover:bg-canvas-card transition-colors"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={() => onEditAccount(acc)}
                            title="Chỉnh sửa"
                            className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-canvas-card transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {viewMode === 'archive' ? (
                            <>
                              <button
                                onClick={() => onRestoreAccount(acc.id)}
                                title="Khôi phục"
                                className="p-1 rounded text-slate-400 hover:text-emerald-400 hover:bg-canvas-card transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => onDeleteAccount(acc.id)}
                                title="Xóa vĩnh viễn"
                                className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-canvas-card transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => onArchiveAccount(acc.id)}
                              title="Chuyển vào kho"
                              className="p-1 rounded text-slate-400 hover:text-amber-400 hover:bg-canvas-card transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Info */}
        <div className="px-3 py-1.5 border-t border-canvas-borderSubtle bg-canvas-subtle/60 flex items-center justify-between text-[11px] text-slate-500">
          <span>{filteredAccounts.length} / {viewMode === 'archive' ? archiveCount : activeCount} tài khoản</span>
          <span>Định dạng: email|pass|2fa</span>
        </div>
      </div>
    </div>
  );
};
