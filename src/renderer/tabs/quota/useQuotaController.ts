import { useEffect, useMemo, useRef, useState } from 'react';
import type { CockpitControlSnapshot } from '../../../shared/cockpit';
import {
  QuotaAccount,
  QuotaProvider,
  QuotaSnapshot,
  CreateQuotaAccountInput,
  UpdateQuotaAccountInput,
  BrowserSessionState,
  TokenUsageStatsSummary,
  ChatGPTAccount,
} from '../../../shared/types';
import { useToast } from '../../components/Toast';

interface QuotaControllerOptions {
  isActive: boolean;
  chatgptAccounts?: ChatGPTAccount[];
  initialQuotaSource: 'existing' | 'cockpit';
}

const PROVIDER_ORDER: QuotaProvider[] = ['commandcode', 'opencode', 'codex', 'claude'];

export function useQuotaController({ isActive, chatgptAccounts, initialQuotaSource }: QuotaControllerOptions) {
  const { showToast } = useToast();

  const [quotaSource, setQuotaSource] = useState<'existing' | 'cockpit'>(initialQuotaSource);
  const [cockpitSnapshot, setCockpitSnapshot] = useState<CockpitControlSnapshot | null>(null);
  const [cockpitLoading, setCockpitLoading] = useState(false);
  const [cockpitError, setCockpitError] = useState<string | null>(null);
  const cockpitRequest = useRef({ revision: 0, refreshing: false, page: { offset: 0, limit: 20, search: '' } });
  const mountedRef = useRef(true);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const quotaSourceRef = useRef(quotaSource);
  quotaSourceRef.current = quotaSource;
  const accountsCountRef = useRef(0);
  const tokenStatsStateRef = useRef({ inFlight: false, pending: false });
  const dirtyRef = useRef({
    accounts: true,
    tokenStats: true,
    cockpit: initialQuotaSource === 'cockpit',
  });
  const [browserSession, setBrowserSession] = useState<{ account: QuotaAccount; state: BrowserSessionState } | null>(null);
  const [accounts, setAccounts] = useState<QuotaAccount[]>([]);
  accountsCountRef.current = accounts.length;
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editAccount, setEditAccount] = useState<QuotaAccount | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [providerFilter, setProviderFilter] = useState<'ALL' | QuotaProvider>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  // Tick mỗi 10s để đếm ngược reset và "x phút trước" tự cập nhật realtime
  const [nowTick, setNowTick] = useState(Date.now());
  // Tự động kiểm tra theo chu kỳ (mặc định 60 giây)
  const [autoRefreshInterval, setAutoRefreshInterval] = useState<number>(() => {
    const saved = localStorage.getItem('anca_quota_autorefresh');
    const seconds = Number(saved);
    return saved !== null && [0, 30, 60, 120, 300].includes(seconds) ? seconds : 60;
  });
  const [autoRefreshPending, setAutoRefreshPending] = useState(false);

  // Thống kê Token cho card 2: Mặc định trong ngày (Today)
  const [tokenStats, setTokenStats] = useState<TokenUsageStatsSummary | null>(null);

  const loadTokenStats = async () => {
    if (!window.electronAPI?.getQuotaTokenStats || !mountedRef.current) return;
    if (tokenStatsStateRef.current.inFlight) {
      tokenStatsStateRef.current.pending = true;
      return;
    }
    tokenStatsStateRef.current.inFlight = true;
    try {
      do {
        tokenStatsStateRef.current.pending = false;
        const stats = await window.electronAPI.getQuotaTokenStats();
        if (!mountedRef.current) return;
        setTokenStats(stats);
      } while (tokenStatsStateRef.current.pending && isActiveRef.current && mountedRef.current);
    } catch (err) {
      console.error('Lỗi tải thống kê token:', err);
    } finally {
      tokenStatsStateRef.current.inFlight = false;
    }
  };

  const [viewMode, setViewMode] = useState<'table' | 'card'>(() => {
    const saved = localStorage.getItem('anca_quota_view_mode');
    return saved === 'card' ? 'card' : 'table';
  });

  const [groupMode, setGroupMode] = useState<'all' | 'grouped'>(() => {
    const saved = localStorage.getItem('anca_quota_group_mode');
    return saved === 'grouped' ? 'grouped' : 'all';
  });

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('anca_quota_collapsed_groups');
      if (!saved) return {};
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed as Record<string, boolean>;
    } catch {
      return {};
    }
  });

  const toggleGroup = (provider: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [provider]: !prev[provider] };
      try {
        localStorage.setItem('anca_quota_collapsed_groups', JSON.stringify(next));
      } catch {
        // bỏ qua lỗi quota localStorage
      }
      return next;
    });
  };


  const loadCockpitSnapshot = async (input: { offset: number; limit: number; search: string }, silent = false) => {
    const revision = ++cockpitRequest.current.revision;
    cockpitRequest.current.page = input;
    if (!silent) setCockpitLoading(true);
    setCockpitError(null);
    try {
      const snapshot = await window.electronAPI.getCockpitControlSnapshot(input);
      if (mountedRef.current && revision === cockpitRequest.current.revision) setCockpitSnapshot(snapshot);
    } catch {
      if (mountedRef.current && revision === cockpitRequest.current.revision) {
        setCockpitError('Không đọc được dữ liệu Cockpit. Dữ liệu lần đọc trước được giữ lại.');
      }
    } finally {
      if (mountedRef.current && revision === cockpitRequest.current.revision && !silent) setCockpitLoading(false);
    }
  };

  const requestCockpitQuotaRefresh = async () => {
    if (cockpitRequest.current.refreshing || cockpitLoading) return;
    cockpitRequest.current.refreshing = true;
    setCockpitLoading(true);
    try {
      const result = await window.electronAPI.requestCockpitRefresh();
      if (!mountedRef.current) return;
      showToast(result.message, result.success ? 'info' : 'error');
      await loadCockpitSnapshot(cockpitRequest.current.page);
    } catch {
      if (mountedRef.current) {
        setCockpitError('Chưa xác nhận được yêu cầu kiểm tra. Hãy đọc lại dữ liệu hoặc mở Cockpit.');
      }
    } finally {
      cockpitRequest.current.refreshing = false;
      if (mountedRef.current) setCockpitLoading(false);
    }
  };

  const openCockpitControl = async () => {
    try {
      const result = await window.electronAPI.openCockpitTools();
      if (mountedRef.current && !result.success) showToast(result.error || 'Không mở được Cockpit Tools.', 'error');
    } catch {
      if (mountedRef.current) showToast('Không mở được Cockpit Tools.', 'error');
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cockpitRequest.current.revision++;
    };
  }, []);
  useEffect(() => {
    if (!window.electronAPI.onCockpitChanged) return;
    return window.electronAPI.onCockpitChanged(() => {
      if (quotaSource !== 'cockpit' || cockpitRequest.current.refreshing) return;
      if (!isActiveRef.current) {
        dirtyRef.current.cockpit = true;
        return;
      }
      void loadCockpitSnapshot(cockpitRequest.current.page, true);
    });
  }, [quotaSource]);

  useEffect(() => {
    const handleSetSource = (e: Event) => {
      const customEvent = e as CustomEvent<string>;
      if (customEvent.detail === 'cockpit' || customEvent.detail === 'existing') {
        setQuotaSource(customEvent.detail);
        if (customEvent.detail === 'cockpit' && !cockpitLoading) {
          void loadCockpitSnapshot({ offset: 0, limit: 20, search: '' });
        }
      }
    };
    window.addEventListener('anca:set-quota-source', handleSetSource);
    return () => window.removeEventListener('anca:set-quota-source', handleSetSource);
  }, [cockpitLoading]);

  const loadAccounts = async (silent = false) => {
    if (!mountedRef.current) return;
    if (!silent && accountsCountRef.current === 0) setLoading(true);
    try {
      if (window.electronAPI?.syncCodexQuotaAccounts) {
        await window.electronAPI.syncCodexQuotaAccounts().catch(() => {});
      }
      if (window.electronAPI?.syncClaude2ApiQuotaAccounts) {
        await window.electronAPI.syncClaude2ApiQuotaAccounts().catch(() => {});
      }
      const items = await window.electronAPI.getQuotaAccounts();
      if (!mountedRef.current) return;
      setAccounts(items);
    } catch (err) {
      console.error('Lỗi tải danh sách quota:', err);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!isActive) return;
    setNowTick(Date.now());
    if (dirtyRef.current.accounts) {
      dirtyRef.current.accounts = false;
      void loadAccounts(accountsCountRef.current > 0);
    }
    if (dirtyRef.current.tokenStats) {
      dirtyRef.current.tokenStats = false;
      void loadTokenStats();
    }
    if (
      dirtyRef.current.cockpit &&
      quotaSourceRef.current === 'cockpit' &&
      !cockpitRequest.current.refreshing
    ) {
      dirtyRef.current.cockpit = false;
      void loadCockpitSnapshot(cockpitRequest.current.page, true);
    }
    return () => {
      dirtyRef.current.accounts = true;
      dirtyRef.current.tokenStats = true;
      if (quotaSourceRef.current === 'cockpit') {
        dirtyRef.current.cockpit = true;
      }
    };
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;
    const timer = setInterval(() => {
      setNowTick(Date.now());
      void loadTokenStats();
    }, 10000);
    return () => clearInterval(timer);
  }, [isActive]);

  useEffect(() => {
    if (!window.electronAPI?.onOmniRouteCallLog) return;
    const cleanup = window.electronAPI.onOmniRouteCallLog(() => {
      if (!isActiveRef.current) {
        dirtyRef.current.tokenStats = true;
        return;
      }
      void loadTokenStats();
    });
    return () => cleanup();
  }, []);

  useEffect(() => {
    if (!window.electronAPI?.getQuotaAutoRefreshInterval) return;
    window.electronAPI.getQuotaAutoRefreshInterval().then((saved) => {
      if (!mountedRef.current) return;
      if (typeof saved === 'number' && [0, 30, 60, 120, 300].includes(saved)) {
        setAutoRefreshInterval(saved);
        localStorage.setItem('anca_quota_autorefresh', String(saved));
      }
    }).catch(() => {});
  }, []);

  const handleAutoRefreshChange = async (seconds: number) => {
    if (autoRefreshPending) return;
    setAutoRefreshPending(true);
    try {
      const saved = await window.electronAPI.setQuotaAutoRefreshInterval(seconds);
      if (!mountedRef.current) return;
      setAutoRefreshInterval(saved);
      localStorage.setItem('anca_quota_autorefresh', String(saved));
      showToast(saved > 0 ? `Đã bật kiểm tra hạn mức Anca / OmniRoute và Cockpit mỗi ${saved} giây` : 'Đã tắt tự kiểm tra hạn mức', 'info');
    } catch {
      if (mountedRef.current) showToast('Không lưu được lịch tự kiểm tra hạn mức.', 'error');
    } finally {
      if (mountedRef.current) setAutoRefreshPending(false);
    }
  };

  const copyText = (text: string, identifier: string, label = 'dữ liệu') => {
    navigator.clipboard.writeText(text);
    setCopiedKey(identifier);
    showToast(`Đã sao chép ${label}`, 'success');
    setTimeout(() => {
      if (mountedRef.current) setCopiedKey(null);
    }, 1500);
  };

  const parseSnapshot = (acc: QuotaAccount): QuotaSnapshot | null => {
    if (!acc.quotaData) return null;
    try {
      return JSON.parse(acc.quotaData) as QuotaSnapshot;
    } catch {
      return null;
    }
  };

  const activeChatGPTEmailsSet = useMemo(() => {
    if (!chatgptAccounts) return null;
    const set = new Set<string>();
    chatgptAccounts.forEach((acc) => {
      if (!acc.is_archived && acc.status === 'ACTIVE' && !acc.deleted_at) {
        if (acc.current_email) set.add(acc.current_email.trim().toLowerCase());
      }
    });
    return set;
  }, [chatgptAccounts]);

  const visibleAccounts = useMemo(() => {
    if (!activeChatGPTEmailsSet) return accounts;
    return accounts.filter((acc) => {
      if (acc.provider === 'codex') {
        return activeChatGPTEmailsSet.has(acc.name.trim().toLowerCase());
      }
      return true;
    });
  }, [accounts, activeChatGPTEmailsSet]);

  const filteredAccounts = visibleAccounts.filter((acc) => {
    if (providerFilter !== 'ALL' && acc.provider !== providerFilter) return false;
    if (statusFilter !== 'ALL') {
      const st = acc.lastStatus || 'UNKNOWN';
      if (st !== statusFilter) return false;
    }
    if (search.trim() !== '') {
      const q = search.toLowerCase();
      const matchName = acc.name.toLowerCase().includes(q);
      const matchNote = acc.note?.toLowerCase().includes(q);
      const matchProvider = acc.provider.toLowerCase().includes(q);
      if (!matchName && !matchNote && !matchProvider) return false;
    }
    return true;
  });

  const groupedAccounts = useMemo(() => {
    return PROVIDER_ORDER.map((provider) => ({
      provider,
      accounts: filteredAccounts.filter((acc) => acc.provider === provider),
    })).filter((group) => group.accounts.length > 0);
  }, [filteredAccounts]);

  const commandCount = visibleAccounts.filter((a) => a.provider === 'commandcode').length;
  const codexCount = visibleAccounts.filter((a) => a.provider === 'codex').length;
  const opencodeCount = visibleAccounts.filter((a) => a.provider === 'opencode').length;
  const claudeCount = visibleAccounts.filter((a) => a.provider === 'claude').length;
  const okCount = visibleAccounts.filter((a) => a.lastStatus === 'OK').length;
  const exhaustedCount = visibleAccounts.filter((a) => a.lastStatus === 'EXHAUSTED').length;
  const lastQuotaSyncAt = visibleAccounts.reduce<number | null>((latest, account) => {
    const checkedAt = account.lastCheckedAt;
    return checkedAt && (!latest || checkedAt > latest) ? checkedAt : latest;
  }, null);

  const currentTokenStats = useMemo(() => {
    const emptyStats = {
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      callsCount: 0,
      periodLabel: 'Hôm nay',
    };
    if (!tokenStats) {
      return emptyStats;
    }
    return tokenStats.today || emptyStats;
  }, [tokenStats]);

  const handleSubmit = async (input: CreateQuotaAccountInput | UpdateQuotaAccountInput, id?: number) => {
    if (id) {
      await window.electronAPI.updateQuotaAccount(id, input as UpdateQuotaAccountInput);
      if (!mountedRef.current) return;
      showToast('Đã cập nhật tài khoản quota', 'success');
      await loadAccounts();
      if (mountedRef.current) void handleCheck(id);
    } else {
      const created = await window.electronAPI.createQuotaAccount(input as CreateQuotaAccountInput);
      if (!mountedRef.current) return;
      showToast('Đã thêm tài khoản quota', 'success');
      await loadAccounts();
      const createdId = typeof created === 'object' && created !== null && 'id' in created ? (created as QuotaAccount).id : Number(created);
      if (mountedRef.current && createdId) {
        void handleCheck(createdId);
      }
    }
  };

  const handleCheck = async (id: number) => {
    setCheckingId(id);
    try {
      const snap = (await window.electronAPI.checkQuotaAccount(id)) as QuotaSnapshot;
      if (!mountedRef.current) return;
      if (snap.status === 'ERROR') {
        showToast(snap.errorMessage?.slice(0, 100) || 'Lỗi kiểm tra quota', 'error');
      } else if (snap.status === 'UNKNOWN') {
        showToast(snap.errorMessage || 'Chưa có kết quả quota mới.', 'info');
      } else if (snap.status === 'EXHAUSTED') {
        showToast('Quota đã hết (chạm ngưỡng limit)', 'error');
      } else {
        showToast('Đã cập nhật quota thành công', 'success');
      }
      await loadAccounts();
    } catch (err: any) {
      if (mountedRef.current) showToast(err?.message || 'Có lỗi khi check', 'error');
    } finally {
      if (mountedRef.current) setCheckingId(null);
    }
  };

  const openBrowserSession = async (account: QuotaAccount) => {
    try {
      const state = await window.electronAPI.getQuotaBrowserState(account.id);
      if (mountedRef.current) setBrowserSession({ account, state });
    } catch {
      if (mountedRef.current) showToast('Không tải được trạng thái kết nối trình duyệt.', 'error');
    }
  };

  useEffect(() => {
    if (!window.electronAPI?.onQuotaBrowserUpdated) return;
    return window.electronAPI.onQuotaBrowserUpdated(() => {
      if (!isActiveRef.current) {
        dirtyRef.current.accounts = true;
        return;
      }
      void loadAccounts(accountsCountRef.current > 0);
    });
  }, []);

  const handleCheckAll = async () => {
    setCheckingAll(true);
    try {
      const p = providerFilter === 'ALL' ? undefined : providerFilter;
      const res = await window.electronAPI.checkAllQuotaAccounts(p);
      if (!mountedRef.current) return;
      showToast(
        `Hoàn tất: ${res.success} thành công, ${res.failed} lỗi`,
        res.failed > 0 ? 'error' : 'success'
      );
      await loadAccounts();
    } catch (err: any) {
      if (mountedRef.current) showToast(err?.message || 'Lỗi kiểm tra toàn bộ', 'error');
    } finally {
      if (mountedRef.current) setCheckingAll(false);
    }
  };

  const handleDelete = async (id: number, name: string) => {
    if (confirm(`Xác nhận xóa tài khoản quota "${name}"?`)) {
      await window.electronAPI.deleteQuotaAccount(id);
      if (!mountedRef.current) return;
      showToast('Đã xóa tài khoản', 'success');
      await loadAccounts();
    }
  };
  return {
    quotaSource, setQuotaSource,
    cockpitSnapshot, setCockpitSnapshot,
    cockpitLoading, setCockpitLoading,
    cockpitError, setCockpitError,
    browserSession, setBrowserSession,
    accounts, setAccounts,
    loading, setLoading,
    modalOpen, setModalOpen,
    editAccount, setEditAccount,
    checkingAll, setCheckingAll,
    checkingId, setCheckingId,
    providerFilter, setProviderFilter,
    statusFilter, setStatusFilter,
    search, setSearch,
    copiedKey, setCopiedKey,
    nowTick, setNowTick,
    autoRefreshInterval, setAutoRefreshInterval,
    autoRefreshPending, setAutoRefreshPending,
    tokenStats, setTokenStats,
    loadTokenStats,
    viewMode, setViewMode,
    groupMode, setGroupMode,
    collapsedGroups, setCollapsedGroups,
    toggleGroup,
    loadCockpitSnapshot,
    requestCockpitQuotaRefresh,
    openCockpitControl,
    loadAccounts,
    handleAutoRefreshChange,
    copyText,
    parseSnapshot,
    activeChatGPTEmailsSet,
    visibleAccounts,
    filteredAccounts,
    groupedAccounts,
    commandCount, codexCount, opencodeCount, claudeCount,
    okCount, exhaustedCount, lastQuotaSyncAt,
    currentTokenStats,
    handleSubmit, handleCheck, openBrowserSession,
    handleCheckAll, handleDelete,
    showToast,
  };
}
