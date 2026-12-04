import type { CardFundingType } from './types';

export const CARD_VAULT_CLIPBOARD_TTL_SECONDS = 60;

export type CardVaultStatusCode =
  | 'NOT_CONFIGURED'
  | 'SETUP_PENDING'
  | 'READY'
  | 'RATE_LIMITED'
  | 'DEVICE_KEY_UNAVAILABLE'
  | 'CORRUPTED'
  | 'LEGACY_V2_REQUIRES_MIGRATION';

export type CardVaultMode = 'V2_PASSKEY' | 'V3_PHONE_APPROVAL';

export type CardVaultCeremonyState =
  | 'Idle'
  | 'AwaitingNative'
  | 'Verifying'
  | 'Executing';

export type CardVaultRecoveryStatus =
  | 'NOT_CREATED'
  | 'READY'
  | 'STALE_BACKUP_REQUIRED';

export type CardVaultPrfInputMode = 'PRF_OR_HMAC_SECRET_V2';

export type CardVaultErrorCode =
  | 'NETWORK_SETUP_REQUIRED'
  | 'TAILSCALE_OFFLINE'
  | 'HTTPS_NOT_READY'
  | 'BRIDGE_UNAVAILABLE'
  | 'VAULT_NOT_CONFIGURED'
  | 'VAULT_ALREADY_CONFIGURED'
  | 'INVALID_PROOF'
  | 'RATE_LIMITED'
  | 'DEVICE_KEY_UNAVAILABLE'
  | 'INTEGRITY_FAILED'
  | 'PERSISTENCE_FAILED'
  | 'REQUEST_EXPIRED'
  | 'MISSING_FULL_NUMBER'
  | 'VALIDATION_ERROR'
  | 'CLIPBOARD_UNAVAILABLE'
  | 'CONCURRENT_REQUEST'
  | 'PASSKEY_NOT_SUPPORTED'
  | 'PASSKEY_PRF_UNAVAILABLE'
  | 'PASSKEY_CANCELED'
  | 'PASSKEY_CLONED_SUSPECTED'
  | 'RECOVERY_NOT_VERIFIED';

export interface CardVaultError {
  code: CardVaultErrorCode;
  message: string;
  traceId: string;
  lockedUntil?: string | null;
}

export interface PasskeyCapabilityReport {
  available: boolean;
  apiVersion: number;
  uvpaaAvailable: boolean;
  prfSupported: boolean;
  osRelease: string;
  hybridTransportSupported: boolean;
  detailMessage: string;
}

export interface PasskeyCredentialSummary {
  credentialId: string;
  protectorId: string;
  label: string;
  rpId: string;
  prfInputMode: CardVaultPrfInputMode;
  signCount: number;
  transports: string[];
  status: 'ACTIVE' | 'REVOKED';
  createdAt: string;
  lastUsedAt: string | null;
}

export interface CardVaultStatus {
  state: CardVaultStatusCode;
  vaultId: string | null;
  lockedUntil: string | null;
  failedAttempts: number;
  deviceEncryptionAvailable: boolean;
  message?: string;
  // Passkey and portable recovery metadata
  mode?: CardVaultMode;
  ceremonyState?: CardVaultCeremonyState;
  passkeyCapabilities?: PasskeyCapabilityReport;
  activeCredentialsCount?: number;
  activeProtectorsCount?: number;
  credentials?: PasskeyCredentialSummary[];
  recoveryStatus?: CardVaultRecoveryStatus;
  recoveryFilePath?: string | null;
  recoveryVerifiedAt?: string | null;
  unbackedSecretChangesCount?: number;
  credentialPolicyGeneration?: number;
  protectorGeneration?: number;
  dataGeneration?: number;
}

export interface StoreCardSecretInput {
  cardId: number;
  cardUid: string;
  fullPan: string;
  secretNote?: string | null;
  credentialId?: string;
}

export interface CreateCardWithSecretInput {
  alias: string;
  bin_6: string;
  card_last4: string;
  bank_name?: string;
  card_type?: string;
  funding_type?: CardFundingType;
  expiry_month_year?: string;
  notes?: string;
  fullPan?: string;
  secretNote?: string | null;
  credentialId?: string;
}

export interface StoreCardSecretResult {
  cardId: number;
  cardUid: string;
  hasFullNumber: boolean;
  hasSecretNote: boolean;
  updatedAt: string;
  unbackedSecretChangesCount?: number;
}

export interface RevealCardNumberInput {
  cardId: number;
  cardUid: string;
  credentialId?: string;
}

export interface RevealCardNumberResult {
  cardId: number;
  cardUid: string;
  fullPan: string;
  secretNote: string | null;
  expiresAt: string;
  ttlSeconds: number;
}

export interface CopyCardNumberInput {
  cardId: number;
  cardUid: string;
  credentialId?: string;
}

export interface CopyCardNumberResult {
  copied: true;
  cardId: number;
  cardUid: string;
  clearsAt: string;
  ttlSeconds: number;
  requestId: string;
}

export interface DeleteProtectedCardInput {
  cardId: number;
  cardUid: string;
  credentialId?: string;
}

export interface EnrollPasskeyInput {
  label: string;
  // Required when vault is already in V2_PASSKEY mode and adding a backup passkey
  existingCredentialId?: string;
}

