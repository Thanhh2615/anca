const { test } = require('node:test');
const assert = require('node:assert/strict');

test('Phase 2 Pairing - P2-01: beginPairing generates isolated candidate and 6-digit comparison code', () => {
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');

  const coordinator = createPhonePairingCoordinator({
    expectedOrigin: 'https://anca-pc.local:51888',
    rpId: 'anca-pc.local',
  });

  const view = coordinator.beginPairing({ synthetic: true });

  assert.ok(view.pairingId.startsWith('pair-'));
  assert.equal(view.status, 'PAIRING');
  assert.match(view.comparisonCode, /^\d{6}$/);
  assert.ok(view.qrUrl.includes(view.pairingId));
  assert.ok(view.qrUrl.includes('#pair='));
  assert.equal('token' in view, false);
});

test('Phase 2 Pairing - P2-02: claimPairing consumes token atomically and rejects replay or wrong token', () => {
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');

  const coordinator = createPhonePairingCoordinator({
    expectedOrigin: 'https://anca-pc.local:51888',
    rpId: 'anca-pc.local',
  });

  const view = coordinator.beginPairing({ synthetic: true });

  // Extract token from qrUrl fragment (#pair=pairingId.token.version)
  const fragment = view.qrUrl.split('#pair=')[1];
  const [pairingId, token] = fragment.split('.');

  // Wrong token rejects
  assert.throws(
    () =>
      coordinator.claimPairing({
        pairingId,
        token: 'wrong-token-value',
        clientSessionId: 'sess-1',
      }),
    /VALIDATION_ERROR|Invalid pairing token/
  );

  // Correct token claims candidate
  const claimResult = coordinator.claimPairing({
    pairingId,
    token,
    clientSessionId: 'sess-1',
  });

  assert.ok(claimResult.candidateId.startsWith('cand-'));
  assert.equal(claimResult.comparisonCode, view.comparisonCode);

  // Immediate second claim with same token must be rejected (atomic at-most-once)
  assert.throws(
    () =>
      coordinator.claimPairing({
        pairingId,
        token,
        clientSessionId: 'sess-1',
      }),
    /REQUEST_REPLAYED|already been claimed/
  );

  // Status is now CANDIDATE_PENDING
  const status = coordinator.getScopedStatus('sess-1');
  assert.equal(status.status, 'CANDIDATE_PENDING');
  assert.equal(status.comparisonCode, view.comparisonCode);

  // PC confirms candidate
  assert.doesNotThrow(() => coordinator.confirmCandidateOnPc(claimResult.candidateId));

  // Invalid candidate confirmation throws
  assert.throws(
    () => coordinator.confirmCandidateOnPc('cand-unknown'),
    /PHONE_NOT_PAIRED|Candidate not found/
  );
});

test('Phase 2 Pairing - P2-03: Expiry and cancellation invalidate pairing tokens', () => {
  let currentTime = 1000;
  const { createPhonePairingCoordinator } = require('../.test-build/main/card-vault-phone.js');

  const coordinator = createPhonePairingCoordinator({
    now: () => currentTime,
    expectedOrigin: 'https://anca-pc.local:51888',
    rpId: 'anca-pc.local',
    pairingTtlMs: 180000,
  });

  const view = coordinator.beginPairing({ synthetic: true });
  const fragment = view.qrUrl.split('#pair=')[1];
  const [pairingId, token] = fragment.split('.');

  // Advance time past 180s TTL
  currentTime += 180001;

  assert.throws(
    () =>
      coordinator.claimPairing({
        pairingId,
        token,
        clientSessionId: 'sess-1',
      }),
    /PAIRING_EXPIRED/
  );

  const status = coordinator.getScopedStatus('sess-1');
  assert.equal(status.status, 'EXPIRED');

  // Cancel all resets coordinator
  coordinator.cancelAll();
  assert.equal(coordinator.getScopedStatus().status, 'DORMANT');

  // Disposing coordinator rejects subsequent operations
  coordinator.dispose();
  assert.throws(() => coordinator.beginPairing({ synthetic: true }), /INTEGRITY_FAILED|disposed/);
});
