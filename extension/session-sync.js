const BRIDGE_URL = 'http://127.0.0.1:51889';
export const PROVIDERS = {
  commandcode: { cookieName: '__Secure-commandcode_prod_.session_token', sessionUrl: 'https://api.commandcode.ai/auth/get-session', loginUrl: 'https://commandcode.ai/studio', tabPattern: 'https://commandcode.ai/*', label: 'Command Code', pairingKey: 'pairing', messageKey: 'message', loginKey: 'loginPending', syncKey: 'syncedAt' },
  opencode: { cookieName: '__Host-console_session', sessionUrl: 'https://opencode.ai/console/auth/session', loginUrl: 'https://opencode.ai/console/login', tabPattern: 'https://opencode.ai/console/*', label: 'OpenCode', pairingKey: 'pairing_opencode', messageKey: 'message_opencode', loginKey: 'loginPending_opencode', syncKey: 'syncedAt_opencode' },
  claude: { cookieName: 'sessionKey', sessionUrl: 'https://claude.ai/login', loginUrl: 'https://claude.ai/login', tabPattern: 'https://claude.ai/*', label: 'Claude (Claude2API)', pairingKey: 'pairing_claude', messageKey: 'message_claude', loginKey: 'loginPending_claude', syncKey: 'syncedAt_claude' },
};

export function createBrowserSyncService(browser, request = fetch, now = Date.now, provider = 'commandcode') {
  const config = PROVIDERS[provider];
  if (!config) throw new Error('Dịch vụ không hợp lệ.');
  const operation = { pending: null };

  async function setAttention(required) {
    await browser.storage.local.set({ [`attention_${provider}`]: required });
    const saved = await browser.storage.local.get(['attention_commandcode', 'attention_opencode', 'attention_claude']);
    await browser.action.setBadgeText({ text: saved.attention_commandcode || saved.attention_opencode || saved.attention_claude ? '!' : '' });
  }

  async function callBridge(route, token, cookie, workspaceId) {
    const response = await request(`${BRIDGE_URL}${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ cookie, provider, ...(workspaceId ? { workspaceId } : {}) }), signal: AbortSignal.timeout(60000), redirect: 'error',
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Không kết nối được Anca.');
    return result;
  }

  async function readCookie(storeId) {
    return browser.cookies.get({ url: config.sessionUrl, name: config.cookieName, ...(storeId ? { storeId } : {}) });
  }

  async function refreshCookie(storeId) {
    if (provider === 'claude') {
      const cookie = await readCookie(storeId);
      return cookie && /^sk-ant-sid/.test(cookie.value) ? cookie : null;
    }
    const options = { credentials: 'include', signal: AbortSignal.timeout(15000), redirect: 'error' };
    const initial = await request(config.sessionUrl, options);
    const refresh = provider === 'opencode' && initial.status === 401
      ? await request('https://opencode.ai/console/auth/refresh', { ...options, method: 'POST' }) : null;
    if (refresh && !refresh.ok && refresh.status !== 401) throw new Error(`OpenCode làm mới phiên trả HTTP ${refresh.status}. Hãy thử lại sau.`);
    const response = refresh?.ok ? await request(config.sessionUrl, { ...options, signal: AbortSignal.timeout(15000) }) : initial;
    if (response.status === 401) return null;
    if (!response.ok) throw new Error(`${config.label} trả HTTP ${response.status}. Hãy thử lại sau.`);
    const session = await response.json();
    if (session === null) return null;
    if (!session?.user?.id) throw new Error(`${config.label} chưa trả về phiên đăng nhập hợp lệ.`);
    return readCookie(storeId);
  }

  async function openLogin(focus = true) {
    const tabs = await browser.tabs.query({ url: config.tabPattern });
    const tab = tabs[0];
    if (tab?.id) return browser.tabs.update(tab.id, { url: config.loginUrl, active: focus });
    return browser.tabs.create({ url: config.loginUrl, active: focus });
  }

  async function synchronizeSession() {
    const saved = await browser.storage.local.get(config.pairingKey);
    const pairing = saved[config.pairingKey];
    if (!pairing) { await setAttention(false); return { message: 'Chưa kết nối. Tạo mã từ mục Quota trong Anca.' }; }
    const cookie = await refreshCookie(pairing.storeId);
    const status = await callBridge('/sync', pairing.token, cookie?.value ?? null, pairing.workspaceId);
    const loginState = await browser.storage.local.get(config.loginKey);
    const loginPending = loginState[config.loginKey];
    if (status.needsLogin && !loginPending) {
      await browser.storage.local.set({ [config.loginKey]: true });
      await openLogin(false);
    }
    if (!status.needsLogin) await browser.storage.local.set({ [config.loginKey]: false });
    const message = status.needsLogin ? `Cần đăng nhập lại. Hoàn tất Google login trên tab ${config.label}.` : `Đã đồng bộ ${status.email}.`;
    await browser.storage.local.set({ [config.messageKey]: message, [config.syncKey]: now() });
    await setAttention(status.needsLogin);
    return { message, status };
  }

  function sync() {
    if (operation.pending) return operation.pending;
    operation.pending = synchronizeSession().catch(async (error) => {
      const message = error instanceof TypeError ? `Không kết nối được Anca hoặc ${config.label}. Kiểm tra app và mạng rồi thử lại.` : error.message;
      await browser.storage.local.set({ [config.messageKey]: message });
      await setAttention(true);
      return { message, error: true };
    }).finally(() => { operation.pending = null; });
    return operation.pending;
  }

  async function pair(code, workspaceId) {
    if (!/^[a-f0-9]{64}$/.test(code.trim())) throw new Error('Mã kết nối không hợp lệ. Hãy copy lại từ Anca.');
    const cookie = await refreshCookie();
    if (!cookie) { await openLogin(); throw new Error(`Hãy đăng nhập ${config.label} rồi bấm Kết nối lại.`); }
    if (provider === 'opencode' && !/^(org|wrk)_[A-Za-z0-9]+$/.test(workspaceId || '')) throw new Error('Chọn workspace OpenCode cần theo dõi trước khi kết nối.');
    const result = await callBridge('/pair', code.trim(), cookie.value, workspaceId);
    await browser.storage.local.set({ [config.pairingKey]: { token: result.token, email: result.email, storeId: cookie.storeId, ...(workspaceId ? { workspaceId } : {}) }, [config.loginKey]: false });
    return sync();
  }

  async function listWorkspaces() {
    if (provider !== 'opencode') return [];
    const cookie = await refreshCookie();
    if (!cookie) throw new Error('Hãy đăng nhập OpenCode trước khi tải workspace.');
    const response = await request('https://opencode.ai/console/api/orgs', { credentials: 'include', signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok) throw new Error(`Không tải được workspace OpenCode (HTTP ${response.status}).`);
    const orgs = await response.json();
    if (!Array.isArray(orgs) || orgs.length > 1000 || orgs.some((org) => typeof org.id !== 'string' || !/^(org|wrk)_[A-Za-z0-9]+$/.test(org.id) || typeof org.name !== 'string')) throw new Error('Danh sách workspace OpenCode không hợp lệ.');
    return orgs.map(({ id, name }) => ({ id, name }));
  }

  return { pair, sync, openLogin, listWorkspaces };
}
