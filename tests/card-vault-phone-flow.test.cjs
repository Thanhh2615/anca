const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createTestPasskeyVaultEnv } = require('./card-vault-fixture.cjs');

async function createPhoneVault(context, phoneOrigin = 'https://pc.test.ts.net', approvalOptions = {}) {
  const env = await createTestPasskeyVaultEnv(context);
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');
  const { createPhoneApprovalService } = require('../.test-build/main/phone-approval.js');
  const coordinator = createPhonePairingCoordinator({ expectedOrigin: 'https://pc.test.ts.net', rpId: 'pc.test.ts.net' });
  const phoneSecret = crypto.randomBytes(32);
  const paired = await env.service.completePhoneSetup({ phoneSecret, deviceLabel: 'Test iPhone' });
  const approval = createPhoneApprovalService({ db: env.db, coordinator, now: env.getClock, phoneOrigin, ...approvalOptions });
  context.after(() => approval.dispose());
  return { ...env, approval, paired, phoneSecret };
}

test('a localhost phone origin never becomes an iPhone access link or an approval request', async (context) => {
  const env = await createPhoneVault(context, 'http://localhost:51888');
  assert.equal(env.approval.getConnectionStatus().phoneUrl, null);
  assert.equal(env.approval.getConnectionStatus().networkState, 'NETWORK_SETUP_REQUIRED');
  assert.throws(() => env.approval.beginPairing(), /NETWORK_SETUP_REQUIRED/);
  assert.throws(() => env.approval.requestApproval({
    actionType: 'VAULT_CREATE_CARD', cardId: null, cardUid: 'blocked-card',
    payloadDigestBase64: crypto.randomBytes(32).toString('base64url'),
    maskedCard: '411111••••1111', actionLabel: 'Add card',
  }), /NETWORK_SETUP_REQUIRED/);
  assert.equal(env.approval.getActiveRequest(), null);
  const { CardVaultService } = require('../.test-build/main/card-vault.js');
  const service = new CardVaultService(env.db, env.deviceKeyStore, { clearOwnedContent() {}, dispose() {} }, { nowMs: env.getClock, phoneApproval: env.approval });
  const pairing = service.beginPhoneSetup();
  assert.equal(pairing.success, false);
  assert.equal(pairing.error.code, 'NETWORK_SETUP_REQUIRED');
  const saved = await service.createCardWithOptionalSecret({ alias: 'Blocked card', bin_6: '411111', card_last4: '1111', fullPan: '4111111111111111' });
  assert.equal(saved.success, false);
  assert.equal(saved.error.code, 'NETWORK_SETUP_REQUIRED');
  assert.equal(env.db.getCards().length, 0);
});

test('a configured HTTPS domain is not advertised when the local phone bridge failed to start', async (context) => {
  const env = await createPhoneVault(context, 'https://pc.test.ts.net', { isBridgeAvailable: () => false });
  const connection = env.approval.getConnectionStatus();
  assert.equal(connection.phoneUrl, null);
  assert.equal(connection.networkState, 'BRIDGE_UNAVAILABLE');
  assert.throws(() => env.approval.beginPairing(), /BRIDGE_UNAVAILABLE/);
});

test('phone connection reports the paired device and expires live presence after heartbeats stop', async (context) => {
  const env = await createPhoneVault(context);
  assert.equal(env.approval.getConnectionStatus().state, 'OFFLINE');
  env.approval.verifyDeviceToken(env.paired.deviceToken);
  const online = env.approval.getConnectionStatus();
  assert.equal(online.state, 'ONLINE');
  assert.equal(online.deviceLabel, 'Test iPhone');
  assert.equal(online.deviceId, env.paired.deviceId);
  assert.equal(online.phoneUrl, 'https://pc.test.ts.net/');
  assert.equal(JSON.stringify(online).includes(env.paired.deviceToken), false);
  env.advanceSteps(1);
  assert.equal(env.approval.getConnectionStatus().state, 'OFFLINE');
});

