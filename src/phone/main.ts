// Anca Phone PWA — pairing + per-action approval.
// The phone is the only holder of `U`: it is generated here, stored encrypted under the PIN
// in IndexedDB, and sent to the PC only after the pairing candidate was confirmed on the PC
// and the user entered the local PIN to approve this specific action.

interface BootstrapResponse {
  csrfToken: string;
  expiresAt: number;
}

interface ClaimResponse {
  candidateId: string;
  comparisonCode: string;
}

interface PairingStatusResponse {
  status: string;
  comparisonCode?: string;
  candidateId?: string;
  confirmed?: boolean;
  phoneReady?: boolean;
}

interface SecretEnvelope {
  version: number;
  saltB64: string;
  ivB64: string;
  ctB64: string;
  tagB64: string;
}

interface StoredProtectorRecord {
  candidateId: string;
  envelope: SecretEnvelope;
  createdAt: string;
}

interface PendingRequestView {
  requestId: string;
  actionType: string;
  cardId: number | null;
  maskedCard: string;
  actionLabel: string;
  comparisonCode: string;
  expiresAt: number;
  transcriptBase64: string;
  state: 'PENDING_PHONE_APPROVAL';
}

type BridgeEvent =
  | { type: 'pairing-status'; status: string; confirmed: boolean; phoneReady: boolean }
  | { type: 'approval-pending'; request: PendingRequestView }
  | { type: 'request-settled'; requestId: string; state: string };

const PBKDF2_ITERATIONS = 600_000;
const POLL_INTERVAL_MS = 1_000;

type IDBMode = 'readonly' | 'readwrite';

let csrfToken = '';
let claimResponse: ClaimResponse | null = null;
let pairingTimer: number | null = null;
let sseSource: EventSource | null = null;
let pollTimer: number | null = null;
let secretU: Uint8Array | null = null;
let activeRequest: PendingRequestView | null = null;
let unlockPromise: Promise<Uint8Array> | null = null;
const approvalOperations = { refreshing: false, approving: false };
const approvalLifecycle = { generation: 0, revision: 0 };

function element<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

function renderIconSvg(icon: string): string {
  switch (icon) {
    case 'shield':
    case '🟢':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>`;
    case 'check':
    case '✅':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`;
    case 'link':
    case '🔗':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#818cf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
    case 'clock':
    case '⏳':
    case '⏰':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
    case 'bell':
    case '🔔':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#818cf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;
    case 'key':
    case '🔑':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>`;
    case 'lock':
    case '🔐':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#818cf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
    case 'ban':
    case '🚫':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#f43f5e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>`;
    case 'alert':
    case '⚠️':
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
    case 'phone':
    case '📱':
    default:
      return `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#818cf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`;
  }
}

function updateStatus(heading: string, desc: string, icon = '📱'): void {
  element<HTMLHeadingElement>('status-heading').textContent = heading;
  element<HTMLParagraphElement>('status-desc').textContent = desc;
  element<HTMLDivElement>('status-icon').innerHTML = renderIconSvg(icon);
}

function updateNetworkBadge(status: 'connecting' | 'connected' | 'error' | 'pairing'): void {
  const badge = document.getElementById('network-badge');
  if (!badge) return;
  badge.className = 'badge';
  if (status === 'connected') {
    badge.innerHTML = '<span class="status-dot online"></span><span>Đã kết nối</span>';
  } else if (status === 'pairing') {
    badge.innerHTML = '<span class="status-dot pulse"></span><span>Đang ghép nối</span>';
  } else if (status === 'error') {
    badge.innerHTML = '<span class="status-dot offline"></span><span>Mất kết nối</span>';
  } else {
    badge.innerHTML = '<span class="status-dot pulse"></span><span>Đang kết nối</span>';
  }
}

function showElement(id: string, visible: boolean): void {
  element<HTMLElement>(id).classList.toggle('hidden', !visible);
}

class ApiError extends Error {
  constructor(public readonly code: string, public readonly status: number, message: string) {
    super(message);
  }
}

