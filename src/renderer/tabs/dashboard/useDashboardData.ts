import { useEffect, useState } from 'react';
import type { ExpiringAccountItem, OmniRouteCallLog, QuotaAccount } from '../../../shared/types';
import { useToast } from '../../components/Toast';
import { isOmniRouteActivityCall } from '../../../shared/omniroute-calls';

export const useDashboardData = () => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [callLogs, setCallLogs] = useState<OmniRouteCallLog[]>([]);
  const [quotaAccounts, setQuotaAccounts] = useState<QuotaAccount[]>([]);
  const [quotaViewMode, setQuotaViewMode] = useState<'flat' | 'grouped'>('flat');
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({
    codex: true,
    claude: true,
    opencode: true,
    commandcode: true,
  });
  const [, setTick] = useState(0);
  const { showToast } = useToast();

  const toggleProviderGroup = (providerKey: string) => {
    setExpandedProviders((prev) => ({
      ...prev,
      [providerKey]: !prev[providerKey],
    }));
  };

  // Cập nhật relative time mỗi 5 giây
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let isMounted = true;
    const loadQuotaAccounts = async () => {
      try {
        const accounts = await window.electronAPI.getQuotaAccounts();
        if (isMounted) setQuotaAccounts(accounts);
      } catch (error) {
        console.error('Không tải được quota trên tổng quan:', error);
      }
    };

    void loadQuotaAccounts();
    const timer = setInterval(() => void loadQuotaAccounts(), 30000);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, []);

  // Lắng nghe và tải danh sách call logs gần nhất
  useEffect(() => {
    let isMounted = true;
    if (window.electronAPI?.getOmniRouteRecentCalls) {
      window.electronAPI.getOmniRouteRecentCalls().then((logs) => {
        if (isMounted && Array.isArray(logs)) {
          setCallLogs(logs.filter(isOmniRouteActivityCall));
        }
      }).catch(() => {});
    }

    let cleanupListener: (() => void) | undefined;
    if (window.electronAPI?.onOmniRouteCallLog) {
      cleanupListener = window.electronAPI.onOmniRouteCallLog((newLog: OmniRouteCallLog) => {
        if (!isMounted || !isOmniRouteActivityCall(newLog)) return;
        setCallLogs((prev) => {
          const filtered = prev.filter((item) => item.id !== newLog.id);
          return [newLog, ...filtered].slice(0, 30);
        });
      });
    }

    return () => {
      isMounted = false;
      if (cleanupListener) cleanupListener();
    };
  }, []);

  const copyEmail = (email: string, type: ExpiringAccountItem['type'], id: number) => {
    navigator.clipboard.writeText(email);
    setCopiedId(`exp-${type}-${id}`);
    showToast(`Đã sao chép email: ${email}`, 'success');
    setTimeout(() => setCopiedId(null), 1500);
  };

  const copyQuotaAccount = (name: string, id: number) => {
    navigator.clipboard.writeText(name);
    setCopiedId(`quota-${id}`);
    showToast(`Đã sao chép: ${name}`, 'success');
    setTimeout(() => setCopiedId(null), 1500);
  };

  return {
    copiedId,
    callLogs,
    quotaAccounts,
    quotaViewMode,
    setQuotaViewMode,
    expandedProviders,
    toggleProviderGroup,
    copyEmail,
    copyQuotaAccount,
  };
};