test('a PIN-unlocked phone saves and reveals a protected card without entering a code on the PC', async (context) => {
  const env = await createPhoneVault(context);
  const { CardVaultService } = require('../.test-build/main/card-vault.js');
  const service = new CardVaultService(env.db, env.deviceKeyStore, { clearOwnedContent() {}, dispose() {} }, { nowMs: env.getClock, phoneApproval: env.approval });
  const saving = service.createCardWithOptionalSecret({ alias: 'Integration card', bin_6: '411111', card_last4: '1111', fullPan: '4111111111111111', funding_type: 'HYBRID' });
  const pending = env.approval.getActiveRequest();
  assert.ok(pending);
  assert.equal(env.db.getCards().length, 0);
  const approve = () => {
    const view = env.approval.getActiveRequest();
    const proof = crypto.createHmac('sha256', env.phoneSecret).update('anca-phone-pin-approval-v1\0').update(Buffer.from(view.transcriptBase64, 'base64url')).digest('base64url');
    env.approval.approveWithSecret(view.requestId, env.phoneSecret.toString('base64url'), proof);
  };
  approve();
  const saved = await saving;
  assert.equal(saved.success, true, JSON.stringify(saved));
  assert.equal(env.db.getCards().length, 1);
  assert.equal(env.db.getCards()[0].funding_type, 'HYBRID');
  const revealing = service.revealCardNumber({ cardId: saved.data.cardId, cardUid: saved.data.cardUid });
  approve();
  const revealed = await revealing;
  assert.equal(revealed.success, true, JSON.stringify(revealed));
  assert.equal(revealed.data.fullPan, '4111111111111111');
  const canceling = service.createCardWithOptionalSecret({ alias: 'Canceled card', bin_6: '411111', card_last4: '1111', fullPan: '4111111111111111' });
  env.approval.cancel(env.approval.getActiveRequest().requestId);
  assert.equal((await canceling).success, false);
  assert.equal(env.db.getCards().length, 1);
});

test('phone-approved copy survives switching applications for pasting and clears on security events', async context => {
  const env = await createPhoneVault(context);
  const { CardVaultService } = require('../.test-build/main/card-vault.js');
  const clipboard = { writes: [], clears: 0 };
  const adapter = {
    writeProtectedPan: (pan, ttlSeconds) => {
      clipboard.writes.push({ pan, ttlSeconds });
      return { ttlSeconds, clearsAt: new Date(env.getClock() + ttlSeconds * 1000).toISOString(), requestId: 'copy-receipt' };
    },
    clearOwnedContent: () => { clipboard.clears += 1; },
    dispose() {},
  };
  const service = new CardVaultService(env.db, env.deviceKeyStore, adapter, { nowMs: env.getClock, phoneApproval: env.approval });
  const approve = () => {
    const request = env.approval.getActiveRequest();
    assert.ok(request);
    const proof = crypto.createHmac('sha256', env.phoneSecret).update('anca-phone-pin-approval-v1\0').update(Buffer.from(request.transcriptBase64, 'base64url')).digest('base64url');
    env.approval.approveWithSecret(request.requestId, env.phoneSecret.toString('base64url'), proof);
  };
  const saving = service.createCardWithOptionalSecret({ alias: 'Copy regression', bin_6: '411111', card_last4: '1111', fullPan: '4111111111111111' });
  approve();
  const saved = await saving;
  assert.equal(saved.success, true);
  const copying = service.copyCardNumber({ cardId: saved.data.cardId, cardUid: saved.data.cardUid });
  assert.equal(clipboard.writes.length, 0, 'No clipboard side effect before phone approval');
  approve();
  const copied = await copying;
  assert.equal(copied.success, true);
  assert.equal('fullPan' in copied.data, false, 'Never return full PAN over copy IPC');
  assert.equal(clipboard.writes[0].pan, '4111111111111111');
  for (const reason of ['window_blur', 'window_minimize', 'window_hide']) service.handleSecurityLifecycleEvent(reason);
  assert.equal(clipboard.clears, 0, 'Switching applications to paste must preserve the clipboard TTL');
  assert.equal(copied.data.ttlSeconds, 60);
  for (const reason of ['os_lock_screen', 'os_suspend', 'window_closed', 'before_quit']) service.handleSecurityLifecycleEvent(reason);
  assert.equal(clipboard.clears, 4, 'Security events must still wipe owned clipboard content immediately');
});

test('phone approval rejects a changed proof, binds it to one action and refuses replay', async (context) => {
  const env = await createPhoneVault(context);
  const request = env.approval.requestApproval({
    actionType: 'VAULT_CREATE_CARD', cardId: null, cardUid: 'card-1',
    payloadDigestBase64: crypto.randomBytes(32).toString('base64url'),
    maskedCard: '411111••••1111', actionLabel: 'Thêm thẻ',
  });
  const oldProof = crypto.createHmac('sha256', env.phoneSecret).update('anca-phone-pin-approval-v1\0').update(request.transcript).digest('base64url');
  assert.throws(() => env.approval.approveWithSecret(request.requestId, env.phoneSecret.toString('base64url'), Buffer.alloc(32).toString('base64url')), /INVALID_APPROVAL_PROOF/);
  assert.equal(env.approval.getActiveRequest().remainingAttempts, 4);
  env.approval.cancel(request.requestId);
  const next = env.approval.requestApproval({
    actionType: 'VAULT_DELETE_CARD', cardId: 1, cardUid: 'card-2',
    payloadDigestBase64: crypto.randomBytes(32).toString('base64url'),
    maskedCard: '411111••••1111', actionLabel: 'Xóa thẻ',
  });
  assert.throws(() => env.approval.approveWithSecret(next.requestId, env.phoneSecret.toString('base64url'), oldProof), /INVALID_APPROVAL_PROOF/);
  assert.equal(env.approval.getActiveRequest().state, 'PENDING_PHONE_APPROVAL');
  const secretResult = env.approval.awaitSecret(next.requestId);
  const proof = crypto.createHmac('sha256', env.phoneSecret).update('anca-phone-pin-approval-v1\0').update(next.transcript).digest('base64url');
  env.approval.approveWithSecret(next.requestId, env.phoneSecret.toString('base64url'), proof);
  assert.deepEqual(await secretResult, env.phoneSecret);
  assert.throws(() => env.approval.approveWithSecret(next.requestId, env.phoneSecret.toString('base64url'), proof), /REQUEST_EXPIRED|REQUEST_REPLAYED/);
});

