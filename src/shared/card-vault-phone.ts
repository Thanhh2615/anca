export const PHONE_PROTOCOL_VERSION = 1 as const;
export const PHONE_V3_PROTOCOL_VERSION = 3 as const;
export const PHONE_SECRET_ENVELOPE_VERSION = 1 as const;
export const PHONE_ROOT_PROTECTOR_VERSION = 1 as const;
export const CARD_VAULT_PHONE_PROFILE = 'V2_PHONE_WEB_PRF' as const;
export const CARD_VAULT_PHONE_V3_PROFILE = 'V3_PHONE_PIN_PBKDF2' as const;

export type PhoneProtocolVersion = typeof PHONE_PROTOCOL_VERSION;
export type PhoneV3ProtocolVersion = typeof PHONE_V3_PROTOCOL_VERSION;
export type PhoneSecretEnvelopeVersion = typeof PHONE_SECRET_ENVELOPE_VERSION;
export type PhoneRootProtectorVersion = typeof PHONE_ROOT_PROTECTOR_VERSION;
export type CardVaultPhoneProfile = typeof CARD_VAULT_PHONE_PROFILE;
export type CardVaultPhoneV3Profile = typeof CARD_VAULT_PHONE_V3_PROFILE;

export type PhoneNetworkState = 'READY' | 'NETWORK_SETUP_REQUIRED' | 'TAILSCALE_OFFLINE' | 'HTTPS_NOT_READY' | 'BRIDGE_UNAVAILABLE';

export interface PhoneNetworkStatus {
  state: PhoneNetworkState;
  origin: string | null;
}

/** Only remote HTTPS origins can be advertised to a phone; renderer/dev URLs are unrelated. */
export function normalizePhoneOrigin(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    const hostname = url.hostname.replace(/\.$/, '').toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    if (!hostname.includes('.') || hostname.endsWith('.localhost') || hostname === 'localhost' || /^\d+(\.\d+){3}$/.test(hostname)) return null;
    if (!hostname.split('.').every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export interface PhoneConnectionStatus {
  state: 'NOT_PAIRED' | 'OFFLINE' | 'ONLINE';
  deviceId: string | null;
  deviceLabel: string | null;
  lastSeenAt: string | null;
  phoneUrl: string | null;
  networkState: PhoneNetworkState;
}

export type PhoneApprovalState = 'PENDING_PHONE_APPROVAL' | 'CONSUMED' | 'DENIED' | 'EXPIRED' | 'CANCELED';

export interface PhoneApprovalProgress {
  requestId: string;
  actionType: CardVaultV3ActionType;
  cardId: number | null;
  maskedCard: string;
  actionLabel: string;
  comparisonCode: string;
  expiresAt: number;
  state: PhoneApprovalState;
  remainingAttempts: number;
}

export type CardVaultV3ActionType =
  | 'VAULT_COPY_PAN'
  | 'VAULT_REVEAL_PAN'
  | 'VAULT_DELETE_CARD'
  | 'VAULT_STORE_PAN'
  | 'VAULT_CREATE_CARD'
  | 'VAULT_EXPORT_RECOVERY';

export type PhonePublicStatus =
  | 'DORMANT'
  | 'PAIRING'
  | 'CANDIDATE_PENDING'
  | 'CONFIRMED'
  | 'EXPIRED'
  | 'UNAVAILABLE';

export type PhoneErrorCode =
  | 'NETWORK_SETUP_REQUIRED'
  | 'TAILSCALE_OFFLINE'
  | 'HTTPS_NOT_READY'
  | 'BRIDGE_UNAVAILABLE'
  | 'ORIGIN_CHANGED'
  | 'PHONE_NOT_PAIRED'
  | 'PAIRING_EXPIRED'
  | 'PHONE_PRF_UNAVAILABLE'
  | 'PHONE_PRF_UNSTABLE'
  | 'USER_VERIFICATION_CANCELED'
  | 'REQUEST_EXPIRED'
  | 'REQUEST_REPLAYED'
  | 'REQUEST_CONTEXT_CHANGED'
  | 'REQUEST_DENIED'
  | 'INVALID_APPROVAL_PROOF'
  | 'APPROVAL_ATTEMPTS_EXCEEDED'
  | 'CONCURRENT_REQUEST'
  | 'DEVICE_REVOKED'
  | 'RATE_LIMITED'
  | 'VAULT_NOT_CONFIGURED'
  | 'LEGACY_V2_REQUIRES_MIGRATION'
  | 'DEVICE_KEY_UNAVAILABLE'
  | 'RECOVERY_SNAPSHOT_STALE'
  | 'RECOVERY_KEY_EPOCH_MISMATCH'
  | 'CLIPBOARD_UNAVAILABLE'
  | 'RESULT_UNKNOWN'
  | 'VALIDATION_ERROR'
  | 'INTEGRITY_FAILED';

export class PhoneDomainError extends Error {
  constructor(
    public readonly code: PhoneErrorCode,
    message: string
  ) {
    super(`${code}: ${message}`);
    this.name = 'PhoneDomainError';
  }
}

export interface PhonePairingView {
  pairingId: string;
  qrUrl: string;
  status: PhonePublicStatus;
  comparisonCode: string;
  traceId: string;
  expiresAt: number;
}

export interface PhoneSessionBootstrapResponse {
  csrfToken: string;
  expiresAt: number;
}

export type PhonePublicRequest =
  | {
      kind: 'CLAIM_PAIRING';
      pairingId: string;
      token: string;
    }
  | {
      kind: 'GET_STATUS';
      pairingId: string;
    }
  | {
      kind: 'CONFIRM_CANDIDATE';
      candidateId: string;
    };

export type PhonePublicResponse =
  | {
      kind: 'PAIRING_CLAIMED';
      candidateId: string;
      comparisonCode: string;
    }
  | {
      kind: 'STATUS';
      status: PhonePublicStatus;
    }
  | {
      kind: 'ERROR';
      code: PhoneErrorCode;
      message: string;
    };

/**
 * Strict projection to prevent any sensitive fields (U, PRF, rootKey, protector ciphertext, token)
 * from being serialized into public IPC or renderer payloads.
 */
export function serializePhonePairingView<
  T extends {
    pairingId: string;
    qrUrl: string;
    status: PhonePublicStatus;
    comparisonCode: string;
    traceId: string;
    expiresAt: number;
  }
>(internal: T): PhonePairingView {
  return {
    pairingId: String(internal.pairingId),
    qrUrl: String(internal.qrUrl),
    status: internal.status,
    comparisonCode: String(internal.comparisonCode),
    traceId: String(internal.traceId),
    expiresAt: Number(internal.expiresAt),
  };
}
