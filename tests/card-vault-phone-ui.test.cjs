const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');

function createPhonePage({ pendingRequest = null, sessionMissing = false, records = [], fetchActiveRequest, decrypt, requestApi, now, hash = '', paired = true } = {}) {
  const elements = new Map();
  const pageLocation = { hash, origin: 'https://anca.test', pathname: '/', search: '' };
  const pageHistory = { replaceState(_state, _title, url) { pageLocation.hash = new URL(url, pageLocation.origin).hash; } };
  const html = fs.readFileSync(path.join(__dirname, '../src/phone/index.html'), 'utf8');
  for (const match of html.matchAll(/id="([^"]+)"[^>]*?(?:class="([^"]*)")?/g)) {
    const classes = new Set();
    elements.set(match[1], {
      textContent: '', value: '', innerHTML: '', className: '', disabled: false,
      classList: {
        toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
        add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
      },
      addEventListener() {}, focus() {}, click() { return this.onclick?.(); },
    });
  }
  const intervals = new Map();
  const sources = [];
  const calls = [];
  const context = vm.createContext({
    console, TextEncoder, Uint8Array, URL,
    Date: now ? class extends Date { static now() { return now(); } } : Date,
    crypto: decrypt ? { subtle: new Proxy(webcrypto.subtle, { get(target, property) {
      return property === 'decrypt' ? decrypt : target[property].bind(target);
    } }) } : webcrypto,
    atob: (value) => Buffer.from(value, 'base64').toString('binary'),
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    document: { getElementById: (id) => elements.get(id) ?? null },
    location: pageLocation,
    history: pageHistory,
    indexedDB: {
      open() {
        const open = {};
        setImmediate(() => {
          open.result = {
            objectStoreNames: { contains: () => true }, close() {},
            transaction() {
              return { objectStore: () => Object.fromEntries(['getAllKeys', 'getAll'].map((method) => [method, () => {
                const request = {};
                setImmediate(() => { request.result = method === 'getAll' ? records : records.map((_, index) => index); request.onsuccess?.(); });
                return request;
              }])) };
            },
          };
          open.onsuccess?.();
        });
        return open;
      },
    },
    window: {
      location: pageLocation,
      history: pageHistory,
      setInterval(callback) { const id = intervals.size + 1; intervals.set(id, callback); return id; },
      addEventListener() {},
    },
    clearInterval: (id) => intervals.delete(id),
    clearTimeout: (id) => intervals.delete(id),
    EventSource: class {
      constructor() { sources.push(this); }
      close() {}
    },
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (requestApi) {
        const response = await requestApi(url, init);
        if (response) return response;
      }
      if (url === '/api/requests/active' && fetchActiveRequest) return fetchActiveRequest();
      if (url === '/api/session/bootstrap') sessionMissing = false;
      if (url === '/api/session' && sessionMissing) {
        return { ok: false, status: 401, json: async () => ({ error: 'SESSION_REQUIRED' }) };
      }
      const body = url === '/api/session'
        ? { device: paired ? { deviceId: 'phone-1' } : null, csrfToken: 'csrf-test' }
        : url === '/api/session/bootstrap' ? { csrfToken: 'csrf-test' }
        : url === '/api/requests/active' ? { request: pendingRequest } : {};
      return { ok: true, json: async () => body };
    },
  });
  const source = fs.readFileSync(path.join(__dirname, '../src/phone/main.ts'), 'utf8');
  vm.runInContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, context);
  return {
    elements, sources, calls, context, pageLocation,
    async flush() { await new Promise(setImmediate); },
    async tick() { for (const callback of [...intervals.values()]) await callback(); },
  };
}

const pendingRequest = {
  requestId: 'request-1', actionType: 'VAULT_CREATE_CARD', cardId: null,
  maskedCard: '411111••••1111', actionLabel: 'Thêm thẻ', comparisonCode: '123456',
  expiresAt: Date.now() + 60_000, transcriptBase64: Buffer.from('test-transcript').toString('base64url'),
  state: 'PENDING_PHONE_APPROVAL', remainingAttempts: 5,
};

