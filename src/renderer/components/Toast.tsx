import React, { createContext, useContext, useState, useCallback } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  type: ToastType;
  message: string;
  isExiting?: boolean;
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, isExiting: true } : t))
    );
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 150);
  }, []);

  const showToast = useCallback((message: string, type: ToastType = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    setToasts((prev) => [...prev.slice(-2), { id, type, message, isExiting: false }]);
    setTimeout(() => {
      dismissToast(id);
    }, 3000);
  }, [dismissToast]);

  const removeToast = (id: string) => {
    dismissToast(id);
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {/* Toast Overlay Container - Clean Pro Desktop Style */}
      <div className="fixed bottom-4 right-4 z-[9999] flex flex-col space-y-1.5 pointer-events-none max-w-sm w-full">
        {toasts.map((toast) => {
          let icon = <Info className="w-4 h-4 text-slate-400 shrink-0" />;
          let borderAccent = 'border-canvas-border';

          if (toast.type === 'success') {
            borderAccent = 'border-emerald-500/30';
            icon = <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />;
          } else if (toast.type === 'error') {
            borderAccent = 'border-rose-500/30';
            icon = <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />;
          }

          return (
            <div
              key={toast.id}
              role={toast.type === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-center justify-between px-3 py-2.5 rounded-lg bg-canvas-panel/95 border ${borderAccent} text-slate-200 shadow-modal backdrop-blur-md ${toast.isExiting ? 'animate-toast-out' : 'animate-toast-in'}`}
            >
              <div className="flex min-w-0 items-start space-x-2.5 text-xs font-medium">
                {icon}
                <span className="break-words select-text">{toast.message}</span>
              </div>
              <button
                onClick={() => removeToast(toast.id)}
                className="text-slate-500 hover:text-slate-300 ml-2 p-0.5 rounded transition-colors"
                title="Đóng thông báo"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return context;
};