async function callApi(path: string, init?: RequestInit, retrySession = true): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
  };
  const res = await fetch(path, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
    credentials: 'same-origin',
  });
  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message = res.statusText;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body.error) code = body.error;
      if (body.message) message = body.message;
    } catch {
      /* keep defaults */
    }
    if (retrySession && path !== '/api/session/bootstrap' && (code === 'SESSION_REQUIRED' || code === 'CSRF_INVALID')) {
      await bootstrapSession();
      return callApi(path, init, false);
    }
    throw new ApiError(code, res.status, message);
  }
  return res;
}

function bytesToBase64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64urlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ===== IndexedDB secret storage =====

const DB_NAME = 'anca-phone-vault';
const STORE_NAME = 'protectors';

function withIdb<T>(mode: IDBMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE_NAME)) open.result.createObjectStore(STORE_NAME);
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE_NAME, mode);
      const request = action(tx.objectStore(STORE_NAME));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result as T);
      tx.oncomplete = () => open.result.close();
    };
  });
}

async function storeProtectorRecord(record: StoredProtectorRecord): Promise<void> {
  await withIdb('readwrite', (store) => store.put(record, `protector-${record.candidateId}`));
}

async function loadLatestProtectorRecord(): Promise<StoredProtectorRecord | null> {
  const keys = await withIdb<IDBValidKey[]>('readonly', (store) => store.getAllKeys());
  if (!keys.length) return null;
  const records: StoredProtectorRecord[] = [];
  const values = await withIdb<StoredProtectorRecord[]>('readonly', (store) => store.getAll());
  for (const value of values) if (value?.envelope) records.push(value);
  records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return records[0] ?? null;
}

// ===== Crypto =====

async function derivePinKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptSecretU(pin: string, secret: Uint8Array): Promise<SecretEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePinKey(pin, salt);
  const params: AesGcmParams = { name: 'AES-GCM', iv: iv as unknown as BufferSource };
  const encrypted = await crypto.subtle.encrypt(params, key, secret as unknown as BufferSource);
  const ct = new Uint8Array(encrypted.slice(0, encrypted.byteLength - 16));
  const tag = new Uint8Array(encrypted.slice(encrypted.byteLength - 16));
  return {
    version: 1,
    saltB64: bytesToBase64url(salt),
    ivB64: bytesToBase64url(iv),
    ctB64: bytesToBase64url(ct),
    tagB64: bytesToBase64url(tag),
  };
}

async function decryptSecretU(pin: string, envelope: SecretEnvelope): Promise<Uint8Array> {
  const salt = base64urlToBytes(envelope.saltB64);
  const iv = base64urlToBytes(envelope.ivB64);
  const ct = base64urlToBytes(envelope.ctB64);
  const tag = base64urlToBytes(envelope.tagB64);
  const combined = new Uint8Array(ct.byteLength + tag.byteLength);
  combined.set(ct, 0);
  combined.set(tag, ct.byteLength);
  const key = await derivePinKey(pin, salt);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource } as AesGcmParams,
    key,
    combined as unknown as BufferSource
  );
  return new Uint8Array(decrypted);
}

function generateSecretU(): Uint8Array {
  let secret = crypto.getRandomValues(new Uint8Array(32));
  while (secret.every((byte) => byte === 0)) secret = crypto.getRandomValues(new Uint8Array(32));
  return secret;
}

async function computeApprovalProof(secret: Uint8Array, transcriptBase64url: string): Promise<string> {
  const transcript = base64urlToBytes(transcriptBase64url);
  const message = new Uint8Array([...new TextEncoder().encode('anca-phone-pin-approval-v1\0'), ...transcript]);
  const key = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, message);
  return bytesToBase64url(new Uint8Array(mac));
}

// ===== Pairing =====

function parsePairingFragment(): { pairingId: string; token: string } | null {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash.startsWith('pair=')) return null;
  const raw = hash.slice('pair='.length).split('.')[0];
  const token = hash.slice('pair='.length).split('.').slice(1).join('.');
  if (!raw || !token) return null;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  return { pairingId: raw, token: token.replace(/\.\d+$/, '') };
}

