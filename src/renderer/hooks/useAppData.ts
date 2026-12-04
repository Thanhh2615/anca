import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityLog,
  AntigravityAccount,
  BankCard,
  ChatGPTAccount,
  DashboardSummary,
  ExpiringAccountItem,
} from '../../shared/types';
import { CardVaultStatus } from '../../shared/card-vault';

const COCKPIT_SYNC_DEBOUNCE_MS = 200;
const COCKPIT_SYNC_COOLDOWN_MS = 10000;
const HEALTH_NOTE_MAX_LENGTH = 120;

function buildAccountsSignature(chatgpt: ChatGPTAccount[], antigravity: AntigravityAccount[]): string {
  return JSON.stringify([chatgpt, antigravity]);
}

function formatHealthCheckNote(error?: string): string {
  const firstLine = (error ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return 'Không đọc được dữ liệu Cockpit';
  const collapsed = firstLine.replace(/\s+/g, ' ');
  return collapsed.slice(0, HEALTH_NOTE_MAX_LENGTH);
}

export function useAppData() {
  const [chatgptAccounts, setChatgptAccounts] = useState<ChatGPTAccount[]>([]);
  const [antigravityAccounts, setAntigravityAccounts] = useState<AntigravityAccount[]>([]);
  const [cards, setCards] = useState<BankCard[]>([]);
  const [cardVaultStatus, setCardVaultStatus] = useState<CardVaultStatus | null>(null);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [expiringAccounts, setExpiringAccounts] = useState<ExpiringAccountItem[]>([]);
  const [appVersion, setAppVersion] = useState('');
  const [currentAiModel, setCurrentAiModel] = useState('');
  const [globalLoading, setGlobalLoading] = useState(true);
  const [pollingEnabled, setPollingEnabled] = useState(true);
  const [lastQuotaPollTime, setLastQuotaPollTime] = useState<string | null>(null);
  const [lastHealthCheckNote, setLastHealthCheckNote] = useState('');
  const refreshRequestState = useRef(0);
  const mountedRef = useRef(true);
  const accountsSignatureRef = useRef('');
  const consecutivePollFailuresRef = useRef(0);
  const cockpitSyncRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    inFlight: boolean;
    pendingWhileHidden: boolean;
    pendingQueued: boolean;
    lastSyncAt: number;
  }>({
    timer: null,
    inFlight: false,
    pendingWhileHidden: false,
    pendingQueued: false,
    lastSyncAt: 0,
  });

  const refreshAll = useCallback(async () => {
    cockpitSyncRef.current.pendingWhileHidden = false;
    const revision = ++refreshRequestState.current;
    try {
      const [accs, antiAccs, cardList, logList, dashSummary, expiring, vaultStat] = await Promise.all([
        window.electronAPI.getChatGPTAccounts(),
        window.electronAPI.getAntigravityAccounts(),
        window.electronAPI.getCards(),
        window.electronAPI.getActivityLogs(200),
        window.electronAPI.getDashboardSummary(),
        window.electronAPI.getExpiringTrialAccounts(),
        window.electronAPI.getCardVaultStatus ? window.electronAPI.getCardVaultStatus().catch(() => null) : Promise.resolve(null),
      ]);
      if (!mountedRef.current || revision !== refreshRequestState.current) return;
      const safeChatgpt = accs || [];
      const safeAntigravity = antiAccs || [];
      accountsSignatureRef.current = buildAccountsSignature(safeChatgpt, safeAntigravity);
      setChatgptAccounts(safeChatgpt);
      setAntigravityAccounts(safeAntigravity);
      setCards(cardList || []);
      setLogs(logList || []);
      setSummary(dashSummary);
      setExpiringAccounts(expiring || []);
      if (vaultStat) setCardVaultStatus(vaultStat);
    } catch (err) {
      console.error('Failed to refresh data:', err);
    } finally {
      if (mountedRef.current && revision === refreshRequestState.current) setGlobalLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    refreshAll();
    window.electronAPI.getAppVersion().then((version) => {
      if (mountedRef.current) setAppVersion(version);
    }).catch(() => {});
    window.electronAPI.getPollingState().then((enabled) => {
      if (mountedRef.current) setPollingEnabled(enabled);
    }).catch(() => {});
    window.electronAPI.inspectAncaAi?.().then(inspect => {
      if (mountedRef.current && inspect?.config?.model) setCurrentAiModel(inspect.config.model);
    }).catch(() => {});

    const cleanupQuotaListener = window.electronAPI.onQuotaUpdated((payload) => {
      if (!mountedRef.current) return;
      setLastQuotaPollTime(payload.at || new Date().toISOString());
      if (!payload.success) {
        consecutivePollFailuresRef.current += 1;
        setLastHealthCheckNote(
          consecutivePollFailuresRef.current >= 2 ? formatHealthCheckNote(payload.error) : '',
        );
      } else {
        consecutivePollFailuresRef.current = 0;
        setLastHealthCheckNote(
          payload.unknownCount ? `${payload.unknownCount} tài khoản chưa xác minh được` : '',
        );
      }
      if (payload.summary) {
        setSummary(payload.summary);
      }
      const revision = refreshRequestState.current;
      Promise.all([
        window.electronAPI.getChatGPTAccounts(),
        window.electronAPI.getAntigravityAccounts(),
      ]).then(([cgt, agy]) => {
        if (!mountedRef.current || revision !== refreshRequestState.current) return;
        const safeChatgpt = cgt || [];
        const safeAntigravity = agy || [];
        accountsSignatureRef.current = buildAccountsSignature(safeChatgpt, safeAntigravity);
        if (cgt) setChatgptAccounts(cgt);
        if (agy) setAntigravityAccounts(agy);
      }).catch(() => {});
    });

    const syncState = { active: true };

    const scheduleCockpitSync = (bypassCooldown: boolean) => {
      if (!syncState.active) return;
      if (document.hidden) {
        cockpitSyncRef.current.pendingWhileHidden = true;
        return;
      }
      if (cockpitSyncRef.current.timer !== null) {
        clearTimeout(cockpitSyncRef.current.timer);
      }
      const elapsed = Date.now() - cockpitSyncRef.current.lastSyncAt;
      const cooldownWait =
        !bypassCooldown && cockpitSyncRef.current.lastSyncAt > 0 && elapsed < COCKPIT_SYNC_COOLDOWN_MS
          ? COCKPIT_SYNC_COOLDOWN_MS - elapsed
          : 0;
      const delay = Math.max(COCKPIT_SYNC_DEBOUNCE_MS, cooldownWait);
      cockpitSyncRef.current.timer = setTimeout(() => {
        cockpitSyncRef.current.timer = null;
        void runCockpitInventorySync();
      }, delay);
    };

    const runCockpitInventorySync = async () => {
      if (!syncState.active) return;
      if (document.hidden) {
        cockpitSyncRef.current.pendingWhileHidden = true;
        return;
      }
      if (cockpitSyncRef.current.inFlight) {
        cockpitSyncRef.current.pendingQueued = true;
        return;
      }
      cockpitSyncRef.current.inFlight = true;
      cockpitSyncRef.current.lastSyncAt = Date.now();
      const revision = refreshRequestState.current;
      try {
        const [accs, antiAccs] = await Promise.all([
          window.electronAPI.getChatGPTAccounts(),
          window.electronAPI.getAntigravityAccounts(),
        ]);
        if (!syncState.active || !mountedRef.current || revision !== refreshRequestState.current) return;
        const safeChatgpt = accs || [];
        const safeAntigravity = antiAccs || [];
        const nextSignature = buildAccountsSignature(safeChatgpt, safeAntigravity);
        if (nextSignature === accountsSignatureRef.current) return;

        accountsSignatureRef.current = nextSignature;
        setChatgptAccounts(safeChatgpt);
        setAntigravityAccounts(safeAntigravity);

        const [dashSummary, expiring, logList] = await Promise.all([
          window.electronAPI.getDashboardSummary(),
          window.electronAPI.getExpiringTrialAccounts(),
          window.electronAPI.getActivityLogs(200),
        ]);
        if (!syncState.active || !mountedRef.current || revision !== refreshRequestState.current) return;
        setSummary(dashSummary);
        setExpiringAccounts(expiring || []);
        setLogs(logList || []);
      } catch (err) {
        console.error('Failed to synchronize Cockpit data:', err);
      } finally {
        cockpitSyncRef.current.inFlight = false;
        if (cockpitSyncRef.current.pendingQueued) {
          cockpitSyncRef.current.pendingQueued = false;
          scheduleCockpitSync(false);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden || !cockpitSyncRef.current.pendingWhileHidden) return;
      cockpitSyncRef.current.pendingWhileHidden = false;
      scheduleCockpitSync(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    const cleanupCockpitListener = window.electronAPI.onCockpitChanged?.(() => {
      scheduleCockpitSync(false);
    });

    return () => {
      syncState.active = false;
      mountedRef.current = false;
      if (cockpitSyncRef.current.timer !== null) {
        clearTimeout(cockpitSyncRef.current.timer);
        cockpitSyncRef.current.timer = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      cleanupQuotaListener();
      cleanupCockpitListener?.();
    };
  }, [refreshAll]);

  return {
    chatgptAccounts,
    antigravityAccounts,
    cards,
    cardVaultStatus,
    logs,
    summary,
    expiringAccounts,
    appVersion,
    currentAiModel,
    setCurrentAiModel,
    globalLoading,
    pollingEnabled,
    setPollingEnabled,
    lastQuotaPollTime,
    lastHealthCheckNote,
    refreshAll,
  };
}
