import { PROVIDERS } from './session-sync.js';

const status = document.getElementById('status');
const buttons = document.querySelectorAll('button');
const providerSelect = document.getElementById('provider');
const workspaceSelect = document.getElementById('workspace');
const refreshStatus = async () => {
  const config = PROVIDERS[providerSelect.value];
  const saved = await chrome.storage.local.get([config.pairingKey, config.messageKey]);
  const pairing = saved[config.pairingKey];
  document.getElementById('account').textContent = pairing ? `Tài khoản kết nối: ${pairing.email}${pairing.workspaceId ? ` — ${pairing.workspaceId}` : ''}` : 'Chưa kết nối với Anca.';
  status.textContent = saved[config.messageKey] || 'Sẵn sàng kết nối.';
};
async function sendAction(action, code) {
  providerSelect.disabled = true;
  workspaceSelect.disabled = true;
  buttons.forEach((button) => { button.disabled = true; });
  status.textContent = 'Đang xử lý…';
  try {
    const result = await chrome.runtime.sendMessage({ action, code, provider: providerSelect.value, workspaceId: workspaceSelect.value || undefined });
    await refreshStatus();
    if (!result.success) status.textContent = result.error;
    if (result.success && action === 'workspaces') {
      workspaceSelect.replaceChildren(new Option('Chọn workspace cần theo dõi', ''));
      result.value.forEach((org) => workspaceSelect.add(new Option(`${org.name} (${org.id})`, org.id)));
      if (result.value.length === 1) workspaceSelect.value = result.value[0].id;
      status.textContent = result.value.length ? 'Đã tải workspace. Chọn workspace có gói Go trước khi kết nối.' : 'Tài khoản chưa có workspace.';
    }
    if (result.success && action === 'pair') document.getElementById('code').value = '';
  } catch { status.textContent = 'Không thể chạy extension. Hãy tải lại extension và thử lại.'; }
  finally {
    buttons.forEach((button) => { button.disabled = false; });
    providerSelect.disabled = false;
    workspaceSelect.disabled = false;
  }
}
document.getElementById('pair-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void sendAction('pair', document.getElementById('code').value.trim());
});
document.getElementById('login').addEventListener('click', () => { void sendAction('login'); });
document.getElementById('sync').addEventListener('click', () => { void sendAction('sync'); });
document.getElementById('load-workspaces').addEventListener('click', () => { void sendAction('workspaces'); });
providerSelect.addEventListener('change', () => {
  document.getElementById('workspace-section').hidden = providerSelect.value !== 'opencode';
  document.getElementById('code').value = '';
  void refreshStatus();
});
void refreshStatus();