async function bootstrapSession(): Promise<void> {
  const res = await callApi('/api/session/bootstrap', { method: 'POST', body: '{}' });
  const data = (await res.json()) as BootstrapResponse;
  csrfToken = data.csrfToken;
}

async function runPairingFlow(pair: { pairingId: string; token: string }): Promise<void> {
  try {
    updateNetworkBadge('connecting');
    await bootstrapSession();
    const session = (await (await callApi('/api/session')).json()) as { device?: { deviceId: string } | null };
    if (session.device) {
      await startApprovalFlow();
      return;
    }
  } catch {
    updateNetworkBadge('error');
    updateStatus('Lỗi kết nối phiên', 'Không thể tạo phiên kết nối với PC. Vui lòng quét lại bằng mã QR mới trên PC.', '⚠️');
    return;
  }

  try {
    const claimed = (await (
      await callApi('/api/pairing/claim', {
        method: 'POST',
        body: JSON.stringify({ pairingId: pair.pairingId, token: pair.token }),
      })
    ).json()) as ClaimResponse;
    claimResponse = claimed;
    const rawCode = claimed.comparisonCode;
    const formatted = rawCode.length === 6 ? `${rawCode.slice(0, 3)} ${rawCode.slice(3)}` : rawCode;
    element<HTMLSpanElement>('comparison-code').textContent = formatted;
    showElement('comparison-box', true);
    showElement('pairing-panel', true);
    updateNetworkBadge('pairing');
    updateStatus('Đã kết nối với PC', 'Đối chiếu mã 6 số trên PC giống iPhone, rồi đặt PIN bảo vệ bên dưới.', '🔗');
  } catch (err) {
    updateNetworkBadge('error');
    const code = err instanceof ApiError ? err.code : 'UNKNOWN';
    updateStatus('Ghép nối thất bại', `PC từ chối yêu cầu ghép nối (${code}). Hãy quét lại mã QR mới trên PC.`, '⚠️');
    return;
  }

  const claim = claimResponse;
  if (!claim) return;
  const storeButton = element<HTMLButtonElement>('btn-store-pin');
  storeButton.onclick = async () => {
    const pin = element<HTMLInputElement>('pin-input').value.trim();
    const confirm = element<HTMLInputElement>('pin-confirm').value.trim();
    if (!/^\d{6,}$/.test(pin)) {
      updateStatus('PIN không hợp lệ', 'Mã PIN phải gồm tối thiểu 6 chữ số để bảo đảm an toàn cho kho thẻ.', '⚠️');
      return;
    }
    if (pin !== confirm) {
      updateStatus('PIN không khớp', 'Mã PIN xác nhận không trùng khớp. Hãy nhập lại cả hai ô giống nhau.', '⚠️');
      return;
    }
    try {
      const secret = generateSecretU();
      const envelope = await encryptSecretU(pin, secret);
      await storeProtectorRecord({
        candidateId: claim.candidateId,
        envelope,
        createdAt: new Date().toISOString(),
      });
      secretU = secret;
      await callApi('/api/pairing/ready', { method: 'POST', body: '{}' });
      showElement('pairing-panel', false);
      updateStatus('Đang chờ PC xác nhận', 'Kiểm tra mã đối chiếu trùng khớp rồi bấm "Xác nhận kết nối iPhone này trên PC" để hoàn tất.', '⏳');
      pollPairingComplete();
    } catch {
      updateStatus('Lỗi lưu PIN', 'Không thể sinh và mã hóa khóa trên iPhone. Vui lòng thử lại.', '⚠️');
    }
  };
}

function pollPairingComplete(): void {
  if (pairingTimer !== null) return;
  pairingTimer = window.setInterval(async () => {
    try {
      const data = (await (await callApi('/api/pairing/status')).json()) as PairingStatusResponse;
      if (data.status === 'CANCELED') {
        clearPairingTimer();
        pruneStoredSecret();
        updateNetworkBadge('error');
        updateStatus('Ghép nối bị hủy', 'Phiên ghép nối trên PC đã bị hủy. Khóa bảo vệ chưa được kích hoạt.', '🚫');
        return;
      }
      if (data.status === 'EXPIRED') {
        clearPairingTimer();
        pruneStoredSecret();
        updateNetworkBadge('error');
        updateStatus('Ghép nối hết hạn', 'Phiên ghép nối đã hết hạn hiệu lực. Vui lòng quét lại mã QR mới trên PC.', '⏰');
        return;
      }
      if (data.confirmed) {
        await completePairing();
      }
    } catch {
      // Transient network error: keep polling on the next tick.
    }
  }, POLL_INTERVAL_MS);
}

