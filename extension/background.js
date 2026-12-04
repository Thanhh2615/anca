import { createBrowserSyncService } from './session-sync.js';

const services = {
  commandcode: createBrowserSyncService(chrome),
  opencode: createBrowserSyncService(chrome, fetch, Date.now, 'opencode'),
  claude: createBrowserSyncService(chrome, fetch, Date.now, 'claude'),
};
const syncAll = () => Promise.all(Object.values(services).map((service) => service.sync()));
const ensureAlarm = async () => {
  if (!await chrome.alarms.get('anca-session-sync')) await chrome.alarms.create('anca-session-sync', { periodInMinutes: 1 });
};
void ensureAlarm();
chrome.runtime.onInstalled.addListener(() => { void ensureAlarm(); void syncAll(); });
chrome.runtime.onStartup.addListener(() => { void ensureAlarm(); void syncAll(); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === 'anca-session-sync') void syncAll(); });
chrome.cookies.onChanged.addListener(({ cookie, removed, cause }) => {
  const provider = cookie.name === '__Host-console_session' && cookie.domain === 'opencode.ai' ? 'opencode'
    : cookie.name === '__Secure-commandcode_prod_.session_token' && ['commandcode.ai', '.commandcode.ai', 'api.commandcode.ai', '.api.commandcode.ai'].includes(cookie.domain) ? 'commandcode'
    : cookie.name === 'sessionKey' && ['claude.ai', '.claude.ai'].includes(cookie.domain) ? 'claude' : null;
  if (!provider) return;
  // Cookie rotation removes the old value before adding the replacement.
  if (removed && cause === 'overwrite') return;
  void services[provider].sync();
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return false;
  if (!message || !['commandcode', 'opencode', 'claude'].includes(message.provider)) return false;
  const service = services[message.provider];
  const result = message.action === 'pair' && typeof message.code === 'string' ? service.pair(message.code, message.workspaceId)
    : message.action === 'login' ? service.openLogin()
    : message.action === 'workspaces' ? service.listWorkspaces()
    : message.action === 'sync' ? service.sync() : Promise.reject(new Error('Yêu cầu không hợp lệ.'));
  void result.then((value) => respond({ success: true, value })).catch((error) => respond({ success: false, error: error.message }));
  return true;
});
