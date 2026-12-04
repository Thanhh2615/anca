import crypto from 'node:crypto';
import {
  PhonePublicStatus,
  PhonePairingView,
  serializePhonePairingView,
  PHONE_PROTOCOL_VERSION,
  PhoneDomainError,
} from '../shared/card-vault-phone';

export interface PhonePairingCoordinatorOptions {
  now?: () => number;
  randomBytes?: (size: number) => Buffer;
  expectedOrigin: string | null;
  rpId: string;
  pairingTtlMs?: number;
}

export interface CandidateRecord {
  candidateId: string;
  pairingId: string;
  clientSessionId: string;
  comparisonCode: string;
  confirmedOnPc: boolean;
  claimedAt: number;
  phoneReady: boolean;
  completed: boolean;
}

interface InternalPairingState {
  pairingId: string;
  tokenHash: Buffer;
  nonce: string;
  comparisonCode: string;
  qrUrl: string;
  issuedAt: number;
  expiresAt: number;
  consumed: boolean;
  traceId: string;
  status: PhonePublicStatus;
  candidate?: CandidateRecord;
}

export interface PhonePairingCoordinator {
  beginPairing(options?: { synthetic?: boolean; traceId?: string }): PhonePairingView;
  claimPairing(options: {
    pairingId: string;
    token: string;
    clientSessionId: string;
  }): { candidateId: string; comparisonCode: string };
  confirmCandidateOnPc(candidateId: string): void;
  markPhoneReady(clientSessionId: string): { candidateId: string; comparisonCode: string };
  getCandidateForSession(clientSessionId: string): {
    candidateId: string;
    pairingId: string;
    comparisonCode: string;
    confirmedOnPc: boolean;
    phoneReady: boolean;
    completed: boolean;
  } | null;
  markCandidateCompleted(candidateId: string): void;
  getScopedStatus(clientSessionId?: string): {
    status: PhonePublicStatus;
    comparisonCode?: string;
    candidateId?: string;
    confirmed?: boolean;
    phoneReady?: boolean;
  };
  cancelAll(): void;
  dispose(): void;
}

