const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (process.env.ANCA_RENDERER_CHURN_CHILD === '1') {
  const { app, BrowserWindow } = require('electron');
  const http = require('node:http');
  if (process.env.ANCA_CHURN_PROFILE) {
    app.setPath('userData', process.env.ANCA_CHURN_PROFILE);
  }
  const server = http.createServer((_, response) => response.end('<!doctype html><html><body><div id="root"></div></body></html>'));
  const deadline = setTimeout(() => {
    console.error('Renderer background churn test timed out');
    app.exit(1);
  }, 25000);

  app.whenReady().then(async () => {
    let win = null;
    try {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      win = new BrowserWindow({
        show: false,
        webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
      });
      await win.loadURL(`http://127.0.0.1:${server.address().port}`);
      const rootDir = path.resolve(__dirname, '..');

      const report = await win.webContents.executeJavaScript(`(async () => {
        const fs = require('node:fs');
        const assert = require('node:assert/strict');
        const ts = require(${JSON.stringify(path.join(rootDir, 'node_modules/typescript'))});
        const root = ${JSON.stringify(rootDir)};
        require.extensions['.tsx'] = (module, filename) => {
          const code = fs.readFileSync(filename, 'utf8');
          const out = ts.transpileModule(code, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2020,
              module: ts.ModuleKind.CommonJS,
              jsx: ts.JsxEmit.ReactJSX,
              esModuleInterop: true,
            },
          }).outputText;
          module._compile(out, filename);
        };
        require.extensions['.ts'] = require.extensions['.tsx'];
        require.extensions['.png'] = (module) => { module.exports = ''; };

        const React = require(root + '/node_modules/react');
        const { createRoot } = require(root + '/node_modules/react-dom/client');
        const { QuotaTab } = require(root + '/src/renderer/tabs/QuotaTab.tsx');
        const { ToastProvider } = require(root + '/src/renderer/components/Toast.tsx');
        const { Sidebar } = require(root + '/src/renderer/components/Sidebar.tsx');
        const { useAppData } = require(root + '/src/renderer/hooks/useAppData.ts');

        const docState = { hidden: true, focused: false };
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => docState.hidden });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (docState.hidden ? 'hidden' : 'visible') });
        document.hasFocus = () => docState.focused;

        const origSetInterval = window.setInterval.bind(window);
        const origClearInterval = window.clearInterval.bind(window);
        const activeIntervals = new Map();
        window.setInterval = (cb, delay, ...args) => {
          const id = origSetInterval(cb, delay, ...args);
          activeIntervals.set(id, { cb, delay: Number(delay) });
          return id;
        };
        window.clearInterval = (id) => {
          activeIntervals.delete(id);
          return origClearInterval(id);
        };
        const getActiveDelays = () => [...activeIntervals.values()].map((entry) => entry.delay);
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

        const counters = {
          syncCodex: 0,
          syncClaude: 0,
          getQuotaAccounts: 0,
          getTokenStats: 0,
          getCockpitSnapshot: 0,
          inspectAncaAi: 0,
          chatgpt: 0,
          antigravity: 0,
          cards: 0,
          logs: 0,
          summary: 0,
          expiring: 0,
          vault: 0,
        };
        let quotaBrowserListener = null;
        let callLogListener = null;
        let quotaUpdatedListener = null;
        let cockpitChangedListeners = [];
        let chatgptRows = [{ id: 1, original_email: 'a@example.com', current_email: 'a@example.com' }];

        window.electronAPI = {
          syncCodexQuotaAccounts: async () => { counters.syncCodex++; return { success: true, count: 0 }; },
          syncClaude2ApiQuotaAccounts: async () => { counters.syncClaude++; return { success: true, count: 1 }; },
          getQuotaAccounts: async () => { counters.getQuotaAccounts++; return []; },
          getQuotaTokenStats: async () => { counters.getTokenStats++; return { today: { totalTokens: 10, inputTokens: 5, outputTokens: 5, callsCount: 1, periodLabel: 'Hôm nay' } }; },
          getQuotaAutoRefreshInterval: async () => 60,
          getCockpitControlSnapshot: async (input) => { counters.getCockpitSnapshot++; return { observedAt: Date.now(), total: 0, offset: 0, limit: 20, accounts: [], pool: { configured: false, enabled: false, endpoint: null, accessScope: 'localhost', routingStrategy: null, memberCount: 0, pausedCount: 0, oauthRepresentativeId: null, oauthRepresentativeEmail: null, quota: null, connection: 'UNAVAILABLE' }, capabilities: { requestRefresh: false, editPool: false, bindOAuth: false }, warnings: [], ...input }; },
          onQuotaBrowserUpdated: (cb) => { quotaBrowserListener = cb; return () => { quotaBrowserListener = null; }; },
          onOmniRouteCallLog: (cb) => { callLogListener = cb; return () => { callLogListener = null; }; },
          onCockpitChanged: (cb) => { cockpitChangedListeners.push(cb); return () => { cockpitChangedListeners = cockpitChangedListeners.filter((item) => item !== cb); }; },
          onQuotaUpdated: (cb) => { quotaUpdatedListener = cb; return () => { quotaUpdatedListener = null; }; },
          inspectAncaAi: async () => { counters.inspectAncaAi++; return { config: { version: 1, revision: 1, source: 'omniroute', model: 'gpt-6.1-sol', thinking: 'low' }, models: [], endpoint: 'http://127.0.0.1:20130/v1', configured: true, warning: null }; },
          getChatGPTAccounts: async () => { counters.chatgpt++; return chatgptRows; },
          getAntigravityAccounts: async () => { counters.antigravity++; return [{ id: 2, google_email: 'b@example.com' }]; },
          getCards: async () => { counters.cards++; return [{ id: 3 }]; },
          getActivityLogs: async () => { counters.logs++; return []; },
          getDashboardSummary: async () => { counters.summary++; return { chatgptTotal: chatgptRows.length }; },
          getExpiringTrialAccounts: async () => { counters.expiring++; return []; },
          getCardVaultStatus: async () => { counters.vault++; return { configured: false }; },
          getAppVersion: async () => '1.0.0',
          getPollingState: async () => true,
        };

        const container = document.getElementById('root');
        const rootReact = createRoot(container);

        // 1) QuotaTab hidden lifecycle
        rootReact.render(React.createElement(ToastProvider, null, React.createElement(QuotaTab, { isActive: false, chatgptAccounts: [], initialQuotaSource: 'existing' })));
        await sleep(120);
        const quotaMountHiddenIntervals = getActiveDelays();
        const quotaAfterHiddenMount = {
          syncCodex: counters.syncCodex,
          syncClaude: counters.syncClaude,
          getQuotaAccounts: counters.getQuotaAccounts,
          getTokenStats: counters.getTokenStats,
        };
        quotaBrowserListener?.();
        callLogListener?.({ id: 'call-1', model: 'm', timestamp: new Date().toISOString(), status: '200' });
        await sleep(100);
        const quotaAfterHiddenEvents = {
          syncCodex: counters.syncCodex,
          syncClaude: counters.syncClaude,
          getQuotaAccounts: counters.getQuotaAccounts,
          getTokenStats: counters.getTokenStats,
        };

        // Switch QuotaTab to active
        rootReact.render(React.createElement(ToastProvider, null, React.createElement(QuotaTab, { isActive: true, chatgptAccounts: [], initialQuotaSource: 'existing' })));
        await sleep(120);
        const quotaAfterActivated = {
          syncClaude: counters.syncClaude,
          getQuotaAccounts: counters.getQuotaAccounts,
          getTokenStats: counters.getTokenStats,
          delays: getActiveDelays(),
        };
        const interval10s = [...activeIntervals.values()].find((entry) => entry.delay === 10000);
        assert.ok(interval10s, 'Active QuotaTab must register 10s display interval');
        const tokenCallsBeforeTick = counters.getTokenStats;
        interval10s.cb();
        await sleep(60);
        const tokenCallsAfterTick = counters.getTokenStats;

        // Deactivate QuotaTab again -> interval must be cleared
        rootReact.render(React.createElement(ToastProvider, null, React.createElement(QuotaTab, { isActive: false, chatgptAccounts: [], initialQuotaSource: 'existing' })));
        await sleep(80);
        const quotaIntervalsAfterDeactivate = getActiveDelays();
        rootReact.render(null);
        await sleep(50);

        // 2) Sidebar visibility/focus polling discipline
        docState.hidden = true;
        docState.focused = false;
        const sidebarBefore = counters.inspectAncaAi;
        rootReact.render(React.createElement(Sidebar, {
          activeTab: 'dashboard',
          onTabChange: () => {},
          counts: { chatgpt: 0, antigravity: 0, cards: 0 },
          onOpenAiSettings: () => {},
          onExport: () => {},
          onImport: () => {},
          appVersion: '1.0.0',
        }));
        await sleep(150);
        const sidebarAfterHiddenMount = counters.inspectAncaAi;
        const sidebarHiddenIntervals = getActiveDelays();
        await sleep(3200);
        const sidebarAfterHiddenWait = counters.inspectAncaAi;

        docState.hidden = false;
        docState.focused = true;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        await sleep(120);
        const sidebarAfterVisibleFocus = counters.inspectAncaAi;
        const sidebarVisibleIntervals = getActiveDelays();
        rootReact.render(null);
        await sleep(50);

        // 3) useAppData: COCKPIT_CHANGED coalescing/inventory diff + transient lastHealthCheckNote
        const DataProbe = () => {
          window.__appData = useAppData();
          return React.createElement('div', { id: 'app-data-probe' }, window.__appData.lastHealthCheckNote);
        };
        docState.hidden = false;
        docState.focused = true;
        const countersBeforeAppData = { ...counters };
        rootReact.render(React.createElement(DataProbe));
        await sleep(120);
        const afterInitialMount = {
          chatgpt: counters.chatgpt - countersBeforeAppData.chatgpt,
          antigravity: counters.antigravity - countersBeforeAppData.antigravity,
          cards: counters.cards - countersBeforeAppData.cards,
          logs: counters.logs - countersBeforeAppData.logs,
          summary: counters.summary - countersBeforeAppData.summary,
          expiring: counters.expiring - countersBeforeAppData.expiring,
          vault: counters.vault - countersBeforeAppData.vault,
        };

        // Burst of 5 COCKPIT_CHANGED events with unchanged accounts
        for (let i = 0; i < 5; i++) {
          cockpitChangedListeners.forEach((cb) => cb());
          await sleep(15);
        }
        await sleep(450);
        const afterUnchangedBurst = {
          chatgpt: counters.chatgpt - countersBeforeAppData.chatgpt,
          antigravity: counters.antigravity - countersBeforeAppData.antigravity,
          cards: counters.cards - countersBeforeAppData.cards,
          logs: counters.logs - countersBeforeAppData.logs,
          summary: counters.summary - countersBeforeAppData.summary,
          expiring: counters.expiring - countersBeforeAppData.expiring,
          vault: counters.vault - countersBeforeAppData.vault,
        };

        // Transient single quota poll error must not flash header warning; 2nd consecutive error must surface
        quotaUpdatedListener?.({ at: new Date().toISOString(), success: false, error: 'Cockpit timeout', unknownCount: 0 });
        await sleep(50);
        const noteAfterOneFailure = window.__appData.lastHealthCheckNote;
        quotaUpdatedListener?.({ at: new Date().toISOString(), success: false, error: 'Cockpit timeout', unknownCount: 0 });
        await sleep(50);
        const noteAfterTwoFailures = window.__appData.lastHealthCheckNote;
        quotaUpdatedListener?.({ at: new Date().toISOString(), success: true, unknownCount: 0 });
        await sleep(50);
        const noteAfterRecovery = window.__appData.lastHealthCheckNote;

        // Defer COCKPIT_CHANGED while hidden, flush on visibilitychange when account changed
        docState.hidden = true;
        docState.focused = false;
        chatgptRows = [
          { id: 1, original_email: 'a@example.com', current_email: 'a@example.com' },
          { id: 99, original_email: 'new@example.com', current_email: 'new@example.com' },
        ];
        const chatgptBeforeHiddenChange = counters.chatgpt;
        cockpitChangedListeners.forEach((cb) => cb());
        await sleep(400);
        const chatgptWhileHiddenChange = counters.chatgpt - chatgptBeforeHiddenChange;
        docState.hidden = false;
        docState.focused = true;
        document.dispatchEvent(new Event('visibilitychange'));
        await sleep(400);
        const appDataAccountCountAfterVisible = window.__appData.chatgptAccounts.length;
        const cardsAfterInventoryChange = counters.cards - countersBeforeAppData.cards;
        const summaryAfterInventoryChange = counters.summary - countersBeforeAppData.summary;

        rootReact.unmount();

        return {
          quotaMountHiddenIntervals,
          quotaAfterHiddenMount,
          quotaAfterHiddenEvents,
          quotaAfterActivated,
          tokenCallsBeforeTick,
          tokenCallsAfterTick,
          quotaIntervalsAfterDeactivate,
          sidebarDeltaMount: sidebarAfterHiddenMount - sidebarBefore,
          sidebarHiddenIntervals,
          sidebarDeltaHidden3_2s: sidebarAfterHiddenWait - sidebarAfterHiddenMount,
          sidebarDeltaVisibleFocus: sidebarAfterVisibleFocus - sidebarAfterHiddenWait,
          sidebarVisibleIntervals,
          afterInitialMount,
          afterUnchangedBurst,
          noteAfterOneFailure,
          noteAfterTwoFailures,
          noteAfterRecovery,
          chatgptWhileHiddenChange,
          appDataAccountCountAfterVisible,
          cardsAfterInventoryChange,
          summaryAfterInventoryChange,
        };
      })()`);

      assert.deepEqual(report.quotaMountHiddenIntervals, [], 'hidden QuotaTab must not register 10s interval on mount');
      assert.deepEqual(report.quotaAfterHiddenMount, { syncCodex: 0, syncClaude: 0, getQuotaAccounts: 0, getTokenStats: 0 }, 'hidden QuotaTab must not fire IPCs on mount');
      assert.deepEqual(report.quotaAfterHiddenEvents, { syncCodex: 0, syncClaude: 0, getQuotaAccounts: 0, getTokenStats: 0 }, 'hidden QuotaTab must defer browser/call-log events while inactive');
      assert.ok(report.quotaAfterActivated.getQuotaAccounts >= 1 && report.quotaAfterActivated.getTokenStats >= 1, 'activating QuotaTab must flush deferred refresh');
      assert.equal(report.quotaAfterActivated.delays.includes(10000), true, 'active QuotaTab must restore 10s interval');
      assert.ok(report.tokenCallsAfterTick > report.tokenCallsBeforeTick, 'active 10s tick must refresh token stats');
      assert.equal(report.quotaIntervalsAfterDeactivate.includes(10000), false, 'deactivating QuotaTab must clear 10s interval');

      assert.equal(report.sidebarHiddenIntervals.some((ms) => ms > 0 && ms < 10000), false, 'Sidebar must not register aggressive <10s interval while hidden');
      assert.equal(report.sidebarDeltaHidden3_2s, 0, 'Sidebar must not poll inspectAncaAi while hidden/unfocused');
      assert.equal(report.sidebarDeltaVisibleFocus, 1, 'Sidebar must coalesce visibilitychange+focus into 1 refresh');
      assert.equal(report.sidebarVisibleIntervals.some((ms) => ms > 0 && ms < 10000), false, 'Sidebar visible interval must remain >=10s');

      assert.deepEqual(report.afterInitialMount, { chatgpt: 1, antigravity: 1, cards: 1, logs: 1, summary: 1, expiring: 1, vault: 1 });
      assert.equal(report.afterUnchangedBurst.cards, 1, 'COCKPIT_CHANGED unchanged burst must not trigger cards IPC');
      assert.equal(report.afterUnchangedBurst.vault, 1, 'COCKPIT_CHANGED unchanged burst must not trigger vault IPC');
      assert.equal(report.afterUnchangedBurst.logs, 1, 'COCKPIT_CHANGED unchanged burst must not trigger logs IPC');
      assert.equal(report.afterUnchangedBurst.summary, 1, 'COCKPIT_CHANGED unchanged burst must not trigger summary IPC when inventory unchanged');
      assert.ok(report.afterUnchangedBurst.chatgpt <= 2, `COCKPIT_CHANGED 5-event burst must coalesce into <=1 diff check (got ${report.afterUnchangedBurst.chatgpt - 1})`);
      assert.equal(report.noteAfterOneFailure, '', 'single transient quota poll error must not flash header warning');
      assert.equal(report.noteAfterTwoFailures, 'Cockpit timeout', 'consecutive failures must surface warning');
      assert.equal(report.noteAfterRecovery, '', 'recovery must clear header warning');
      assert.equal(report.chatgptWhileHiddenChange, 0, 'COCKPIT_CHANGED must defer while document is hidden');
      assert.equal(report.appDataAccountCountAfterVisible, 2, 'visible transition must flush deferred account inventory update');
      assert.equal(report.cardsAfterInventoryChange, 1, 'inventory sync must not re-fetch unrelated card IPCs');
      assert.equal(report.summaryAfterInventoryChange, 2, 'actual inventory change must refresh summary');

      console.log('PASS renderer background churn:', JSON.stringify(report));
      win.destroy();
      clearTimeout(deadline);
      server.close();
      app.exit(0);
    } catch (error) {
      console.error(error);
      try {
        if (win && !win.isDestroyed()) win.destroy();
      } catch {
        // Ignore cleanup errors during exit
      }
      clearTimeout(deadline);
      server.close();
      app.exit(1);
    }
  });
} else {
  const { test } = require('node:test');
  const { spawnSync } = require('node:child_process');

  test('hidden QuotaTab, unfocused Sidebar, and useAppData COCKPIT_CHANGED listeners avoid background IPC storms', () => {
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-renderer-churn-'));
    try {
      const env = { ...process.env, ANCA_RENDERER_CHURN_CHILD: '1', ANCA_CHURN_PROFILE: profileDir };
      delete env.ELECTRON_RUN_AS_NODE;
      const result = spawnSync(require('electron'), [__filename], {
        env,
        encoding: 'utf8',
        timeout: 30000,
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    } finally {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch {
        // Ignore transient Windows cache file lock
      }
    }
  });
}
