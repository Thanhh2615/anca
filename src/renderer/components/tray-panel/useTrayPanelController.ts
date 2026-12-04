import React, { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type {
  TrayPanelAction,
  TrayPanelMode,
  TrayPanelResizeCorner,
  TrayPanelSnapshot,
} from '../../../shared/tray-panel';

export type TrayProviderFilter = 'ALL' | 'codex' | 'claude' | 'commandcode' | 'opencode';

interface WindowRegionStyle extends CSSProperties {
  WebkitAppRegion: 'drag' | 'no-drag';
}
const resizeHandleStyle: WindowRegionStyle = { WebkitAppRegion: 'no-drag' };

function readInitialPanelMode(): TrayPanelMode {
  let mode: TrayPanelMode = 'full';
  try {
    const saved = localStorage.getItem('tray-panel:mode') as TrayPanelMode | null;
    if (saved === 'micro' || saved === 'mini' || saved === 'full') {
      mode = saved;
    } else {
      mode = localStorage.getItem('tray-panel:collapsed') === 'true' ? 'mini' : 'full';
    }
  } catch {
    mode = 'full';
  }
  if (typeof window !== 'undefined' && window.innerHeight > 0) {
    // Prevent mounting Full auto-focus lookup in a 130px Micro window or trapping Full height at 130px.
    if (window.innerHeight <= 220) return 'micro';
    if (mode === 'micro' && window.innerHeight >= 550) return 'full';
  }
  return mode;
}

export function useTrayPanelController() {
  const [snapshot, setSnapshot] = useState<TrayPanelSnapshot | null>(null);
  const [actionError, setActionError] = useState('');
  const [checkingAccountIds, setCheckingAccountIds] = useState<number[]>([]);
  const [isHovered, setIsHovered] = useState(false);
  const [quotaTab, setQuotaTab] = useState<'accounts' | 'cockpit'>(() => {
    try {
      return (localStorage.getItem('tray-panel:quota-tab') as 'accounts' | 'cockpit') || 'accounts';
    } catch {
      return 'accounts';
    }
  });
  const [providerFilter, setProviderFilterState] = useState<TrayProviderFilter>(() => {
    try {
      const saved = localStorage.getItem('tray-panel:provider-filter') as TrayProviderFilter | null;
      if (saved && ['ALL', 'codex', 'claude', 'commandcode', 'opencode'].includes(saved)) {
        return saved;
      }
      return 'ALL';
    } catch {
      return 'ALL';
    }
  });
  const [accountIndex, setAccountIndex] = useState(0);
  const [cockpitRefreshing, setCockpitRefreshing] = useState(false);

  const [translucent, setTranslucent] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('tray-panel:translucent');
      return saved === 'true';
    } catch {
      return false;
    }
  });
  const [panelMode, setPanelMode] = useState<TrayPanelMode>(readInitialPanelMode);
  const [collapsed, setCollapsed] = useState<boolean>(() => readInitialPanelMode() !== 'full');
  const quotaList = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const accountCardRefs = useRef<Array<HTMLElement | null>>([]);
  const lastCockpitUpdatedAtRef = useRef<number | null>(null);

  const [dimensions, setDimensions] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 408,
    height: typeof window !== 'undefined' ? window.innerHeight : 430,
  });

  const isDraggingRef = useRef(false);
  const activeCornerRef = useRef<TrayPanelResizeCorner | null>(null);
  const lastMousePosRef = useRef<{ screenX: number; screenY: number }>({ screenX: 0, screenY: 0 });
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    const handleResize = () => {
      setDimensions({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const handleGlobalPointerMove = (event: PointerEvent) => {
      if (!isDraggingRef.current || !activeCornerRef.current) return;
      lastMousePosRef.current = { screenX: event.screenX, screenY: event.screenY };

      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          if (!isDraggingRef.current || !activeCornerRef.current) return;
          if (window.trayPanelAPI?.resizeCorner) {
            void window.trayPanelAPI.resizeCorner({
              corner: activeCornerRef.current,
              screenX: lastMousePosRef.current.screenX,
              screenY: lastMousePosRef.current.screenY,
              phase: 'move',
            });
          }
        });
      }
    };

    const handleGlobalPointerUp = () => {
      if (!isDraggingRef.current || !activeCornerRef.current) return;
      const corner = activeCornerRef.current;
      isDraggingRef.current = false;
      activeCornerRef.current = null;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }

      if (window.trayPanelAPI?.resizeCorner) {
        void window.trayPanelAPI.resizeCorner({
          corner,
          screenX: lastMousePosRef.current.screenX,
          screenY: lastMousePosRef.current.screenY,
          phase: 'end',
        });
      }
    };

    window.addEventListener('pointermove', handleGlobalPointerMove);
    window.addEventListener('pointerup', handleGlobalPointerUp);
    window.addEventListener('pointercancel', handleGlobalPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleGlobalPointerMove);
      window.removeEventListener('pointerup', handleGlobalPointerUp);
      window.removeEventListener('pointercancel', handleGlobalPointerUp);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const handleResizePointerDown = (corner: TrayPanelResizeCorner, event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    isDraggingRef.current = true;
    activeCornerRef.current = corner;
    lastMousePosRef.current = { screenX: event.screenX, screenY: event.screenY };

    if (window.trayPanelAPI?.resizeCorner) {
      void window.trayPanelAPI.resizeCorner({
        corner,
        screenX: event.screenX,
        screenY: event.screenY,
        phase: 'start',
      });
    }
  };

  const handleResetSize = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (window.trayPanelAPI?.resetSize) {
      void window.trayPanelAPI.resetSize();
    }
  };

  const baseWidth = panelMode === 'micro' ? 540 : 408;
  const baseHeight = panelMode === 'micro' ? 130 : 430;
  const contentScale = panelMode === 'micro'
    ? Math.min(Math.max(1, dimensions.width - 2) / baseWidth, Math.max(1, dimensions.height - 2) / baseHeight)
    : panelMode === 'mini'
    ? Math.max(0.75, dimensions.width / baseWidth)
    : 1;
  const cornerResizeStyle: WindowRegionStyle = { ...resizeHandleStyle, zoom: panelMode === 'micro' ? contentScale : 1 };

  useEffect(() => {
    const resetScrollContainers = () => {
      if (mainRef.current) mainRef.current.scrollTop = 0;
      if (wrapperRef.current) wrapperRef.current.scrollTop = 0;
    };
    const syncModePreference = (mode: TrayPanelMode, isCol: boolean) => {
      setPanelMode(mode);
      setCollapsed(isCol);
      try {
        localStorage.setItem('tray-panel:mode', mode);
        localStorage.setItem('tray-panel:collapsed', String(isCol));
      } catch {}
    };
    const unsubscribeSnapshot = window.trayPanelAPI.onSnapshot((nextSnapshot) => {
      setSnapshot(nextSnapshot);
      if (nextSnapshot?.panelMode !== undefined) {
        syncModePreference(nextSnapshot.panelMode, nextSnapshot.panelMode !== 'full');
      } else if (nextSnapshot?.collapsed !== undefined) {
        setCollapsed(nextSnapshot.collapsed);
        setPanelMode((prev) => {
          const inferredMode: TrayPanelMode = nextSnapshot.collapsed ? (prev === 'micro' ? 'micro' : 'mini') : 'full';
          try {
            localStorage.setItem('tray-panel:collapsed', String(nextSnapshot.collapsed));
            localStorage.setItem('tray-panel:mode', inferredMode);
          } catch {}
          return inferredMode;
        });
      }
      const cockpitUpdatedAt = nextSnapshot?.cockpit?.pool?.quota?.updatedAt ?? null;
      if (cockpitUpdatedAt !== lastCockpitUpdatedAtRef.current) {
        if (cockpitUpdatedAt !== null) {
          setActionError('');
        }
        lastCockpitUpdatedAtRef.current = cockpitUpdatedAt;
      }
    });
    const unsubscribeHidden = window.trayPanelAPI.onHidden?.(() => {
      setActionError('');
      resetScrollContainers();
    });
    return () => {
      unsubscribeSnapshot();
      unsubscribeHidden?.();
    };
  }, []);
  useEffect(() => {
    if (snapshot?.panelMode !== undefined && snapshot.panelMode !== panelMode) {
      setPanelMode(snapshot.panelMode);
      setCollapsed(snapshot.panelMode !== 'full');
      try {
        localStorage.setItem('tray-panel:mode', snapshot.panelMode);
        localStorage.setItem('tray-panel:collapsed', String(snapshot.panelMode !== 'full'));
      } catch {}
    } else if (snapshot?.collapsed !== undefined && snapshot.collapsed !== collapsed) {
      setCollapsed(snapshot.collapsed);
      const inferredMode = snapshot.collapsed ? (panelMode === 'micro' ? 'micro' : 'mini') : 'full';
      setPanelMode(inferredMode);
      try {
        localStorage.setItem('tray-panel:collapsed', String(snapshot.collapsed));
        localStorage.setItem('tray-panel:mode', inferredMode);
      } catch {}
    }
    if (mainRef.current) mainRef.current.scrollTop = 0;
    if (wrapperRef.current) wrapperRef.current.scrollTop = 0;
  }, [snapshot?.panelMode, snapshot?.collapsed]);

  useEffect(() => {
    if (snapshot?.translucent !== undefined && snapshot.translucent !== translucent) {
      setTranslucent(snapshot.translucent);
      try {
        localStorage.setItem('tray-panel:translucent', String(snapshot.translucent));
      } catch {}
    }
  }, [snapshot?.translucent]);

  useEffect(() => {
    const handleBlur = () => {
      setIsHovered(false);
      void window.trayPanelAPI?.setHovered?.(false);
    };
    window.addEventListener('blur', handleBlur);
    return () => window.removeEventListener('blur', handleBlur);
  }, []);

  const switchQuotaTab = (tab: 'accounts' | 'cockpit') => {
    setActionError('');
    setQuotaTab(tab);
    try {
      localStorage.setItem('tray-panel:quota-tab', tab);
    } catch {}
  };

  const accounts = snapshot?.accounts ?? [];
  const filteredAccounts = providerFilter === 'ALL'
    ? accounts
    : accounts.filter((acc) => acc.provider === providerFilter);
  const safeAccountIndex =
    filteredAccounts.length > 0 ? Math.min(Math.max(0, accountIndex), filteredAccounts.length - 1) : 0;
  const targetAccount = filteredAccounts[safeAccountIndex] ?? null;

  const providerCounts = {
    ALL: accounts.length,
    codex: accounts.filter((a) => a.provider === 'codex').length,
    claude: accounts.filter((a) => a.provider === 'claude').length,
    commandcode: accounts.filter((a) => a.provider === 'commandcode').length,
    opencode: accounts.filter((a) => a.provider === 'opencode').length,
  };

  const setProviderFilter = (filter: TrayProviderFilter) => {
    setProviderFilterState(filter);
    setAccountIndex(0);
    try {
      localStorage.setItem('tray-panel:provider-filter', filter);
    } catch {}
  };

  useEffect(() => {
    if (snapshot?.recentAccountEmail) {
      const email = snapshot.recentAccountEmail.trim().toLowerCase();
      const indexInFiltered = filteredAccounts.findIndex(
        (a) => a.name.trim().toLowerCase() === email
      );
      if (indexInFiltered >= 0) {
        setAccountIndex(indexInFiltered);
      } else {
        const matchInAll = accounts.find(
          (a) => a.name.trim().toLowerCase() === email
        );
        if (matchInAll) {
          setProviderFilter(matchInAll.provider);
          const indexInProvider = accounts
            .filter((a) => a.provider === matchInAll.provider)
            .findIndex((a) => a.name.trim().toLowerCase() === email);
          setAccountIndex(Math.max(0, indexInProvider));
        } else {
          setAccountIndex(0);
        }
      }
    }
    quotaList.current?.scrollTo({ top: 0 });
  }, [snapshot?.recentAccountEmail]);

  const scrollToAccountCard = (index: number) => {
    const container = quotaList.current;
    const card = accountCardRefs.current[index];
    if (!container || !card) return;
    const containerRect = container.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const targetTop = container.scrollTop + (cardRect.top - containerRect.top);
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  };

  useEffect(() => {
    if (collapsed || quotaTab !== 'accounts') return;
    scrollToAccountCard(safeAccountIndex);
  }, [safeAccountIndex, collapsed, quotaTab]);

  const handlePrevAccount = () => {
    if (filteredAccounts.length <= 1) return;
    const nextIndex = safeAccountIndex <= 0 ? filteredAccounts.length - 1 : safeAccountIndex - 1;
    setAccountIndex(nextIndex);
    if (!collapsed && quotaTab === 'accounts') {
      scrollToAccountCard(nextIndex);
    }
  };
  const handleNextAccount = () => {
    if (filteredAccounts.length <= 1) return;
    const nextIndex = safeAccountIndex >= filteredAccounts.length - 1 ? 0 : safeAccountIndex + 1;
    setAccountIndex(nextIndex);
    if (!collapsed && quotaTab === 'accounts') {
      scrollToAccountCard(nextIndex);
    }
  };

  const handleRefreshCockpit = async () => {
    if (cockpitRefreshing) return;
    setCockpitRefreshing(true);
    setActionError('');
    try {
      if (window.trayPanelAPI.refreshCockpit) {
        const result = await window.trayPanelAPI.refreshCockpit();
        if (!result.success && result.message) {
          setActionError(result.message);
        }
      }
    } catch {
      setActionError('Không gửi được yêu cầu kiểm tra Cockpit.');
    } finally {
      setCockpitRefreshing(false);
    }
  };

  const handleOpenCockpitTools = async () => {
    setActionError('');
    try {
      if (window.trayPanelAPI.openCockpit) {
        await window.trayPanelAPI.openCockpit();
      } else {
        await window.trayPanelAPI.act('open-cockpit');
      }
    } catch {
      setActionError('Không mở được Cockpit Tools.');
    }
  };

  const latestCall = snapshot?.recentCalls[0] ?? null;
  const notice = actionError || snapshot?.checkError;

  const handlePointerEnter = () => {
    setIsHovered(true);
    void window.trayPanelAPI?.setHovered?.(true);
  };

  const handlePointerLeave = (e: React.PointerEvent) => {
    if (!e.relatedTarget) {
      setIsHovered(false);
      void window.trayPanelAPI?.setHovered?.(false);
    }
  };

  const toggleTranslucent = async () => {
    setActionError('');
    const next = !translucent;
    setTranslucent(next);
    try {
      localStorage.setItem('tray-panel:translucent', String(next));
    } catch {}
    try {
      if (window.trayPanelAPI?.setTranslucent) {
        await window.trayPanelAPI.setTranslucent(next);
      }
    } catch {
      setActionError('Không lưu được tùy chọn độ mờ.');
    }
  };

  const switchMode = async (targetMode: TrayPanelMode) => {
    if (targetMode === panelMode) return;
    const isCol = targetMode !== 'full';
    setActionError('');
    try {
      if (window.trayPanelAPI?.setPanelMode) {
        await window.trayPanelAPI.setPanelMode(targetMode);
      } else if (window.trayPanelAPI?.setCollapsed) {
        await window.trayPanelAPI.setCollapsed(isCol);
      }
      setPanelMode(targetMode);
      setCollapsed(isCol);
      try {
        localStorage.setItem('tray-panel:mode', targetMode);
        localStorage.setItem('tray-panel:collapsed', String(isCol));
      } catch {}
      if (mainRef.current) mainRef.current.scrollTop = 0;
      if (wrapperRef.current) wrapperRef.current.scrollTop = 0;
    } catch {
      setActionError('Không lưu được tùy chọn kích thước cửa sổ.');
    }
  };

  const performAction = async (action: TrayPanelAction) => {
    setActionError('');
    try {
      await window.trayPanelAPI.act(action);
    } catch {
      setActionError('Không thực hiện được thao tác. Vui lòng thử lại.');
    }
  };

  const checkQuotas = async () => {
    setActionError('');
    try {
      await window.trayPanelAPI.checkQuotas();
    } catch {
      setActionError('Không kiểm tra được quota. Vui lòng thử lại.');
    }
  };

  const checkQuotaAccount = async (accountId: number) => {
    setActionError('');
    setCheckingAccountIds((current) =>
      current.includes(accountId) ? current : [...current, accountId]
    );
    try {
      await window.trayPanelAPI.checkQuotaAccount(accountId);
    } catch {
      setActionError('Không kiểm tra được quota của tài khoản này. Vui lòng thử lại.');
    } finally {
      setCheckingAccountIds((current) => current.filter((id) => id !== accountId));
    }
  };

  const checking = snapshot?.checking ?? false;
  return {
    snapshot, checkingAccountIds, isHovered, quotaTab, cockpitRefreshing,
    translucent, panelMode, collapsed, quotaList, mainRef, wrapperRef, accountCardRefs,
    dimensions, baseWidth, baseHeight, contentScale, cornerResizeStyle,
    switchQuotaTab, accounts, filteredAccounts, safeAccountIndex, targetAccount,
    providerFilter, setProviderFilter, providerCounts,
    handlePrevAccount, handleNextAccount,
    handleRefreshCockpit, handleOpenCockpitTools, latestCall, notice,
    handlePointerEnter, handlePointerLeave, toggleTranslucent, switchMode,
    performAction, checkQuotas, checkQuotaAccount, checking,
    handleResizePointerDown, handleResetSize, setAccountIndex, setActionError,
  };
}