export function createPhonePairingCoordinator(
  options: PhonePairingCoordinatorOptions
): PhonePairingCoordinator {
  const now = options.now ?? (() => Date.now());
  const randomBytes = options.randomBytes ?? ((s) => crypto.randomBytes(s));
  const pairingTtlMs = options.pairingTtlMs ?? 180000; // 180s per spec
  const expectedOrigin = options.expectedOrigin;

  let currentPairing: InternalPairingState | null = null;
  let currentCandidate: CandidateRecord | null = null;
  let isDisposed = false;

  function ensureNotDisposed(): void {
    if (isDisposed) {
      throw new PhoneDomainError('INTEGRITY_FAILED', 'Coordinator has been disposed');
    }
  }

  function generateComparisonCode(pairingId: string, nonce: string): string {
    const hash = crypto
      .createHash('sha256')
      .update(`anca-pairing-compare-v1|${pairingId}|${nonce}|${expectedOrigin}`)
      .digest();
    // 6-digit deterministic comparison code
    const num = hash.readUInt32BE(0) % 1000000;
    return num.toString().padStart(6, '0');
  }

  return {
    beginPairing(opts?: { synthetic?: boolean; traceId?: string }): PhonePairingView {
      ensureNotDisposed();
      if (!expectedOrigin) throw new PhoneDomainError('NETWORK_SETUP_REQUIRED', 'Phone HTTPS origin is not configured');

      // Any new pairing invalidates prior pending session/candidate
      currentPairing = null;
      currentCandidate = null;

      const pairingId = `pair-${randomBytes(16).toString('hex')}`;
      const token = randomBytes(32).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(Buffer.from(token, 'utf8')).digest();
      const nonce = randomBytes(16).toString('hex');
      const comparisonCode = generateComparisonCode(pairingId, nonce);
      const currentTime = now();
      const expiresAt = currentTime + pairingTtlMs;
      const traceId = opts?.traceId ?? `trc-${randomBytes(8).toString('hex')}`;

      // Fragment URL per spec: https://<origin>/#pair=<pairingId>.<token>.<version>
      const qrUrl = `${expectedOrigin}/#pair=${pairingId}.${token}.${PHONE_PROTOCOL_VERSION}`;

      currentPairing = {
        pairingId,
        tokenHash,
        nonce,
        comparisonCode,
        qrUrl,
        issuedAt: currentTime,
        expiresAt,
        consumed: false,
        traceId,
        status: 'PAIRING',
      };

      return serializePhonePairingView(currentPairing);
    },

    claimPairing(claimOpts: {
      pairingId: string;
      token: string;
      clientSessionId: string;
    }): { candidateId: string; comparisonCode: string } {
      ensureNotDisposed();

      if (!currentPairing || currentPairing.pairingId !== claimOpts.pairingId) {
        throw new PhoneDomainError('PHONE_NOT_PAIRED', 'Pairing session not found or mismatched');
      }

      const currentTime = now();
      if (currentTime >= currentPairing.expiresAt) {
        currentPairing.status = 'EXPIRED';
        throw new PhoneDomainError('PAIRING_EXPIRED', 'Pairing token has expired');
      }

      if (currentPairing.consumed) {
        throw new PhoneDomainError('REQUEST_REPLAYED', 'Pairing token has already been claimed');
      }

      // Verify token constant-time
      const claimTokenHash = crypto
        .createHash('sha256')
        .update(Buffer.from(claimOpts.token, 'utf8'))
        .digest();

      if (!crypto.timingSafeEqual(claimTokenHash, currentPairing.tokenHash)) {
        throw new PhoneDomainError('VALIDATION_ERROR', 'Invalid pairing token');
      }

      // Consume token atomically
      currentPairing.consumed = true;
      currentPairing.status = 'CANDIDATE_PENDING';

      const candidateId = `cand-${randomBytes(16).toString('hex')}`;
      currentCandidate = {
        candidateId,
        pairingId: currentPairing.pairingId,
        clientSessionId: claimOpts.clientSessionId,
        comparisonCode: currentPairing.comparisonCode,
        confirmedOnPc: false,
        claimedAt: currentTime,
        phoneReady: false,
        completed: false,
      };

      currentPairing.candidate = currentCandidate;

      return {
        candidateId,
        comparisonCode: currentPairing.comparisonCode,
      };
    },

    confirmCandidateOnPc(candidateId: string): void {
      ensureNotDisposed();
      if (!currentCandidate || currentCandidate.candidateId !== candidateId) {
        throw new PhoneDomainError('PHONE_NOT_PAIRED', 'Candidate not found');
      }
      currentCandidate.confirmedOnPc = true;
      if (currentPairing) {
        currentPairing.status = 'CONFIRMED';
      }
    },

    markPhoneReady(clientSessionId: string): { candidateId: string; comparisonCode: string } {
      ensureNotDisposed();
      if (!currentCandidate || currentCandidate.clientSessionId !== clientSessionId) {
        throw new PhoneDomainError('PHONE_NOT_PAIRED', 'No claimed candidate for this session');
      }
      if (!currentPairing || currentPairing.pairingId !== currentCandidate.pairingId) {
        throw new PhoneDomainError('PAIRING_EXPIRED', 'Pairing session is no longer active');
      }
      if (now() >= currentPairing.expiresAt) {
        currentPairing.status = 'EXPIRED';
        throw new PhoneDomainError('PAIRING_EXPIRED', 'Pairing token has expired');
      }
      if (currentCandidate.completed) {
        throw new PhoneDomainError('REQUEST_REPLAYED', 'Pairing already completed');
      }
      currentCandidate.phoneReady = true;
      return {
        candidateId: currentCandidate.candidateId,
        comparisonCode: currentCandidate.comparisonCode,
      };
    },

    getCandidateForSession(clientSessionId: string): {
      candidateId: string;
      pairingId: string;
      comparisonCode: string;
      confirmedOnPc: boolean;
      phoneReady: boolean;
      completed: boolean;
    } | null {
      ensureNotDisposed();
      if (!currentCandidate || currentCandidate.clientSessionId !== clientSessionId) return null;
      return {
        candidateId: currentCandidate.candidateId,
        pairingId: currentCandidate.pairingId,
        comparisonCode: currentCandidate.comparisonCode,
        confirmedOnPc: currentCandidate.confirmedOnPc,
        phoneReady: currentCandidate.phoneReady,
        completed: currentCandidate.completed,
      };
    },

    markCandidateCompleted(candidateId: string): void {
      ensureNotDisposed();
      if (!currentCandidate || currentCandidate.candidateId !== candidateId) {
        throw new PhoneDomainError('PHONE_NOT_PAIRED', 'Candidate not found');
      }
      currentCandidate.completed = true;
      if (currentPairing) {
        currentPairing.status = 'CONFIRMED';
      }
    },

    getScopedStatus(clientSessionId?: string): {
      status: PhonePublicStatus;
      comparisonCode?: string;
      candidateId?: string;
      confirmed?: boolean;
      phoneReady?: boolean;
    } {
      ensureNotDisposed();
      if (!currentPairing) {
        return { status: 'DORMANT' };
      }

      const currentTime = now();
      if (
        currentTime >= currentPairing.expiresAt &&
        currentPairing.status !== 'CANDIDATE_PENDING' &&
        currentPairing.status !== 'CONFIRMED'
      ) {
        currentPairing.status = 'EXPIRED';
        return { status: 'EXPIRED' };
      }

      if (
        clientSessionId &&
        currentCandidate &&
        currentCandidate.clientSessionId === clientSessionId
      ) {
        return {
          status: currentPairing.status,
          comparisonCode: currentCandidate.comparisonCode,
          confirmed: currentCandidate.confirmedOnPc,
          phoneReady: currentCandidate.phoneReady,
        };
      }

      return {
        status: currentPairing.status,
        comparisonCode: currentPairing.comparisonCode,
        candidateId: currentCandidate?.candidateId,
        confirmed: currentCandidate?.confirmedOnPc ?? false,
        phoneReady: currentCandidate?.phoneReady ?? false,
      };
    },

    cancelAll(): void {
      currentPairing = null;
      currentCandidate = null;
    },

    dispose(): void {
      isDisposed = true;
      currentPairing = null;
      currentCandidate = null;
    },
  };
}