test('opening the paired phone page retrieves a request that was created before the stream connected', async () => {
  const page = createPhonePage({ pendingRequest });
  await page.flush();
  await page.tick();
  assert.equal(page.elements.get('card-masked').textContent, pendingRequest.maskedCard);
  assert.equal(page.elements.get('action-name').textContent, pendingRequest.actionLabel);
  assert.ok(page.calls.some(({ url }) => url === '/api/requests/active'));
});

test('a late empty snapshot cannot dismiss a newer request received through the live stream', async () => {
  const response = Promise.withResolvers();
  const page = createPhonePage({ fetchActiveRequest: () => response.promise });
  await page.flush();
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'approval-pending', request: pendingRequest }) });
  response.resolve({ ok: true, json: async () => ({ request: null }) });
  await page.flush();
  assert.equal(page.elements.get('action-details').classList.contains('hidden'), false);
  assert.equal(page.elements.get('status-heading').textContent, 'Có yêu cầu cần duyệt');
});

test('a late pending snapshot cannot resurrect a request already canceled through the live stream', async () => {
  const response = Promise.withResolvers();
  const page = createPhonePage({ fetchActiveRequest: () => response.promise });
  await page.flush();
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'approval-pending', request: pendingRequest }) });
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'request-settled', requestId: pendingRequest.requestId, state: 'CANCELED' }) });
  response.resolve({ ok: true, json: async () => ({ request: pendingRequest }) });
  await page.flush();
  assert.equal(page.elements.get('action-details').classList.contains('hidden'), true);
});

test('a PIN decryption finishing after cancellation cannot unlock the next request without a PIN', async () => {
  const pin = '12345678';
  const salt = new Uint8Array(16).fill(1);
  const iv = new Uint8Array(12).fill(2);
  const material = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const cipher = Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new Uint8Array(32).fill(7)));
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const page = createPhonePage({ pendingRequest, records: [{ candidateId: 'phone-1', createdAt: '2026-10-22', envelope: {
    version: 1, saltB64: Buffer.from(salt).toString('base64url'), ivB64: Buffer.from(iv).toString('base64url'),
    ctB64: cipher.subarray(0, -16).toString('base64url'), tagB64: cipher.subarray(-16).toString('base64url'),
  } }], decrypt: async (...args) => {
    const result = await webcrypto.subtle.decrypt(...args);
    started.resolve();
    await release.promise;
    return result;
  } });
  await page.flush();
  page.elements.get('unlock-pin').value = pin;
  const approving = page.elements.get('btn-unlock-pin').click();
  await started.promise;
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'request-settled', requestId: pendingRequest.requestId, state: 'CANCELED' }) });
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'approval-pending', request: { ...pendingRequest, requestId: 'request-2' } }) });
  release.resolve();
  await approving;
  await page.elements.get('btn-unlock-pin').click();
  assert.equal(page.calls.some(({ url }) => url.endsWith('/approve') || url.endsWith('/unlock')), false);
  assert.equal(page.elements.get('unlock-panel').classList.contains('hidden'), false);
});