async function completePairing(): Promise<void> {
  clearPairingTimer();
  if (!claimResponse || !secretU) return;
  try {
    await callApi('/api/pairing/complete', {
      method: 'POST',
      body: JSON.stringify({ candidateId: claimResponse.candidateId, u: bytesToBase64url(secretU) }),
    });
    updateNetworkBadge('connected');
    updateStatus('Ghép nối thành công', 'iPhone này đã sẵn sàng bảo vệ kho thẻ. Giữ kín mã PIN bảo vệ của bạn.', '✅');
    showElement('comparison-box', false);
    secretU = null;
    await startApprovalFlow();
  } catch (err) {
    updateNetworkBadge('error');
    const code = err instanceof ApiError ? err.code : 'UNKNOWN';
    updateStatus('Chưa hoàn tất phiên', `PC từ chối hoàn tất ghép nối (${code}). Quét lại QR nếu cần.`, '⚠️');
  }
}

function clearPairingTimer(): void {
  if (pairingTimer !== null) {
    clearInterval(pairingTimer);
    pairingTimer = null;
  }
}

async function pruneStoredSecret(): Promise<void> {
  if (!claimResponse) return;
  try {
    await withIdb('readwrite', (store) => store.delete(`protector-${claimResponse!.candidateId}`));
  } catch {
    /* best effort */
  }
}

// ===== Approval =====

async function startApprovalFlow(): Promise<void> {
  let paired = false;
  try {
    await bootstrapSession();
    const session = (await (await callApi('/api/session')).json()) as { device?: { deviceId: string } | null };
    paired = Boolean(session.device);
  } catch {
    updateNetworkBadge('error');
    updateStatus('Không kết nối được PC', 'Bật Tailscale trên cả hai thiết bị và giữ trang này mở. Đang thử kết nối lại.', '⚠️');
    pollActiveRequest();
    return;
  }
  if (!paired) {
    updateNetworkBadge('connecting');
    updateStatus('Chưa ghép nối', 'Quét mã QR trong tab "Kho Thẻ" trên PC để ghép nối thiết bị.', '🔐');
    return;
  }
  updateNetworkBadge('connected');
  updateStatus('Sẵn sàng xác thực', 'iPhone đang kết nối an toàn với PC. Chờ thao tác cần duyệt.', '🟢');
  openApprovalStream();
  await refreshActiveRequest();
  pollActiveRequest();
}

function openApprovalStream(): void {
  if (sseSource) sseSource.close();
  try {
    sseSource = new EventSource('/api/events', { withCredentials: true });
    sseSource.onopen = () => { void refreshActiveRequest(); };
    sseSource.onerror = () => updateNetworkBadge('error');
    sseSource.onmessage = (message) => {
      let event: BridgeEvent;
      try {
        event = JSON.parse(message.data) as BridgeEvent;
      } catch {
        return;
      }
      handleBridgeEvent(event);
    };
  } catch {
    sseSource = null;
  }
}

function handleBridgeEvent(event: BridgeEvent): void {
  if (event.type === 'pairing-status') return;
  approvalLifecycle.revision += 1;
  if (event.type === 'approval-pending') {
    setPendingRequest(event.request);
    return;
  }
  if (!activeRequest || event.requestId !== activeRequest.requestId) {
    return;
  }
  if (event.type === 'request-settled') {
    const lacking = event.state === 'DENIED'
      ? 'Yêu cầu đã bị từ chối.'
      : event.state === 'EXPIRED'
        ? 'Yêu cầu đã hết hạn.'
        : event.state === 'CONSUMED'
          ? 'Đã gửi xác nhận cho PC.'
          : 'Yêu cầu đã kết thúc.';
    resetApprovalState();
    updateStatus('Xong', `${lacking} Đang chờ thao tác mới từ PC.`, event.state === 'CONSUMED' ? '✅' : '🟢');
    return;
  }
}

