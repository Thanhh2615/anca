import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export class HybridTabBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    console.error('[HybridTabBoundary] Hybrid tab failed to load or render.', error);
  }

  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children;
    return <section role="alert" className="space-y-3 rounded-xl border border-amber-500/30 bg-canvas-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100"><AlertTriangle className="h-4 w-4 text-amber-300" />Không mở được Hybrid OmO</h2>
      <p className="text-xs leading-5 text-slate-400">Nội dung tab chưa tải được hoặc Anca vừa được cập nhật. Tải lại ứng dụng để mở bản hiện tại.</p>
      <button type="button" onClick={() => window.location.reload()} className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-400"><RefreshCw className="h-4 w-4" />Tải lại Anca</button>
    </section>;
  }
}
