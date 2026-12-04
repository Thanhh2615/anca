import crypto from 'node:crypto';
import { AppDatabase } from './database';
import { PhonePairingCoordinator } from './card-vault-phone';
import {
  buildActionTranscript,
  decodeStrictBase64url,
  deriveComparisonCode,
} from './card-vault-phone-crypto';
import { zeroizeBuffer } from './card-vault-crypto';
import {
  CardVaultV3ActionType,
  PhoneDomainError,
  PhonePairingView,
  PhonePublicStatus,
  PhoneConnectionStatus,
  PhoneApprovalState,
  PhoneApprovalProgress,
  PhoneNetworkState,
  normalizePhoneOrigin,
} from '../shared/card-vault-phone';

export type { PhoneApprovalState } from '../shared/card-vault-phone';

export interface PhoneApprovalRequestInput {
  actionType: CardVaultV3ActionType;
  cardId: number | null;
  cardUid: string | null;
  payloadDigestBase64: string;
  maskedCard: string;
  actionLabel: string;
}

export interface PhoneApprovalRequest {
  requestId: string;
  transcript: Buffer;
  comparisonCode: string;
  expiresAt: number;
  deviceId: string;
  actionType: CardVaultV3ActionType;
  cardId: number | null;
  cardUid: string | null;
  maskedCard: string;
  actionLabel: string;
}

export interface PhoneApprovalPendingView extends PhoneApprovalProgress {
  transcriptBase64: string;
}

export interface PairingCompletionResult {
  deviceId: string;
  deviceLabel: string;
  vaultId: string;
  keyId: string;
  deviceToken: string;
}

export type PairingCompletionHandler = (params: {
  phoneSecret: Buffer;
  deviceLabel: string;
}) => Promise<PairingCompletionResult>;

export type PhoneBridgeEvent =
  | { type: 'pairing-status'; status: PhonePublicStatus; confirmed: boolean; phoneReady: boolean }
  | { type: 'approval-pending'; request: PhoneApprovalPendingView }
  | { type: 'request-settled'; requestId: string; state: PhoneApprovalState };

export type PhoneApprovalListener = (event: PhoneBridgeEvent) => void;

export interface PhoneApprovalServiceOptions {
  db: AppDatabase;
  coordinator: PhonePairingCoordinator;
  now?: () => number;
  requestTtlMs?: number;
  maxApprovalAttempts?: number;
  maxActionsPerMinute?: number;
  phoneOrigin?: string | null;
  networkState?: PhoneNetworkState;
  isBridgeAvailable?: () => boolean;
  onPcApprovalPending?: (view: PhoneApprovalPendingView) => void;
  onPcApprovalSettled?: (view: { requestId: string; state: PhoneApprovalState; reasonCode?: string }) => void;
}

interface PendingApproval extends PhoneApprovalRequest {
  vaultId: string;
  state: PhoneApprovalState;
  attempts: number;
  timer: NodeJS.Timeout | null;
  promise: Promise<Buffer>;
  resolveSecret: (secret: Buffer) => void;
  rejectSecret: (error: Error) => void;
}

export interface PhoneApprovalService {
  beginPairing(options?: { traceId?: string }): PhonePairingView;
  confirmCandidateOnPc(candidateId: string): void;
  cancelPairing(): void;
  getPairingStatus(clientSessionId?: string): {
    status: PhonePublicStatus;
    comparisonCode?: string;
    candidateId?: string;
    confirmed?: boolean;
    phoneReady?: boolean;
  };
  markPhoneReady(clientSessionId: string): { candidateId: string; comparisonCode: string };
  completePairing(params: {
    clientSessionId: string;
    candidateId: string;
    phoneSecretBase64: string;
  }): Promise<PairingCompletionResult>;
  setPairingCompletionHandler(handler: PairingCompletionHandler | null): void;