test('expired phone approvals cannot release an unlock secret', async context => {
  const env = await createPhoneVault(context, 'https://pc.test.ts.net', { requestTtlMs: 1000 });
  const request = env.approval.requestApproval({ actionType: 'VAULT_COPY_PAN', cardId: 1, cardUid: 'expiry-card', payloadDigestBase64: crypto.randomBytes(32).toString('base64url'), maskedCard: '411111••••1111', actionLabel: 'Copy' });
  const secret = env.approval.awaitSecret(request.requestId);
  const proof = crypto.createHmac('sha256', env.phoneSecret).update('anca-phone-pin-approval-v1\0').update(request.transcript).digest('base64url');
  env.advanceSteps(1);
  assert.throws(() => env.approval.approveWithSecret(request.requestId, env.phoneSecret.toString('base64url'), proof), /REQUEST_EXPIRED/);
  await assert.rejects(secret, /REQUEST_EXPIRED/);
  assert.equal(env.approval.getActiveRequest(), null);
});

test('invalid phone approval proofs are limited to five attempts and never release the secret', async context => {
  const env = await createPhoneVault(context);
  const request = env.approval.requestApproval({ actionType: 'VAULT_COPY_PAN', cardId: 1, cardUid: 'limited-card', payloadDigestBase64: crypto.randomBytes(32).toString('base64url'), maskedCard: '411111••••1111', actionLabel: 'Copy' });
  const secret = env.approval.awaitSecret(request.requestId);
  for (const attempt of [1, 2, 3, 4, 5]) {
    assert.throws(() => env.approval.approveWithSecret(request.requestId, env.phoneSecret.toString('base64url'), Buffer.alloc(32).toString('base64url')), /INVALID_APPROVAL_PROOF/);
    if (attempt < 5) assert.equal(env.approval.getActiveRequest().remainingAttempts, 5 - attempt);
  }
  await assert.rejects(secret, /APPROVAL_ATTEMPTS_EXCEEDED/);
  assert.equal(env.approval.getActiveRequest(), null);
});

test('locking Windows while adding a card cancels the request and discards any late phone response', async (context) => {
  const env = await createPhoneVault(context);
  const { CardVaultService } = require('../.test-build/main/card-vault.js');
  const service = new CardVaultService(env.db, env.deviceKeyStore, { clearOwnedContent() {}, dispose() {} }, { nowMs: env.getClock, phoneApproval: env.approval });
  const saving = service.createCardWithOptionalSecret({ alias: 'Locked card', bin_6: '411111', card_last4: '1111', fullPan: '4111111111111111' });
  const request = env.approval.getActiveRequest();
  service.handleSecurityLifecycleEvent('os_lock_screen');
  assert.equal(env.approval.getActiveRequest(), null);
  assert.throws(() => env.approval.approveWithSecret(request.requestId, env.phoneSecret.toString('base64url'), Buffer.alloc(32).toString('base64url')), /REQUEST_EXPIRED/);
  assert.equal((await saving).success, false);
  assert.equal(env.db.getCards().length, 0);
});

test('an anonymous session cannot subscribe to the paired phone approval stream', async (context) => {
  const env = await createPhoneVault(context);
  const { startPhoneBridge } = require('../.test-build/main/card-vault-phone-http.js');
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');
  const bridge = await startPhoneBridge({ coordinator: createPhonePairingCoordinator({ expectedOrigin: 'http://127.0.0.1', rpId: '127.0.0.1' }), approval: env.approval, expectedOrigin: 'http://127.0.0.1' });
  try {
    const base = `http://127.0.0.1:${bridge.port}`;
    const bootstrap = await fetch(`${base}/api/session/bootstrap`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
    await bootstrap.json();
    const events = await fetch(`${base}/api/events`, { headers: { Cookie: cookie } });
    await events.body.cancel();
    assert.equal(events.status, 401);
  } finally {
    bridge.server.closeAllConnections();
    await bridge.close();
  }
});
