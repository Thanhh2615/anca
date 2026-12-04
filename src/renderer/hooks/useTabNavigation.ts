import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveTab } from '../../shared/types';

function readActiveTab(): ActiveTab {
  const rawTab = window.location.hash.slice(1);
  const tab = rawTab.split('?')[0];
  switch (tab) {
    case 'dashboard': case 'chatgpt': case 'antigravity': case 'cards':
    case 'logs': case 'omniroute': case 'quota': case 'omo-hybrid':
      return tab;
    case 'cockpit':
      return 'quota'; // Cockpit đã được tích hợp vào tab Quota
    default:
      return 'dashboard';
  }
}

export function useTabNavigation() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(readActiveTab);
  const selectedTab = useRef(activeTab);
  const initialQuotaSource = useRef<'existing' | 'cockpit'>('existing');

  useEffect(() => {
    // Replace the initial entry so Back cannot reach an empty startup route.
    window.history.replaceState(null, '', `#${selectedTab.current}`);
    const handleHistoryNavigation = () => {
      const tab = readActiveTab();
      selectedTab.current = tab;
      setActiveTab(tab);
    };
    window.addEventListener('popstate', handleHistoryNavigation);
    return () => window.removeEventListener('popstate', handleHistoryNavigation);
  }, []);

  const navigateToTab = useCallback((tab: ActiveTab, subSource?: string) => {
    const resolvedTab = (tab as string) === 'cockpit' ? 'quota' : tab;
    const effectiveSubSource = (tab as string) === 'cockpit' ? 'cockpit' : subSource;
    if (resolvedTab === 'quota' && (effectiveSubSource === 'existing' || effectiveSubSource === 'cockpit')) {
      initialQuotaSource.current = effectiveSubSource;
    }
    if (selectedTab.current !== resolvedTab) {
      // Same-document history lets the native mouse Back/Forward buttons work.
      window.history.pushState(null, '', `#${resolvedTab}`);
      selectedTab.current = resolvedTab;
      setActiveTab(resolvedTab);
    }
    if (effectiveSubSource && resolvedTab === 'quota') {
      window.dispatchEvent(new CustomEvent('anca:set-quota-source', { detail: effectiveSubSource }));
    }
  }, []);

  useEffect(() => window.electronAPI.onNavigateToTab?.((tab, subSource) => {
    navigateToTab(tab as ActiveTab, subSource);
  }), [navigateToTab]);

  return { activeTab, navigateToTab, initialQuotaSource: initialQuotaSource.current };
}