  requestApproval(input: PhoneApprovalRequestInput): PhoneApprovalRequest;
  awaitSecret(requestId: string): Promise<Buffer>;
  approveWithSecret(requestId: string, phoneSecretBase64: string, proofBase64: string): void;
  deny(requestId: string, reasonCode?: string): void;
  cancel(requestId: string): void;
  getActiveRequest(): PhoneApprovalPendingView | null;
  verifyDeviceToken(token: string): { deviceId: string; label: string } | null;
  getConnectionStatus(): PhoneConnectionStatus;

  getDevices(): Array<{ deviceId: string; label: string; status: 'ACTIVE' | 'REVOKED'; createdAt: string; lastSeenAt: string | null }>;
  revokeDevice(deviceId: string): void;

  subscribe(listener: PhoneApprovalListener): () => void;
  dispose(): void;
}

function requirePhoneSecret(value: string): Buffer {
  let secret: Buffer;
  try {
    secret = decodeStrictBase64url(value, 32);
  } catch {
    throw new PhoneDomainError('VALIDATION_ERROR', 'Phone secret must be 32 base64url bytes');
  }
  if (secret.every((byte) => byte === 0)) {
    zeroizeBuffer(secret);
    throw new PhoneDomainError('VALIDATION_ERROR', 'Phone secret must not be all zero bytes');
  }
  return secret;
}

