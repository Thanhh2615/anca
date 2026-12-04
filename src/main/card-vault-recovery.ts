import * as crypto from 'node:crypto';
import * as argon2 from '@node-rs/argon2';
import { z } from 'zod';
import { DEFAULT_KDF_PROFILE, VaultCryptoDomainError, zeroizeBuffer, type KdfProfile } from './card-vault-crypto';
import { canonicalPhoneTranscript } from '../shared/card-vault-phone-transcript';

export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_ENTROPY_BYTES = 16;
export const RECOVERY_CODE_BASE32_LENGTH = 26;
export const RECOVERY_CODE_PREFIX = 'ANCA';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_KDF_PROFILE: KdfProfile = { ...DEFAULT_KDF_PROFILE };
// Approved low-memory profile used only by tests; never persisted by production setup.
const RECOVERY_TEST_KDF_PROFILE: KdfProfile = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};
const RECOVERY_DOMAIN = 'anca-recovery-v3';

const RecoveryEnvelopeSchema = z
  .object({
    version: z.number().int().refine((value) => value === 1, { message: 'Unsupported envelope version' }),
    ivBase64url: z.string().min(1),
    tagBase64url: z.string().min(1),
    ciphertextBase64url: z.string().min(1),
  })
  .strict();

const RecoveryKdfParamsSchema = z
  .object({
    algorithm: z.literal('argon2id'),
    memoryCost: z.number().int().positive(),
    timeCost: z.number().int().positive(),
    parallelism: z.number().int().positive(),
    outputLen: z.literal(32),
  })
  .strict();

type RecoveryKdfParams = z.infer<typeof RecoveryKdfParamsSchema>;

export interface GeneratedRecoveryCode {
  display: string;
  key: Buffer;
}

export interface WrappedRecoveryRootKey {
  lookupHash: string;
  saltBase64url: string;
  kdfParamsJson: string;
  envelopeJson: string;
}

function assertProfileApproved(profile: RecoveryKdfParams | KdfProfile): void {
  const matches =
    profile.memoryCost === RECOVERY_KDF_PROFILE.memoryCost &&
    profile.timeCost === RECOVERY_KDF_PROFILE.timeCost &&
    profile.parallelism === RECOVERY_KDF_PROFILE.parallelism &&
    profile.outputLen === RECOVERY_KDF_PROFILE.outputLen;
  const matchesTestProfile =
    profile.memoryCost === RECOVERY_TEST_KDF_PROFILE.memoryCost &&
    profile.timeCost === RECOVERY_TEST_KDF_PROFILE.timeCost &&
    profile.parallelism === RECOVERY_TEST_KDF_PROFILE.parallelism &&
    profile.outputLen === RECOVERY_TEST_KDF_PROFILE.outputLen;

  if (!matches && !matchesTestProfile) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Unsupported recovery KDF profile');
  }
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', `${field} must be a non-empty string`);
  }
  return value;
}

function encodeBase32(bytes: Buffer): string {
  let output = '';
  let bits = 0;
  let value = 0;

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
      value &= (1 << bits) - 1;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(encoded: string): Buffer {
  if (typeof encoded !== 'string' || encoded.length !== RECOVERY_CODE_BASE32_LENGTH) {
    throw new VaultCryptoDomainError(
      'VALIDATION_ERROR',
      `Recovery code must contain ${RECOVERY_CODE_BASE32_LENGTH} base32 characters`
    );
  }

  const output: number[] = [];
  let bits = 0;
  let value = 0;

  for (const char of encoded) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) {
      throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery code contains invalid base32 characters');
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
      value &= (1 << bits) - 1;
    }
  }

  if (bits > 0 && value !== 0) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery code has non-canonical trailing bits');
  }

  const decoded = Buffer.from(output);
  if (decoded.byteLength !== RECOVERY_CODE_ENTROPY_BYTES) {
    zeroizeBuffer(decoded);
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery code must decode to 16 bytes');
  }
  return decoded;
}

/**
 * Formats a 16-byte recovery key as ANCA-XXXXX-XXXXX-XXXXX-XXXXX-XXXXXX.
 */