export interface EnrollPasskeyResult {
  vaultId: string;
  credential: PasskeyCredentialSummary;
  status: CardVaultStatus;
}

export interface CreatePortableRecoveryContainerInput {
  recoveryPassphrase: string;
  targetFilePath?: string;
  // Proof to unlock VaultRootKey for creating the container
  credentialId?: string;
}

export interface CreatePortableRecoveryContainerResult {
  containerId: string;
  filePath: string;
  recoveryKeyDisplay: string;
  cardCount: number;
  dataGeneration: number;
  createdAt: string;
}

export interface VerifyPortableRecoveryContainerInput {
  filePath: string;
  recoveryPassphrase: string;
  recoveryKeyDisplay: string;
}

export interface VerifyPortableRecoveryContainerResult {
  verified: true;
  containerId: string;
  vaultId: string;
  keyId: string;
  cardCount: number;
  dataGeneration: number;
  verifiedAt: string;
  status: CardVaultStatus;
}

export interface RevokePasskeyCredentialInput {
  targetCredentialId: string;
  authorizingCredentialId?: string;
}

export interface RevokePasskeyCredentialResult {
  revokedCredentialId: string;
  remainingActiveCredentials: number;
  status: CardVaultStatus;
}

export interface RestoreVaultFromRecoveryContainerInput {
  filePath?: string;
  recoveryPassphrase: string;
  recoveryKeyDisplay: string;
  enrollNewPasskeyLabel?: string;
}

export interface RestoreVaultFromRecoveryContainerResult {
  restored: true;
  vaultId: string;
  restoredSecretsCount: number;
  mode: CardVaultMode;
  status: CardVaultStatus;
}

export type CardVaultResult<T> =
  | { success: true; data: T }
  | { success: false; error: CardVaultError };

export interface LuhnValidationResult {
  valid: boolean;
  normalizedPan: string;
  bin6: string;
  last4: string;
  error?: string;
}

const PAN_ALLOWED_CHARS_REGEX = /^[\d\s-]+$/;
const SECRET_LIKE_NOTE_REGEX = /\b(?:\d[ -]*?){13,19}\b|\d{6}[xX*0-9]{4,10}\d{4}\s*\|/;

export function computeLuhnCheck(digits: string): boolean {
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function validateAndNormalizePan(
  rawPan: string,
  expectedBin6?: string,
  expectedLast4?: string
): LuhnValidationResult {
  if (typeof rawPan !== 'string' || rawPan.length === 0 || rawPan.length > 64) {
    return { valid: false, normalizedPan: '', bin6: '', last4: '', error: 'Số thẻ đầy đủ không hợp lệ.' };
  }
  if (!PAN_ALLOWED_CHARS_REGEX.test(rawPan)) {
    return {
      valid: false,
      normalizedPan: '',
      bin6: '',
      last4: '',
      error: 'Số thẻ chỉ được chứa chữ số, khoảng trắng hoặc dấu gạch ngang (không dán kèm hạn thẻ hoặc CVV).',
    };
  }
  const normalizedPan = rawPan.replace(/[\s-]/g, '');
  if (normalizedPan.length < 13 || normalizedPan.length > 19 || !/^\d+$/.test(normalizedPan)) {
    return {
      valid: false,
      normalizedPan: '',
      bin6: '',
      last4: '',
      error: 'Số thẻ đầy đủ phải có từ 13 đến 19 chữ số.',
    };
  }
  if (!computeLuhnCheck(normalizedPan)) {
    return {
      valid: false,
      normalizedPan: '',
      bin6: '',
      last4: '',
      error: 'Số thẻ không vượt qua kiểm tra tổng kiểm (Luhn). Vui lòng kiểm tra lại.',
    };
  }
  const bin6 = normalizedPan.slice(0, 6);
  const last4 = normalizedPan.slice(-4);
  if (expectedBin6 && bin6 !== expectedBin6) {
    return {
      valid: false,
      normalizedPan: '',
      bin6,
      last4,
      error: `6 số đầu của PAN (${bin6}) không khớp với BIN của thẻ (${expectedBin6}).`,
    };
  }
  if (expectedLast4 && last4 !== expectedLast4) {
    return {
      valid: false,
      normalizedPan: '',
      bin6,
      last4,
      error: `4 số cuối của PAN (${last4}) không khớp với 4 số cuối của thẻ (${expectedLast4}).`,
    };
  }
  return { valid: true, normalizedPan, bin6, last4 };
}

export function containsPanOrCvvPattern(text: string | null | undefined): boolean {
  if (!text) return false;
  return SECRET_LIKE_NOTE_REGEX.test(text);
}

export function validateRecoveryPassphrasePolicy(password: string): { valid: boolean; error?: string } {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Cụm mật khẩu khôi phục không hợp lệ.' };
  }
  const byteLength = new TextEncoder().encode(password).byteLength;
  if (password.length < 15) {
    return { valid: false, error: 'Cụm mật khẩu khôi phục phải có ít nhất 15 ký tự.' };
  }
  if (byteLength > 256) {
    return { valid: false, error: 'Cụm mật khẩu khôi phục vượt quá giới hạn 256 byte.' };
  }
  return { valid: true };
}
