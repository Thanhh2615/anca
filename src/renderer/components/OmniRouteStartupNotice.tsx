import React, { useEffect, useRef } from 'react';
import { useToast } from './Toast';
import type { OmniRouteStartupSnapshot } from '../../shared/omniroute-startup';

/** Announces a real OmniRoute launch and its final outcome; a reused server stays silent. */
export const OmniRouteStartupNotice: React.FC = () => {
  const { showToast } = useToast();
  const lastUpdatedAt = useRef(0);
  const progressAnnounced = useRef(false);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.onOmniRouteStartupStatus) return;
    let active = true;
    const announce = (snapshot: OmniRouteStartupSnapshot | null | undefined) => {
      if (!active || !snapshot || snapshot.updatedAt <= lastUpdatedAt.current) return;
      lastUpdatedAt.current = snapshot.updatedAt;
      if (snapshot.finished) {
        progressAnnounced.current = false;
        if (snapshot.phase === 'failed') showToast(snapshot.message, 'error');
        else if (snapshot.phase === 'ready' && snapshot.launched) showToast(snapshot.message, 'success');
        return;
      }
      if ((snapshot.phase === 'launching' || (snapshot.phase === 'waiting-ready' && snapshot.launched)) && !progressAnnounced.current) {
        progressAnnounced.current = true;
        showToast(snapshot.message, 'info');
      }
    };
    const unsubscribe = api.onOmniRouteStartupStatus(announce);
    void api.getOmniRouteStartupStatus?.().then(announce).catch(() => {});
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [showToast]);

  return null;
};