export function formatRecoveryCode(key: Buffer): string {
  if (!Buffer.isBuffer(key) || key.byteLength !== RECOVERY_CODE_ENTROPY_BYTES) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery key must be 16 bytes');
  }
  const encoded = encodeBase32(key);
  return `${RECOVERY_CODE_PREFIX}-${encoded.slice(0, 5)}-${encoded.slice(5, 10)}-${encoded.slice(10, 15)}-${encoded.slice(15, 20)}-${encoded.slice(20, 26)}`;
}

/**
 * Parses a displayed recovery code back into its 16-byte key.
 */
export function parseRecoveryCode(display: string): Buffer {
  if (typeof display !== 'string') {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery code must be a string');
  }

  const normalized = display.trim().toUpperCase().replace(/[\s-]/g, '');
  if (!normalized.startsWith(RECOVERY_CODE_PREFIX)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', `Recovery code must start with ${RECOVERY_CODE_PREFIX}`);
  }
  return decodeBase32(normalized.slice(RECOVERY_CODE_PREFIX.length));
}

/**
 * Generates the canonical set of distinct 128-bit recovery keys.
 */
export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): GeneratedRecoveryCode[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery code count must be between 1 and 100');
  }

  const seen = new Set<string>();
  const codes: GeneratedRecoveryCode[] = [];
  while (codes.length < count) {
    const key = crypto.randomBytes(RECOVERY_CODE_ENTROPY_BYTES);
    // Keep only a one-way fingerprint in memory, never the raw key bytes.
    const fingerprint = crypto.createHash('sha256').update(key).digest('hex');
    if (seen.has(fingerprint)) {
      zeroizeBuffer(key);
      continue;
    }
    seen.add(fingerprint);
    codes.push({ display: formatRecoveryCode(key), key });
  }
  return codes;
}

async function deriveRecoveryKey(
  codeKey: Buffer,
  salt: Buffer,
  profile: KdfProfile
): Promise<Buffer> {
  if (!Buffer.isBuffer(codeKey) || codeKey.byteLength !== RECOVERY_CODE_ENTROPY_BYTES) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery key must be 16 bytes');
  }
  if (!Buffer.isBuffer(salt) || salt.byteLength !== 16) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery salt must be 16 bytes');
  }
  assertProfileApproved(profile);

  const raw = await argon2.hashRaw(codeKey, {
    algorithm: argon2.Algorithm.Argon2id,
    memoryCost: profile.memoryCost,
    timeCost: profile.timeCost,
    parallelism: profile.parallelism,
    outputLen: profile.outputLen,
    salt,
  });
  return Buffer.from(raw);
}

function recoveryAad(vaultId: string, recoveryId: string, salt: Buffer): Buffer {
  return Buffer.from(
    canonicalPhoneTranscript({
      domainTag: RECOVERY_DOMAIN,
      protocolVersion: 3,
      vaultId,
      recoveryId,
      saltBase64url: salt.toString('base64url'),
    }),
    'utf8'
  );
}

/**
 * Wraps the vault root key with one recovery code (Argon2id-derived AES-256-GCM key).
 */
export async function wrapRecoveryRootKey(params: {
  vaultRootKey: Buffer;
  codeKey: Buffer;
  vaultId: string;
  recoveryId: string;
  kdfProfile?: KdfProfile;
}): Promise<WrappedRecoveryRootKey> {
  const { codeKey, vaultId, recoveryId } = params;
  const vaultRootKey = params.vaultRootKey;

  if (!Buffer.isBuffer(vaultRootKey) || vaultRootKey.byteLength !== 32 || vaultRootKey.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid or all-zero vault root key');
  }
  requireNonEmptyString(vaultId, 'vaultId');
  requireNonEmptyString(recoveryId, 'recoveryId');

  const profile: KdfProfile = { ...(params.kdfProfile ?? RECOVERY_KDF_PROFILE) };
  assertProfileApproved(profile);

  const salt = crypto.randomBytes(16);
  const derivedKey = await deriveRecoveryKey(codeKey, salt, profile);
  const lookupHash = crypto.createHash('sha256').update(derivedKey).digest('hex');
  const aad = recoveryAad(vaultId, recoveryId, salt);
  const iv = crypto.randomBytes(12);

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv, { authTagLength: 16 });
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(vaultRootKey), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
      lookupHash,
      saltBase64url: salt.toString('base64url'),
      kdfParamsJson: JSON.stringify({ algorithm: 'argon2id', ...profile }),
      envelopeJson: JSON.stringify({
        version: 1,
        ivBase64url: iv.toString('base64url'),
        tagBase64url: tag.toString('base64url'),
        ciphertextBase64url: ciphertext.toString('base64url'),
      }),
    };
  } finally {
    zeroizeBuffer(derivedKey);
  }
}