function setPendingRequest(view: PendingRequestView): void {
  if (activeRequest?.requestId === view.requestId) {
    activeRequest = view;
    return;
  }
  approvalLifecycle.generation += 1;
  approvalLifecycle.revision += 1;
  unlockPromise = null;
  secretU?.fill(0);
  secretU = null;
  activeRequest = view;
  element<HTMLSpanElement>('card-masked').textContent = view.maskedCard || '••••';
  element<HTMLSpanElement>('action-name').textContent = view.actionLabel;
  const rawCode = view.comparisonCode;
  const formatted = rawCode.length === 6 ? `${rawCode.slice(0, 3)} ${rawCode.slice(3)}` : rawCode;
  element<HTMLSpanElement>('comparison-code').textContent = formatted;
  showElement('comparison-box', true);
  showElement('action-details', true);
  showElement('unlock-panel', !secretU);
  showElement('action-buttons', true);
  updateNetworkBadge('connected');
  updateStatus('Có yêu cầu cần duyệt', 'Đối chiếu thông tin với PC, nhập PIN trên iPhone rồi bấm Mở khóa & Duyệt.', '🔔');
}

function pollActiveRequest(): void {
  if (pollTimer !== null) return;
  pollTimer = window.setInterval(() => { void refreshActiveRequest(); }, POLL_INTERVAL_MS);
}

async function refreshActiveRequest(): Promise<void> {
  if (approvalOperations.refreshing) return;
  const revision = approvalLifecycle.revision;
  approvalOperations.refreshing = true;
  try {
    const data = (await (await callApi('/api/requests/active')).json()) as { request: PendingRequestView | null };
    if (revision !== approvalLifecycle.revision) return;
    updateNetworkBadge('connected');
    if (data.request && data.request.expiresAt > Date.now()) {
      setPendingRequest(data.request);
    } else if (activeRequest) {
      resetApprovalState();
      updateStatus('Không có yêu cầu nào', 'Đang chờ thao tác mới từ PC.', '🟢');
    }
  } catch (err) {
    if (revision !== approvalLifecycle.revision) return;
    updateNetworkBadge('error');
    if (err instanceof ApiError && err.code === 'DEVICE_REQUIRED') {
      resetApprovalState();
      updateStatus('Chưa ghép nối', 'Mở đúng Safari đã ghép nối; nếu dữ liệu trình duyệt đã bị xóa, cần khôi phục kho thẻ trên PC.', '🔐');
    }
  } finally {
    approvalOperations.refreshing = false;
  }
}

function resetApprovalState(): void {
  approvalLifecycle.generation += 1;
  approvalLifecycle.revision += 1;
  unlockPromise = null;
  activeRequest = null;
  secretU?.fill(0);
  secretU = null;
  element<HTMLInputElement>('unlock-pin').value = '';
  showElement('action-buttons', false);
  showElement('unlock-panel', false);
  showElement('action-details', false);
  showElement('comparison-box', false);
}

async function obtainSecretU(): Promise<Uint8Array> {
  if (!activeRequest || activeRequest.expiresAt <= Date.now()) throw new Error('REQUEST_EXPIRED');
  if (secretU) return secretU;
  if (unlockPromise) return unlockPromise;
  const operation = decryptActiveRequestSecret(activeRequest.requestId, approvalLifecycle.generation);
  unlockPromise = operation;
  try {
    return await operation;
  } finally {
    if (unlockPromise === operation) unlockPromise = null;
  }
}