test('entering the phone PIN sends one action-bound approval without any code entry on the PC', async () => {
  const pin = '12345678';
  const salt = new Uint8Array(16).fill(1);
  const iv = new Uint8Array(12).fill(2);
  const material = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const cipher = Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new Uint8Array(32).fill(7)));
  const unlocking = Promise.withResolvers();
  const unlockResponse = Promise.withResolvers();
  const page = createPhonePage({ pendingRequest, requestApi: (url) => {
    if (!url.endsWith('/approve')) return;
    unlocking.resolve();
    return unlockResponse.promise;
  }, records: [{ candidateId: 'phone-1', createdAt: '2026-10-22', envelope: {
    version: 1, saltB64: Buffer.from(salt).toString('base64url'), ivB64: Buffer.from(iv).toString('base64url'),
    ctB64: cipher.subarray(0, -16).toString('base64url'), tagB64: cipher.subarray(-16).toString('base64url'),
  } }] });
  await page.flush();
  page.elements.get('unlock-pin').value = pin;
  const approving = page.elements.get('btn-unlock-pin').click();
  await unlocking.promise;
  const calls = page.calls.filter(({ url }) => url.endsWith('/approve'));
  assert.equal(calls.length, 1);
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.u, Buffer.alloc(32, 7).toString('base64url'));
  assert.equal(payload.proof, require('node:crypto').createHmac('sha256', Buffer.alloc(32, 7)).update('anca-phone-pin-approval-v1\0').update(Buffer.from(pendingRequest.transcriptBase64, 'base64url')).digest('base64url'));
  assert.equal(page.calls.some(({ url }) => url.endsWith('/unlock')), false);
  assert.equal(page.elements.has('approval-code'), false);
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'request-settled', requestId: pendingRequest.requestId, state: 'CONSUMED' }) });
  unlockResponse.resolve({ ok: true, json: async () => ({ ok: true }) });
  await approving;
  await page.flush();
  assert.equal(page.elements.get('status-heading').textContent, 'Xong', 'A late unlock response must not replace the completed state with a waiting message');
  assert.match(page.elements.get('status-desc').textContent, /Đã gửi xác nhận cho PC/, 'Consuming approval must not claim the PC action has completed');
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'approval-pending', request: { ...pendingRequest, requestId: 'request-2' } }) });
  await page.elements.get('btn-unlock-pin').click();
  assert.equal(page.calls.filter(({ url }) => url.endsWith('/approve')).length, 1, 'The next action must require a fresh PIN');
  assert.equal(page.elements.get('unlock-panel').classList.contains('hidden'), false);
});

test('a late deny response cannot dismiss the next phone request', async () => {
  const response = Promise.withResolvers();
  const page = createPhonePage({ pendingRequest, requestApi: url => url.endsWith('/deny') ? response.promise : undefined });
  await page.flush();
  const denying = page.elements.get('btn-deny').click();
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'request-settled', requestId: pendingRequest.requestId, state: 'DENIED' }) });
  page.sources[0].onmessage({ data: JSON.stringify({ type: 'approval-pending', request: { ...pendingRequest, requestId: 'request-2' } }) });
  response.resolve({ ok: true, json: async () => ({ ok: true }) });
  await denying;
  assert.equal(page.elements.get('action-details').classList.contains('hidden'), false);
  assert.equal(page.elements.get('status-heading').textContent, 'Có yêu cầu cần duyệt');
});

test('a paired phone reopens after its anonymous session was lost and obtains a fresh CSRF token', async () => {
  const page = createPhonePage({ pendingRequest, sessionMissing: true });
  await page.flush();
  assert.equal(page.elements.get('card-masked').textContent, pendingRequest.maskedCard);
  assert.ok(page.calls.some(({ url }) => url === '/api/session/bootstrap'));
});

test('reopening an old QR link on the paired phone returns to approval without claiming its consumed token', async () => {
  const page = createPhonePage({ pendingRequest, hash: '#pair=pair-old.consumed-token' });
  await page.flush();
  assert.equal(page.pageLocation.hash, '');
  assert.equal(page.calls.some(({ url }) => url === '/api/pairing/claim'), false);
  assert.equal(page.elements.get('action-name').textContent, pendingRequest.actionLabel);
});

test('a fresh pairing link is removed from browser history while the unpaired phone can still claim it', async () => {
  const page = createPhonePage({ paired: false, hash: '#pair=pair-new.new-token', requestApi: url => url === '/api/pairing/claim'
    ? { ok: true, json: async () => ({ candidateId: 'candidate-1', comparisonCode: '123456' }) } : undefined });
  await page.flush();
  assert.equal(page.pageLocation.hash, '');
  assert.equal(page.elements.get('status-heading').textContent, 'Đã kết nối với PC');
  assert.equal(page.calls.some(({ url }) => url === '/api/pairing/claim'), true);
});

