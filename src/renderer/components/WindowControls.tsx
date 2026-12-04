import React, { useEffect, useState } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';

export const WindowControls: React.FC = () => {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!window.electronAPI?.isWindowMaximized) return;

    window.electronAPI.isWindowMaximized().then((maximized) => {
      setIsMaximized(maximized);
    });

    const unsubscribe = window.electronAPI.onWindowMaximizeChange((maximized) => {
      setIsMaximized(maximized);
    });

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const handleMinimize = () => {
    window.electronAPI?.minimizeWindow?.();
  };

  const handleToggleMaximize = async () => {
    if (!window.electronAPI?.toggleMaximizeWindow) return;
    const maximized = await window.electronAPI.toggleMaximizeWindow();
    setIsMaximized(maximized);
  };

  const handleClose = () => {
    window.electronAPI?.closeWindow?.();
  };

  const buttonBaseClass =
    'h-full w-[46px] flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-700/50 transition-colors app-region-no-drag no-press';

  return (
    <div className="flex items-center h-9 select-none">
      <button
        type="button"
        onClick={handleMinimize}
        className={buttonBaseClass}
        title="Thu nhỏ"
        aria-label="Minimize"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={handleToggleMaximize}
        className={buttonBaseClass}
        title={isMaximized ? 'Khôi phục kích thước' : 'Phóng to'}
        aria-label={isMaximized ? 'Restore' : 'Maximize'}
      >
        {isMaximized ? (
          <Copy className="w-3.5 h-3.5 rotate-90" />
        ) : (
          <Square className="w-3.5 h-3.5" />
        )}
      </button>

      <button
        type="button"
        onClick={handleClose}
        className="h-full w-[46px] flex items-center justify-center text-slate-400 hover:text-white hover:bg-red-600 transition-colors app-region-no-drag no-press"
        title="Đóng"
        aria-label="Close"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
