const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const timeout = setTimeout(() => app.exit(1), 30000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  window.webContents.on('console-message', (_event, level, message) => { if (level >= 3) console.error(message); });
  await window.loadURL('data:text/html,<div id="root"></div>');
  const result = await window.webContents.executeJavaScript(`(async () => {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const root = ${JSON.stringify(path.resolve(__dirname, '..'))};
    const ts = require(root + '/node_modules/typescript');
    require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText, filename);
    require.extensions['.ts'] = require.extensions['.tsx'];

    const React = require(root + '/node_modules/react');
    const { createRoot } = require(root + '/node_modules/react-dom/client');
    const { useAppData } = require(root + '/src/renderer/hooks/useAppData.ts');
    const { useAccountActions } = require(root + '/src/renderer/hooks/useAccountActions.ts');
    const { ToastProvider } = require(root + '/src/renderer/components/Toast.tsx');

    const calls = { chatgpt: 0, antigravity: 0, cards: 0, logs: 0, summary: 0, expiring: 0, vault: 0 };
    const cleanups = [];
    const actionCalls = [];
    let refreshCount = 0;
    window.electronAPI = {
      getChatGPTAccounts: async () => { calls.chatgpt++; return [{ id: 1 }]; },
      getAntigravityAccounts: async () => { calls.antigravity++; return [{ id: 2 }]; },
      getCards: async () => { calls.cards++; return [{ id: 3 }]; },
      getActivityLogs: async () => { calls.logs++; return [{ id: 4 }]; },
      getDashboardSummary: async () => { calls.summary++; return { chatgptTotal: 1 }; },
      getExpiringTrialAccounts: async () => { calls.expiring++; return [{ id: 5 }]; },
      getCardVaultStatus: async () => { calls.vault++; return { configured: true }; },
      getAppVersion: async () => '1.2.3',
      getPollingState: async () => false,
      inspectAncaAi: async () => ({ config: { model: 'model-x' } }),
      onQuotaUpdated: callback => { window.__quotaCallback = callback; return () => cleanups.push('quota'); },
      onCockpitChanged: callback => { window.__cockpitCallback = callback; return () => cleanups.push('cockpit'); },
      createChatGPTAccountsBulk: async items => { actionCalls.push(['createChatGPT', items]); return { count: 2, ids: [1, 2] }; },
      createAntigravityAccount: async data => { actionCalls.push(['createAntigravity', data]); return 1; },
      createAntigravityAccountsBulk: async items => { actionCalls.push(['createAntigravityBulk', items]); return { count: 2, ids: [1, 2] }; },
      updateChatGPTAccount: async (id, data) => { actionCalls.push(['updateChatGPT', id, data]); return true; },
      updateAntigravityAccount: async (id, data) => { actionCalls.push(['updateAntigravity', id, data]); return true; },
      archiveChatGPTAccount: async id => { actionCalls.push(['archiveChatGPT', id]); return true; },
      restoreChatGPTAccount: async id => { actionCalls.push(['restoreChatGPT', id]); return true; },
      archiveAntigravityAccount: async id => { actionCalls.push(['archiveAntigravity', id]); return true; },
      restoreAntigravityAccount: async id => { actionCalls.push(['restoreAntigravity', id]); return true; },
      changeChatGPTEmail: async input => { actionCalls.push(['changeEmail', input]); return true; },
    };

    const DataProbe = () => {
      const data = useAppData();
      window.__data = data;
      return React.createElement('div', { id: 'data', 'data-loading': String(data.globalLoading) }, data.appVersion + ':' + data.currentAiModel);
    };
    const ActionsProbe = () => {
      const actions = useAccountActions({
        refreshAll: async () => { refreshCount++; },
        chatgptAccounts: [{ id: 1, current_email: 'same@example.com', is_email_changed: 0 }],
      });
      window.__actions = actions;
      return React.createElement('button', { id: 'run-actions', onClick: async () => {
        await actions.handleAddChatGPTBulk([{ original_email: 'a@example.com', trial_end_date: '2099-01-01' }]);
        await actions.handleUpdateChatGPT(1, { plan: 'PLUS' });
        await actions.handleArchiveChatGPT(1);
        await actions.handleRestoreChatGPT(1);
        await actions.handleToggleAntigravityUsedForChatGPT({ id: 9, google_email: 'antigravity@example.com' });
      } }, 'run');
    };

    const rootNode = document.createElement('div');
    document.body.append(rootNode);
    createRoot(rootNode).render(React.createElement(React.Fragment, null,
      React.createElement(DataProbe),
      React.createElement(ToastProvider, null, React.createElement(ActionsProbe)),
    ));
    await new Promise(resolve => setTimeout(resolve, 100));

    const data = window.__data;
    let step = 'data';
    try {
    assert.equal(data.globalLoading, false);
    assert.equal(data.appVersion, '1.2.3');
    assert.equal(data.currentAiModel, 'model-x');
    assert.deepEqual(data.chatgptAccounts, [{ id: 1 }]);
    assert.deepEqual(data.antigravityAccounts, [{ id: 2 }]);
    assert.deepEqual(data.cards, [{ id: 3 }]);
    assert.deepEqual(data.logs, [{ id: 4 }]);
    assert.deepEqual(data.summary, { chatgptTotal: 1 });
    assert.deepEqual(data.expiringAccounts, [{ id: 5 }]);
    assert.deepEqual(data.cardVaultStatus, { configured: true });
    assert.deepEqual(calls, { chatgpt: 1, antigravity: 1, cards: 1, logs: 1, summary: 1, expiring: 1, vault: 1 });

    await data.refreshAll();
    step = 'refresh';
    assert.deepEqual(calls, { chatgpt: 2, antigravity: 2, cards: 2, logs: 2, summary: 2, expiring: 2, vault: 2 });
    window.__quotaCallback({ at: '2026-01-01T00:00:00.000Z', success: true, summary: { chatgptTotal: 2 } });
    step = 'quota-listener';
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(window.__data.summary.chatgptTotal, 2);
    assert.equal(calls.chatgpt, 3);

    document.querySelector('#run-actions').click();
    step = 'actions';
    await new Promise(resolve => setTimeout(resolve, 100));
    step = 'actions-calls';
    assert.deepEqual(actionCalls.map(call => call[0]), [
      'createChatGPT', 'updateChatGPT', 'archiveChatGPT', 'restoreChatGPT', 'updateAntigravity',
    ]);
    step = 'actions-args';
    assert.deepEqual(actionCalls[4], ['updateAntigravity', 9, { is_used_for_chatgpt: 1 }]);
    step = 'actions-refresh';
    assert.equal(refreshCount, 5);
    step = 'actions-toast';
    assert.ok(document.body.textContent.includes('Đã đánh dấu "antigravity@example.com" dùng cho ChatGPT'));
    return 'PASS';
    } catch (error) {
      return 'FAIL[' + step + ']: ' + (error && error.message ? error.message : String(error)) + ' BODY=' + document.body.textContent;
    }
  })()`);
  assert.equal(result, 'PASS');
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
