import { useCallback } from 'react';
import { AiSettingsPanel } from './AiSettingsPanel';
import { FeatureErrorBoundary } from './FeatureErrorBoundary';

export function AiSettingsDialog({ onClose }: { onClose: () => void }) {
  const attach = useCallback((node: HTMLDialogElement | null) => {
    if (node && !node.open) node.showModal();
  }, []);
  return (
    <dialog
      ref={attach}
      aria-label="Cấu hình AI Anca"
      onClose={onClose}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
      className="m-auto flex h-[min(650px,calc(100vh-40px))] w-[min(960px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-canvas-border bg-canvas-panel p-0 text-slate-200 shadow-modal backdrop:bg-black/75 backdrop:backdrop-blur-sm app-region-no-drag"
    >
      <FeatureErrorBoundary title="Cấu hình AI">
        <AiSettingsPanel onClose={onClose} />
      </FeatureErrorBoundary>
    </dialog>
  );
}