test('only the phone PIN completes a protected card save through the real HTTP bridge and SQLite service', async (context) => {
  const { createTestPasskeyVaultEnv } = require('./card-vault-fixture.cjs');
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');
  const { createPhoneApprovalService } = require('../.test-build/main/phone-approval.js');
  const { startPhoneBridge } = require('../.test-build/main/card-vault-phone-http.js');
  const { CardVaultService } = require('../.test-build/main/card-vault.js');
  const env = await createTestPasskeyVaultEnv(context);
  const phoneSecret = new Uint8Array(32).fill(7);
  const paired = await env.service.completePhoneSetup({ phoneSecret: Buffer.from(phoneSecret), deviceLabel: 'Integration phone' });
  const coordinator = createPhonePairingCoordinator({ expectedOrigin: 'http://127.0.0.1', rpId: '127.0.0.1' });
  const approval = createPhoneApprovalService({ db: env.db, coordinator, now: env.getClock, phoneOrigin: 'https://anca.test' });
  const bridge = await startPhoneBridge({ coordinator, approval, expectedOrigin: 'http://127.0.0.1' });
  const cookies = new Map([['device', paired.deviceToken]]);
  context.after(async () => { approval.dispose(); bridge.server.closeAllConnections(); await bridge.close(); });
  const service = new CardVaultService(env.db, env.deviceKeyStore, { clearOwnedContent() {}, dispose() {} }, { nowMs: env.getClock, phoneApproval: approval });
  const saving = service.createCardWithOptionalSecret({ alias: 'HTTP card', bin_6: '411111', card_last4: '1111', fullPan: '4111111111111111' });
  const request = approval.getActiveRequest();
  const pin = '12345678';
  const salt = new Uint8Array(16).fill(1);
  const iv = new Uint8Array(12).fill(2);
  const material = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const cipher = Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, phoneSecret));
  const page = createPhonePage({ now: env.getClock, records: [{ candidateId: 'phone-1', createdAt: '2026-10-22', envelope: {
    version: 1, saltB64: Buffer.from(salt).toString('base64url'), ivB64: Buffer.from(iv).toString('base64url'),
    ctB64: cipher.subarray(0, -16).toString('base64url'), tagB64: cipher.subarray(-16).toString('base64url'),
  } }], requestApi: async (url, init) => {
    const response = await fetch(`http://127.0.0.1:${bridge.port}${url}`, { ...init, headers: { ...init.headers, Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, value] = cookie.split(';')[0].split('=');
      cookies.set(name, value);
    }
    return response;
  } });
  const waitFor = async (predicate) => {
    const deadline = Date.now() + 3000;
    while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(predicate(), 'Phone page did not reach the expected state');
  };
  await waitFor(() => page.elements.get('action-name').textContent === request.actionLabel);
  assert.equal(env.db.getCards().length, 0);
  const activeCall = page.calls.find(({ url }) => url === '/api/requests/active');
  const approvalUrl = `http://127.0.0.1:${bridge.port}/api/requests/${request.requestId}/approve`;
  const approvalHeaders = { ...activeCall.init.headers, Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') };
  const missingProof = await fetch(approvalUrl, { method: 'POST', headers: approvalHeaders, body: JSON.stringify({ u: Buffer.from(phoneSecret).toString('base64url') }) });
  assert.equal(missingProof.status, 400, 'The old empty or secret-only approval payload cannot authorize an action');
  await missingProof.arrayBuffer();
  const missingCsrf = await fetch(approvalUrl, { method: 'POST', headers: { ...approvalHeaders, 'X-CSRF-Token': '' }, body: '{}' });
  assert.equal(missingCsrf.status, 403);
  await missingCsrf.arrayBuffer();
  const missingDevice = await fetch(approvalUrl, { method: 'POST', headers: { ...approvalHeaders, Cookie: `sid=${cookies.get('sid')}` }, body: '{}' });
  assert.equal(missingDevice.status, 401);
  await missingDevice.arrayBuffer();
  page.elements.get('unlock-pin').value = '00000000';
  await page.elements.get('btn-unlock-pin').click();
  assert.equal(env.db.getCards().length, 0, 'An incorrect PIN must not save the card');
  assert.equal(page.calls.some(({ url }) => url.endsWith('/approve')), false, 'An incorrect PIN must not send the secret');
  page.elements.get('unlock-pin').value = pin;
  await page.elements.get('btn-unlock-pin').click();
  const saved = await saving;
  assert.equal(saved.success, true, JSON.stringify(saved));
  assert.equal(env.db.getCards().length, 1);
  await waitFor(() => page.elements.get('status-heading').textContent === 'Xong');
  assert.equal(approval.getActiveRequest(), null);
});
