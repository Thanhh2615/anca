import React from 'react';

export class FeatureErrorBoundary extends React.Component<{
  children: React.ReactNode;
  title: string;
}, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children;
    return <section role="alert" className="rounded-xl border border-amber-500/30 bg-canvas-card p-4 text-xs text-slate-300">
      Không mở được {this.props.title}. Tải lại Anca để thử lại.
    </section>;
  }
}
