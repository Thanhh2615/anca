import { useCallback, useEffect, useRef, useState } from 'react';
import type { CockpitControlSnapshot } from '../../shared/cockpit';
import { CockpitControlPanel } from '../components/CockpitControlPanel';

export function CockpitTab() {
  const [snapshot, setSnapshot] = useState<CockpitControlSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef({ revision: 0, refreshing: false, page: { offset: 0, limit: 20, search: '' } });

  const loadSnapshot = useCallback(async (input: { offset: number; limit: number; search: string }) => {
    const revision = ++requestRef.current.revision;
    requestRef.current.page = input;
    setLoading(true);
    setError(null);
    try {
      const snap = await window.electronAPI.getCockpitControlSnapshot(input);
      if (revision === requestRef.current.revision) {
        setSnapshot(snap);
      }
    } catch {
      if (revision === requestRef.current.revision) {
        setError('Không đọc được dữ liệu Cockpit. Dữ liệu lần đọc trước được giữ lại.');
      }
    } finally {
      if (revision === requestRef.current.revision) {
        setLoading(false);
      }
    }
  }, []);

  const requestRefresh = useCallback(async () => {
    if (requestRef.current.refreshing || loading) return;
    requestRef.current.refreshing = true;
    setLoading(true);
    try {
      await window.electronAPI.requestCockpitRefresh();
      await loadSnapshot(requestRef.current.page);
    } catch {
      setError('Chưa xác nhận được yêu cầu kiểm tra. Hãy đọc lại dữ liệu hoặc mở Cockpit.');
    } finally {
      requestRef.current.refreshing = false;
      setLoading(false);
    }
  }, [loading, loadSnapshot]);

  const openCockpit = useCallback(async () => {
    try {
      const result = await window.electronAPI.openCockpitTools();
      if (!result.success && result.error) {
        console.error('[CockpitTab] Failed to open Cockpit:', result.error);
      }
    } catch (e) {
      console.error('[CockpitTab] Failed to open Cockpit Tools:', e);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot({ offset: 0, limit: 20, search: '' });
    return () => {
      requestRef.current.revision++;
    };
  }, [loadSnapshot]);

  useEffect(() => {
    if (!window.electronAPI.onCockpitChanged) return;
    return window.electronAPI.onCockpitChanged(() => {
      if (!requestRef.current.refreshing) {
        void loadSnapshot(requestRef.current.page);
      }
    });
  }, [loadSnapshot]);

  return (
    <div className="space-y-3">
      <CockpitControlPanel
        snapshot={snapshot}
        loading={loading}
        error={error}
        onLoad={(input) => { void loadSnapshot(input); }}
        onRequestRefresh={() => { void requestRefresh(); }}
        onOpenCockpit={() => { void openCockpit(); }}
      />
    </div>
  );
}
