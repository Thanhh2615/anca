import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

async function renderApplication(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) throw new Error('Application root is missing.');
  const view = new URLSearchParams(window.location.search).get('view');
  const isTrayPanel = view === 'tray';
  const isTrayMenu = view === 'tray-menu';

  if (isTrayPanel) {
    document.title = 'Anca · Xem nhanh';
  } else if (isTrayMenu) {
    document.title = 'Anca · Menu';
    document.body.classList.remove('bg-canvas-bg');
    document.body.classList.add('bg-transparent');
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';
    root.classList.remove('h-full', 'w-full');
  } else {
    // Preference migration must not delay the first paint; the panel keeps its own loading state.
    void (async () => {
      try {
        const legacyInterval = Number(localStorage.getItem('anca_quota_autorefresh') ?? 60);
        const seconds = await window.electronAPI.getQuotaAutoRefreshInterval(
          [0, 30, 60, 120, 300].includes(legacyInterval) ? legacyInterval : 60,
        );
        localStorage.setItem('anca_quota_autorefresh', String(seconds));
      } catch (error) {
        console.error('[QuotaPollingService] Failed to initialize automatic quota preferences.', error);
      }
    })();
  }

  const Content = isTrayPanel
    ? (await import('./components/TrayPanel')).TrayPanel
    : isTrayMenu
    ? (await import('./components/TrayContextMenu')).TrayContextMenu
    : (await import('./App')).default;
  ReactDOM.createRoot(root).render(<React.StrictMode><Content /></React.StrictMode>);
}

void renderApplication();