export function createPhoneApprovalService(options: PhoneApprovalServiceOptions): PhoneApprovalService {
  const { db, coordinator } = options;
  const now = options.now ?? (() => Date.now());
  const requestTtlMs = options.requestTtlMs ?? 90_000;
  const maxApprovalAttempts = options.maxApprovalAttempts ?? 5;
  const maxActionsPerMinute = options.maxActionsPerMinute ?? 10;
  const phoneOrigin = normalizePhoneOrigin(options.phoneOrigin);
  const configuredNetworkState = options.networkState ?? (phoneOrigin ? 'READY' : 'NETWORK_SETUP_REQUIRED');

  function getNetworkState(): PhoneNetworkState {
    if (!phoneOrigin && configuredNetworkState === 'READY') return 'NETWORK_SETUP_REQUIRED';
    if (configuredNetworkState !== 'READY') return configuredNetworkState;
    return options.isBridgeAvailable && !options.isBridgeAvailable() ? 'BRIDGE_UNAVAILABLE' : 'READY';
  }

  function requirePhoneNetwork(): void {
    const networkState = getNetworkState();
    if (phoneOrigin && networkState === 'READY') return;
    throw new PhoneDomainError(networkState === 'READY' ? 'NETWORK_SETUP_REQUIRED' : networkState, 'Phone HTTPS access is not configured or ready');
  }

  const pending = new Map<string, PendingApproval>();
  const activeRequestIds: string[] = [];
  const listeners = new Set<PhoneApprovalListener>();
  const phonePresence = new Map<string, number>();
  let completionHandler: PairingCompletionHandler | null = null;
  let activeRequestId: string | null = null;
  let disposed = false;

  function ensureNotDisposed(): void {
    if (disposed) throw new PhoneDomainError('INTEGRITY_FAILED', 'Phone approval service has been disposed');
  }

  function emit(event: PhoneBridgeEvent): void {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // A broken SSE listener must never break the approval state machine.
      }
    }
  }

  function settle(view: PendingApproval, state: PhoneApprovalState, reasonCode?: string): void {
    view.state = state;
    if (view.timer) {
      clearTimeout(view.timer);
      view.timer = null;
    }
    if (activeRequestId === view.requestId) activeRequestId = null;
    try {
      db.updateCardVaultRequestState({
        requestId: view.requestId,
        state,
        attempts: view.attempts,
        consumedAt: state === 'CONSUMED' ? new Date(now()).toISOString() : null,
      });
    } catch {
      // Audit mirror is best-effort; the in-memory state machine already settled.
    }
    emit({ type: 'request-settled', requestId: view.requestId, state });
    options.onPcApprovalSettled?.({ requestId: view.requestId, state, reasonCode });
  }

  function fail(view: PendingApproval, code: 'REQUEST_DENIED' | 'REQUEST_EXPIRED' | 'USER_VERIFICATION_CANCELED' | 'APPROVAL_ATTEMPTS_EXCEEDED' | 'VALIDATION_ERROR' | 'DEVICE_REVOKED', message: string): void {
    view.rejectSecret(new PhoneDomainError(code, message));
  }

  function getPendingOrThrow(requestId: string): PendingApproval {
    const view = pending.get(requestId);
    if (!view) throw new PhoneDomainError('REQUEST_EXPIRED', 'Approval request not found');
    return view;
  }

  function assertLive(view: PendingApproval): void {
    if (now() >= view.expiresAt && view.state !== 'CONSUMED') {
      settle(view, 'EXPIRED');
      fail(view, 'REQUEST_EXPIRED', 'Approval request expired');
      pending.delete(view.requestId);
      throw new PhoneDomainError('REQUEST_EXPIRED', 'Approval request expired');
    }
  }

  function pruneRateWindow(): void {
    const cutoff = now() - 60_000;
    while (activeRequestIds.length > 0 && Number(activeRequestIds[0]) < cutoff) {
      activeRequestIds.shift();
    }
  }

  function pendingView(view: PendingApproval): PhoneApprovalPendingView {
    return {
      requestId: view.requestId, actionType: view.actionType, cardId: view.cardId,
      maskedCard: view.maskedCard, actionLabel: view.actionLabel,
      comparisonCode: view.comparisonCode, expiresAt: view.expiresAt,
      transcriptBase64: view.transcript.toString('base64url'), state: view.state,
      remainingAttempts: Math.max(0, maxApprovalAttempts - view.attempts),
    };
  }

  function publishProgress(view: PendingApproval): void {
    const progress = pendingView(view);
    emit({ type: 'approval-pending', request: progress });
    options.onPcApprovalPending?.(progress);
  }

  function rejectApprovalAttempt(view: PendingApproval): void {
    view.attempts += 1;
    if (view.attempts >= maxApprovalAttempts) {
      settle(view, 'DENIED', 'APPROVAL_ATTEMPTS_EXCEEDED');
      fail(view, 'APPROVAL_ATTEMPTS_EXCEEDED', 'Too many invalid phone approval proofs');
      pending.delete(view.requestId);
      return;
    }
    db.updateCardVaultRequestState({ requestId: view.requestId, state: view.state, attempts: view.attempts });
    publishProgress(view);
  }

  return {
    beginPairing(pairingOptions?: { traceId?: string }): PhonePairingView {
      ensureNotDisposed();
      requirePhoneNetwork();
      return coordinator.beginPairing(pairingOptions);
    },

    confirmCandidateOnPc(candidateId: string): void {
      ensureNotDisposed();
      coordinator.confirmCandidateOnPc(candidateId);
      const status = coordinator.getScopedStatus();
      emit({
        type: 'pairing-status',
        status: status.status,
        confirmed: status.confirmed ?? false,
        phoneReady: status.phoneReady ?? false,
      });
    },

    cancelPairing(): void {
      ensureNotDisposed();
      coordinator.cancelAll();
      emit({ type: 'pairing-status', status: 'DORMANT', confirmed: false, phoneReady: false });
    },

    getPairingStatus(clientSessionId?: string) {
      ensureNotDisposed();
      return coordinator.getScopedStatus(clientSessionId);
    },

    markPhoneReady(clientSessionId: string) {
      ensureNotDisposed();
      const result = coordinator.markPhoneReady(clientSessionId);
      emit({ type: 'pairing-status', status: 'CANDIDATE_PENDING', confirmed: false, phoneReady: true });
      return result;
    },

    async completePairing(params: {
      clientSessionId: string;
      candidateId: string;
      phoneSecretBase64: string;
    }): Promise<PairingCompletionResult> {
      ensureNotDisposed();
      if (!completionHandler) {
        throw new PhoneDomainError('INTEGRITY_FAILED', 'Pairing completion handler is not registered');
      }
      const candidate = coordinator.getCandidateForSession(params.clientSessionId);
      if (!candidate || candidate.candidateId !== params.candidateId) {
        throw new PhoneDomainError('PHONE_NOT_PAIRED', 'Unknown pairing candidate for this session');
      }
      // Fail closed: the PC operator must have confirmed this exact candidate.
      if (!candidate.confirmedOnPc) {
        throw new PhoneDomainError('PAIRING_EXPIRED', 'Pairing candidate is not confirmed on the PC yet');
      }
      if (candidate.completed) {
        throw new PhoneDomainError('REQUEST_REPLAYED', 'Pairing candidate already completed');
      }
      if (!candidate.phoneReady) {
        throw new PhoneDomainError('PAIRING_EXPIRED', 'Phone has not finished PIN setup');
      }

      const phoneSecret = requirePhoneSecret(params.phoneSecretBase64);
      try {
        const result = await completionHandler({ phoneSecret, deviceLabel: 'Điện thoại của tôi' });
        coordinator.markCandidateCompleted(params.candidateId);
        emit({ type: 'pairing-status', status: 'CONFIRMED', confirmed: true, phoneReady: true });
        return result;
      } finally {
        zeroizeBuffer(phoneSecret);
      }
    },

    setPairingCompletionHandler(handler: PairingCompletionHandler | null): void {
      completionHandler = handler;
    },

    requestApproval(input: PhoneApprovalRequestInput): PhoneApprovalRequest {
      ensureNotDisposed();
      requirePhoneNetwork();

      const config = db.getCardVaultConfigRow();
      if (!config) throw new PhoneDomainError('VAULT_NOT_CONFIGURED', 'Vault is not configured');
      const policy = db.getCardVaultPolicyRow();
      if (!policy || policy.mode !== 'V3_PHONE_APPROVAL') {
        throw new PhoneDomainError('LEGACY_V2_REQUIRES_MIGRATION', 'Vault requires migration before phone approval');
      }
      const device = db.getActiveCardVaultPhoneDevice(config.vaultId);
      if (!device) throw new PhoneDomainError('PHONE_NOT_PAIRED', 'No active phone device');

      if (activeRequestId) {
        const existing = pending.get(activeRequestId);
        if (existing && now() < existing.expiresAt) {
          throw new PhoneDomainError('CONCURRENT_REQUEST', 'Another approval request is already pending');
        }
        if (existing) {
          settle(existing, 'EXPIRED');
          pending.delete(existing.requestId);
        }
      }

      pruneRateWindow();
      if (activeRequestIds.length >= maxActionsPerMinute) {
        throw new PhoneDomainError('RATE_LIMITED', 'Too many approval requests in the last minute');
      }

      const requestId = `req-${crypto.randomUUID()}`;
      const challengeBase64 = crypto.randomBytes(32).toString('base64url');
      const expiresAt = now() + requestTtlMs;
      const transcript = buildActionTranscript({
        vaultId: config.vaultId,
        requestId,
        deviceId: device.deviceId,
        actionType: input.actionType,
        cardId: input.cardId,
        cardUid: input.cardUid,
        payloadDigestBase64: input.payloadDigestBase64,
        challengeBase64,
        expiresAt,
      });
      const comparisonCode = deriveComparisonCode(transcript);
      let resolveSecret: (secret: Buffer) => void = () => undefined;
      let rejectSecret: (error: Error) => void = () => undefined;
      const promise = new Promise<Buffer>((resolve, reject) => {
        resolveSecret = resolve;
        rejectSecret = reject;
      });
      // Avoid unhandled rejections when the caller never awaits (e.g. UI dismissed first).
      promise.catch(() => undefined);

      const view: PendingApproval = {
        requestId,
        vaultId: config.vaultId,
        deviceId: device.deviceId,
        transcript,
        comparisonCode,
        expiresAt,
        actionType: input.actionType,
        cardId: input.cardId,
        cardUid: input.cardUid,
        maskedCard: input.maskedCard,
        actionLabel: input.actionLabel,
        state: 'PENDING_PHONE_APPROVAL',
        attempts: 0,
        timer: null,
        promise,
        resolveSecret,
        rejectSecret,
      };

      view.timer = setTimeout(() => {
        if (view.state === 'CONSUMED') return;
        settle(view, 'EXPIRED', 'REQUEST_EXPIRED');
        fail(view, 'REQUEST_EXPIRED', 'Approval request expired');
        pending.delete(view.requestId);
      }, Math.max(0, expiresAt - now()));
      if (typeof view.timer.unref === 'function') view.timer.unref();

      pending.set(requestId, view);
      activeRequestId = requestId;
      activeRequestIds.push(String(now()));

      db.insertCardVaultRequest({
        requestId,
        vaultId: config.vaultId,
        deviceId: device.deviceId,
        actionType: input.actionType,
        cardId: input.cardId,
        cardUid: input.cardUid,
        payloadDigest: input.payloadDigestBase64,
        transcriptHash: crypto.createHash('sha256').update(transcript).digest('hex'),
        state: view.state,
        attempts: 0,
        createdAt: new Date(now()).toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
        consumedAt: null,
        traceId: `trc-${crypto.randomBytes(8).toString('hex')}`,
      });

      publishProgress(view);

      return {
        requestId,
        transcript,
        comparisonCode,
        expiresAt,
        deviceId: device.deviceId,
        actionType: input.actionType,
        cardId: input.cardId,
        cardUid: input.cardUid,
        maskedCard: input.maskedCard,
        actionLabel: input.actionLabel,
      };
    },

    async awaitSecret(requestId: string): Promise<Buffer> {
      const view = getPendingOrThrow(requestId);
      assertLive(view);
      return view.promise;
    },

    approveWithSecret(requestId: string, phoneSecretBase64: string, proofBase64: string): void {
      ensureNotDisposed();
      const view = getPendingOrThrow(requestId);
      assertLive(view);
      if (view.state !== 'PENDING_PHONE_APPROVAL') {
        throw new PhoneDomainError('REQUEST_REPLAYED', 'Approval request has already settled');
      }
      const secret = requirePhoneSecret(phoneSecretBase64);
      try {
        const proof = decodeStrictBase64url(proofBase64, 32);
        const expected = crypto.createHmac('sha256', secret).update('anca-phone-pin-approval-v1\0').update(view.transcript).digest();
        if (!crypto.timingSafeEqual(proof, expected)) {
          rejectApprovalAttempt(view);
          throw new PhoneDomainError('INVALID_APPROVAL_PROOF', 'Phone approval does not match this request');
        }
        const device = db.getActiveCardVaultPhoneDevice(view.vaultId);
        if (!device || device.deviceId !== view.deviceId) {
          throw new PhoneDomainError('DEVICE_REVOKED', 'Approval device is no longer active');
        }
        settle(view, 'CONSUMED');
        pending.delete(requestId);
        view.resolveSecret(secret);
      } catch (error) {
        zeroizeBuffer(secret);
        throw error;
      }
    },

    deny(requestId: string, reasonCode?: string): void {
      ensureNotDisposed();
      const view = pending.get(requestId);
      if (!view) return;
      settle(view, 'DENIED', reasonCode ?? 'REQUEST_DENIED');
      fail(view, 'REQUEST_DENIED', 'Approval request was denied');
      pending.delete(requestId);
    },

    cancel(requestId: string): void {
      ensureNotDisposed();
      const view = pending.get(requestId);
      if (!view) return;
      settle(view, 'CANCELED', 'USER_VERIFICATION_CANCELED');
      fail(view, 'USER_VERIFICATION_CANCELED', 'Approval request was canceled');
      pending.delete(requestId);
    },

    getActiveRequest(): PhoneApprovalPendingView | null {
      if (!activeRequestId) return null;
      const view = pending.get(activeRequestId);
      if (!view) return null;
      if (now() >= view.expiresAt) return null;
      return pendingView(view);
    },

    verifyDeviceToken(token: string): { deviceId: string; label: string } | null {
      if (typeof token !== 'string' || token.length === 0 || token.length > 256) return null;
      const config = db.getCardVaultConfigRow();
      if (!config) return null;
      const activeDevice = db.getActiveCardVaultPhoneDevice(config.vaultId);
      if (!activeDevice) return null;
      const candidateHash = Buffer.from(
        crypto.createHash('sha256').update(token, 'utf8').digest('hex'),
        'utf8'
      );
      const storedHash = Buffer.from(activeDevice.deviceTokenHash, 'utf8');
      if (candidateHash.byteLength !== storedHash.byteLength) return null;
      if (!crypto.timingSafeEqual(candidateHash, storedHash)) return null;
      const previousSeen = phonePresence.get(activeDevice.deviceId);
      phonePresence.set(activeDevice.deviceId, now());
      if (previousSeen === undefined || !activeDevice.lastSeenAt || now() - Date.parse(activeDevice.lastSeenAt) >= 15_000) db.touchCardVaultPhoneDevice(activeDevice.deviceId);
      return { deviceId: activeDevice.deviceId, label: activeDevice.label };
    },

    getConnectionStatus(): PhoneConnectionStatus {
      const config = db.getCardVaultConfigRow();
      const device = config ? db.getActiveCardVaultPhoneDevice(config.vaultId) : null;
      const lastSeen = device ? phonePresence.get(device.deviceId) : undefined;
      const networkState = getNetworkState();
      return {
        state: !device ? 'NOT_PAIRED' : lastSeen !== undefined && now() - lastSeen < 15_000 ? 'ONLINE' : 'OFFLINE',
        deviceId: device?.deviceId ?? null,
        deviceLabel: device?.label ?? null,
        lastSeenAt: lastSeen === undefined ? device?.lastSeenAt ?? null : new Date(lastSeen).toISOString(),
        phoneUrl: phoneOrigin && networkState === 'READY' ? `${phoneOrigin}/` : null,
        networkState,
      };
    },

    getDevices() {
      const config = db.getCardVaultConfigRow();
      if (!config) return [];
      return db.getCardVaultPhoneDevices(config.vaultId).map((device) => ({
        deviceId: device.deviceId,
        label: device.label,
        status: device.status,
        createdAt: device.createdAt,
        lastSeenAt: device.lastSeenAt,
      }));
    },

    revokeDevice(deviceId: string): void {
      ensureNotDisposed();
      const config = db.getCardVaultConfigRow();
      if (!config) throw new PhoneDomainError('VAULT_NOT_CONFIGURED', 'Vault is not configured');
      db.revokeCardVaultPhoneDeviceTransaction({ vaultId: config.vaultId, deviceId });
      for (const view of pending.values()) {
        if (view.deviceId === deviceId) {
          settle(view, 'CANCELED', 'DEVICE_REVOKED');
          fail(view, 'DEVICE_REVOKED', 'Phone device was revoked');
          pending.delete(view.requestId);
        }
      }
    },

    subscribe(listener: PhoneApprovalListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    dispose(): void {
      disposed = true;
      for (const view of pending.values()) {
        if (view.timer) clearTimeout(view.timer);
        view.timer = null;
        view.state = 'CANCELED';
        view.rejectSecret(new PhoneDomainError('USER_VERIFICATION_CANCELED', 'Application is shutting down'));
      }
      pending.clear();
      listeners.clear();
      phonePresence.clear();
      activeRequestId = null;
      completionHandler = null;
      coordinator.dispose();
    },
  };
}