async function decryptActiveRequestSecret(requestId: string, generation: number): Promise<Uint8Array> {
  const record = await loadLatestProtectorRecord();
  if (generation !== approvalLifecycle.generation || activeRequest?.requestId !== requestId) throw new Error('REQUEST_EXPIRED');
  if (!record) throw new Error('NO_STORED_SECRET');
  const pinInput = element<HTMLInputElement>('unlock-pin');
  const pin = pinInput.value.trim();
  if (!pin) throw new Error('PIN_REQUIRED');
  const secret = await decryptSecretU(pin, record.envelope);
  // PBKDF2 can finish after cancellation; never cache a key from an earlier request.
  if (generation !== approvalLifecycle.generation || activeRequest?.requestId !== requestId || activeRequest.expiresAt <= Date.now()) {
    secret.fill(0);
    throw new Error('REQUEST_EXPIRED');
  }
  secretU = secret;
  pinInput.value = '';
  showElement('unlock-panel', false);
  return secret;
}

async function approveActiveRequest(): Promise<void> {
  if (!activeRequest || approvalOperations.approving) return;
  const request = activeRequest;
  approvalOperations.approving = true;
  element<HTMLButtonElement>('btn-unlock-pin').disabled = true;
  try {
    const secret = await obtainSecretU();
    const proof = await computeApprovalProof(secret, request.transcriptBase64);
    if (activeRequest?.requestId !== request.requestId || request.expiresAt <= Date.now()) return;
    await callApi(`/api/requests/${request.requestId}/approve`, {
      method: 'POST', body: JSON.stringify({ u: bytesToBase64url(secret), proof }),
    });
    if (activeRequest?.requestId !== request.requestId) return;
    resetApprovalState();
    updateStatus('Xong', 'Đã gửi xác nhận cho PC. Đang chờ thao tác mới.', '✅');
  } catch (err) {
    if (activeRequest?.requestId !== request.requestId) return;
    secretU?.fill(0);
    secretU = null;
    const requiresPin = err instanceof Error && err.message === 'PIN_REQUIRED';
    showElement('unlock-panel', true);
    updateStatus(requiresPin ? 'Cần nhập PIN' : 'Duyệt chưa hoàn tất', requiresPin
      ? 'Nhập PIN trên điện thoại trước khi duyệt.'
      : 'PIN không đúng hoặc chưa gửi được phản hồi tới PC. Kiểm tra kết nối rồi thử lại.', '⚠️');
    element<HTMLInputElement>('unlock-pin').focus();
  } finally {
    approvalOperations.approving = false;
    element<HTMLButtonElement>('btn-unlock-pin').disabled = false;
  }
}
function wireApprovalButtons(): void {
  element<HTMLButtonElement>('btn-deny').onclick = async () => {
    if (!activeRequest) return;
    const requestId = activeRequest.requestId;
    try {
      await callApi(`/api/requests/${requestId}/deny`, { method: 'POST', body: '{}' });
      if (activeRequest?.requestId !== requestId) return;
      resetApprovalState();
      updateStatus('Đã từ chối', 'Yêu cầu xác nhận này đã bị hủy bỏ an toàn.', '🚫');
    } catch {
      if (activeRequest?.requestId !== requestId) return;
      updateStatus('Lỗi', 'Không thể gửi phản hồi từ chối. Thử lại.', '⚠️');
    }
  };

  // Wire unlock PIN button
  const unlockBtn = document.getElementById('btn-unlock-pin') as HTMLButtonElement | null;
  if (unlockBtn) {
    unlockBtn.onclick = async () => {
      if (!activeRequest) return;
      try {
        await approveActiveRequest();
      } catch {
        updateStatus('Mở khóa thất bại', 'Mã PIN không đúng hoặc có lỗi khi mở khóa.', '⚠️');
      }
    };
  }

  // Allow Enter key to trigger unlock
  const unlockPinInput = document.getElementById('unlock-pin') as HTMLInputElement | null;
  if (unlockPinInput) {
    unlockPinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        unlockBtn?.click();
      }
    });
  }

  // Allow Enter key on pin-confirm to trigger store PIN
  const pinConfirmInput = document.getElementById('pin-confirm') as HTMLInputElement | null;
  if (pinConfirmInput) {
    pinConfirmInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        element<HTMLButtonElement>('btn-store-pin').click();
      }
    });
  }
}

async function init(): Promise<void> {
  wireApprovalButtons();
  const pair = parsePairingFragment();
  if (pair) {
    await runPairingFlow(pair);
    return;
  }
  await startApprovalFlow();
}

void init();