/**
 * Unwraps the vault root key with a recovery code. The lookup hash is checked in constant time
 * before any decryption, so only the matching row is ever unwrapped.
 */
export async function unwrapRecoveryRootKey(params: {
  codeKey: Buffer;
  vaultId: string;
  recoveryId: string;
  saltBase64url: string;
  kdfParamsJson: string;
  envelopeJson: string;
  expectedLookupHash?: string;
}): Promise<Buffer> {
  const vaultId = requireNonEmptyString(params.vaultId, 'vaultId');
  const recoveryId = requireNonEmptyString(params.recoveryId, 'recoveryId');
  const saltBase64url = requireNonEmptyString(params.saltBase64url, 'saltBase64url');

  let kdfParams: RecoveryKdfParams;
  try {
    kdfParams = RecoveryKdfParamsSchema.parse(JSON.parse(params.kdfParamsJson));
  } catch {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid recovery KDF parameters');
  }
  assertProfileApproved(kdfParams);

  let envelope: z.infer<typeof RecoveryEnvelopeSchema>;
  try {
    envelope = RecoveryEnvelopeSchema.parse(JSON.parse(params.envelopeJson));
  } catch {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid recovery envelope');
  }

  const salt = Buffer.from(saltBase64url, 'base64url');
  if (salt.toString('base64url') !== saltBase64url || salt.byteLength !== 16) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid recovery salt encoding');
  }
  const iv = Buffer.from(envelope.ivBase64url, 'base64url');
  const tag = Buffer.from(envelope.tagBase64url, 'base64url');
  const ciphertext = Buffer.from(envelope.ciphertextBase64url, 'base64url');
  if (
    iv.byteLength !== 12 ||
    tag.byteLength !== 16 ||
    ciphertext.byteLength !== 32 ||
    iv.toString('base64url') !== envelope.ivBase64url ||
    tag.toString('base64url') !== envelope.tagBase64url ||
    ciphertext.toString('base64url') !== envelope.ciphertextBase64url
  ) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Corrupt recovery envelope encoding');
  }

  const derivedKey = await deriveRecoveryKey(params.codeKey, salt, kdfParams);
  try {
    if (params.expectedLookupHash !== undefined) {
      const computed = crypto.createHash('sha256').update(derivedKey).digest('hex');
      if (!recoveryLookupHashMatches(computed, params.expectedLookupHash)) {
        throw new VaultCryptoDomainError('INVALID_PROOF', 'Recovery code does not match this envelope');
      }
    }

    const aad = recoveryAad(vaultId, recoveryId, salt);
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv, { authTagLength: 16 });
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const vaultRootKey = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      if (vaultRootKey.byteLength !== 32) {
        zeroizeBuffer(vaultRootKey);
        throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Recovered root key byte length out of bounds');
      }
      return vaultRootKey;
    } catch (err: unknown) {
      if (err instanceof VaultCryptoDomainError) throw err;
      throw new VaultCryptoDomainError('INVALID_PROOF', 'Recovery code rejected: envelope authentication failed');
    }
  } finally {
    zeroizeBuffer(derivedKey);
  }
}

/**
 * Constant-time comparison of two hex SHA-256 lookup hashes.
 */
export function recoveryLookupHashMatches(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a.toLowerCase(), 'hex'), Buffer.from(b.toLowerCase(), 'hex'));
}
