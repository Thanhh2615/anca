import * as crypto from 'node:crypto';
import * as argon2 from '@node-rs/argon2';
import { z } from 'zod';
import { CardVaultErrorCode, CardVaultPrfInputMode } from '../shared/card-vault';
import { CARD_FUNDING_TYPES, CardFundingType } from '../shared/types';

export const VAULT_CRYPTO_VERSION = 2;
const AES_ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SALT_BYTES = 16;
const PRF_BYTES = 32;
const MAX_CIPHERTEXT_BYTES = 65536;
const MAX_RECOVERY_CIPHERTEXT_BYTES = 16 * 1024 * 1024; // 16 MiB cap for portable recovery containers
const CANARY_EXPECTED_PLAINTEXT = 'ANCA_CARD_VAULT_CANARY_V2_OK';

export interface KdfProfile {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
  outputLen: number;
}

export const DEFAULT_KDF_PROFILE: KdfProfile = {
  memoryCost: 65536, // 64 MiB per RFC 9106 memory-constrained baseline
  timeCost: 3,
  parallelism: 4,
  outputLen: KEY_BYTES,
};

const SUPPORTED_KDF_PROFILES: readonly KdfProfile[] = [
  DEFAULT_KDF_PROFILE,
  { memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: KEY_BYTES }, // Test / low-memory approved profile
] as const;

export class VaultCryptoDomainError extends Error {
  constructor(
    public readonly code: CardVaultErrorCode,
    message: string
  ) {
    super(`${code}: ${message}`);
    this.name = 'VaultCryptoDomainError';
  }
}

export function zeroizeBuffer(buf: Buffer | null | undefined): void {
  if (buf && Buffer.isBuffer(buf)) {
    buf.fill(0);
  }
}

export function generateVaultRootKey(): Buffer {
  return crypto.randomBytes(KEY_BYTES);
}

export function generateDeviceRootKey(): Buffer {
  return crypto.randomBytes(KEY_BYTES);
}

export function generateKdfSalt(): Buffer {
  return crypto.randomBytes(SALT_BYTES);
}

export function generatePrfSalt32(): Buffer {
  return crypto.randomBytes(PRF_BYTES);
}

function isApprovedKdfProfile(profile: KdfProfile): boolean {
  return SUPPORTED_KDF_PROFILES.some(
    (supported) =>
      supported.memoryCost === profile.memoryCost &&
      supported.timeCost === profile.timeCost &&
      supported.parallelism === profile.parallelism &&
      (profile.outputLen ?? KEY_BYTES) === supported.outputLen
  );
}

export async function deriveRecoveryPassphraseKey(
  recoveryPassphrase: string,
  salt: Buffer,
  profile: Partial<KdfProfile> = DEFAULT_KDF_PROFILE
): Promise<Buffer> {
  if (typeof recoveryPassphrase !== 'string' || recoveryPassphrase.length === 0) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery passphrase must be a non-empty string.');
  }
  const passwordBytes = Buffer.from(recoveryPassphrase, 'utf8');
  if (passwordBytes.byteLength > 256) {
    zeroizeBuffer(passwordBytes);
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Recovery passphrase exceeds maximum 256-byte limit.');
  }
  if (!Buffer.isBuffer(salt) || salt.byteLength < SALT_BYTES || salt.byteLength > 64) {
    zeroizeBuffer(passwordBytes);
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid KDF salt length.');
  }
  const normalizedProfile: KdfProfile = {
    memoryCost: Number(profile.memoryCost ?? DEFAULT_KDF_PROFILE.memoryCost),
    timeCost: Number(profile.timeCost ?? DEFAULT_KDF_PROFILE.timeCost),
    parallelism: Number(profile.parallelism ?? DEFAULT_KDF_PROFILE.parallelism),
    outputLen: Number(profile.outputLen ?? KEY_BYTES),
  };
  if (!isApprovedKdfProfile(normalizedProfile)) {
    zeroizeBuffer(passwordBytes);
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Unsupported KDF profile parameters rejected.');
  }

  try {
    const raw = await argon2.hashRaw(passwordBytes, {
      algorithm: argon2.Algorithm.Argon2id,
      memoryCost: normalizedProfile.memoryCost,
      timeCost: normalizedProfile.timeCost,
      parallelism: normalizedProfile.parallelism,
      outputLen: normalizedProfile.outputLen,
      salt,
    });
    return Buffer.from(raw);
  } finally {
    zeroizeBuffer(passwordBytes);
  }
}

export function deriveDeviceWrapKey(deviceRootKey: Buffer, vaultId: string, deviceKeyId: string): Buffer {
  if (!Buffer.isBuffer(deviceRootKey) || deviceRootKey.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'Invalid DeviceRootKey length.');
  }
  const info = Buffer.from(`anca-vault:v2:device-wrap:${vaultId}:${deviceKeyId}`, 'utf8');
  const derived = crypto.hkdfSync('sha256', deviceRootKey, Buffer.alloc(0), info, KEY_BYTES);
  return Buffer.from(derived);
}

export function deriveDeviceAuthKey(deviceRootKey: Buffer, vaultId: string, deviceKeyId: string): Buffer {
  if (!Buffer.isBuffer(deviceRootKey) || deviceRootKey.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'Invalid DeviceRootKey length.');
  }
  const info = Buffer.from(`anca-vault:v2:device-auth:${vaultId}:${deviceKeyId}`, 'utf8');
  const derived = crypto.hkdfSync('sha256', deviceRootKey, Buffer.alloc(0), info, KEY_BYTES);
  return Buffer.from(derived);
}

export function deriveCredentialWrapKey(params: {
  prfOutput32: Buffer;
  vaultId: string;
  credentialId: string;
  protectorId: string;
  prfInputMode: CardVaultPrfInputMode;
}): Buffer {
  const { prfOutput32, vaultId, credentialId, protectorId, prfInputMode } = params;
  if (!Buffer.isBuffer(prfOutput32) || prfOutput32.byteLength !== PRF_BYTES) {
    throw new VaultCryptoDomainError(
      'PASSKEY_PRF_UNAVAILABLE',
      'Passkey authenticator did not return a valid 32-byte PRF / hmac-secret output.'
    );
  }
  const allZero = prfOutput32.every((byte) => byte === 0);
  if (allZero) {
    throw new VaultCryptoDomainError(
      'PASSKEY_PRF_UNAVAILABLE',
      'Passkey PRF output is all-zero; refusing weak key derivation.'
    );
  }
  const info = Buffer.from(
    `anca-vault:v2:cred-wrap:${vaultId}:${credentialId}:${protectorId}:${prfInputMode}`,
    'utf8'
  );
  const derived = crypto.hkdfSync('sha256', prfOutput32, Buffer.alloc(0), info, KEY_BYTES);
  return Buffer.from(derived);
}

export type CardSecretPurpose = 'pan' | 'secret_note';

export function deriveCardFieldKey(
  vaultRootKey: Buffer,
  vaultId: string,
  cardUid: string,
  purpose: CardSecretPurpose,
  keyId: string
): Buffer {
  if (!Buffer.isBuffer(vaultRootKey) || vaultRootKey.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid VaultRootKey length.');
  }
  const info = Buffer.from(`anca-vault:v2:card-field:${vaultId}:${cardUid}:${purpose}:${keyId}`, 'utf8');
  const derived = crypto.hkdfSync('sha256', vaultRootKey, Buffer.alloc(0), info, KEY_BYTES);
  return Buffer.from(derived);
}

export function deriveCanaryKey(vaultRootKey: Buffer, vaultId: string, keyId: string): Buffer {
  if (!Buffer.isBuffer(vaultRootKey) || vaultRootKey.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid VaultRootKey length.');
  }
  const info = Buffer.from(`anca-vault:v2:canary-verify:${vaultId}:${keyId}`, 'utf8');
  const derived = crypto.hkdfSync('sha256', vaultRootKey, Buffer.alloc(0), info, KEY_BYTES);
  return Buffer.from(derived);
}

const strictBase64Regex = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function decodeStrictBase64(input: string, expectedMinBytes = 1, expectedMaxBytes = MAX_CIPHERTEXT_BYTES): Buffer {
  if (typeof input !== 'string' || input.length === 0 || input.length % 4 !== 0 || !strictBase64Regex.test(input)) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Malformed Base64 encoding.');
  }
  const buf = Buffer.from(input, 'base64');
  if (buf.byteLength < expectedMinBytes || buf.byteLength > expectedMaxBytes) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Decoded Base64 length out of bounds.');
  }
  return buf;
}

export function serializeDeterministicAad(parts: readonly (string | number)[]): Buffer {
  // MENTOR: Length-prefixed canonical serialization avoids JSON property order ambiguity across runtimes.
  const segments = parts.map((part) => {
    const str = String(part);
    return `${Buffer.byteLength(str, 'utf8')}:${str}`;
  });
  return Buffer.from(`anca-aad-v2|${segments.join('|')}`, 'utf8');
}

function aeadEncrypt(key: Buffer, plaintext: Buffer, aad: Buffer): { ciphertext: Buffer; nonce: Buffer; tag: Buffer } {
  if (key.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'AEAD key must be 32 bytes.');
  }
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext, nonce, tag };
}

function aeadDecrypt(
  key: Buffer,
  ciphertext: Buffer,
  nonce: Buffer,
  tag: Buffer,
  aad: Buffer,
  errorCodeOnTagFail: CardVaultErrorCode = 'INTEGRITY_FAILED',
  maxBytes = MAX_CIPHERTEXT_BYTES
): Buffer {
  if (key.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'AEAD key must be 32 bytes.');
  }
  if (nonce.byteLength !== NONCE_BYTES || tag.byteLength !== TAG_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid AEAD nonce or authentication tag size.');
  }
  if (ciphertext.byteLength === 0 || ciphertext.byteLength > maxBytes) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Ciphertext size out of bounds.');
  }
  try {
    const decipher = crypto.createDecipheriv(AES_ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    // Security invariant: never expose decipher.update() output until decipher.final() succeeds!
    const chunk1 = decipher.update(ciphertext);
    const chunk2 = decipher.final();
    return Buffer.concat([chunk1, chunk2]);
  } catch {
    throw new VaultCryptoDomainError(errorCodeOnTagFail, 'AEAD authentication tag verification failed.');
  }
}

export interface PasskeyProtectorEnvelope {
  version: number;
  vaultId: string;
  keyId: string;
  protectorId: string;
  credentialId: string;
  deviceKeyId: string;
  prfSaltBase64: string;
  prfInputMode: CardVaultPrfInputMode;
  protectorGeneration: number;
  innerNonceBase64: string;
  innerTagBase64: string;
  outerNonceBase64: string;
  outerTagBase64: string;
  outerCiphertextBase64: string;
}

const passkeyProtectorEnvelopeSchema = z.object({
  version: z.literal(VAULT_CRYPTO_VERSION),
  vaultId: z.string().min(1).max(128),
  keyId: z.string().min(1).max(128),
  protectorId: z.string().min(1).max(128),
  credentialId: z.string().min(1).max(512),
  deviceKeyId: z.string().min(1).max(128),
  prfSaltBase64: z.string().min(1).max(128),
  prfInputMode: z.literal('PRF_OR_HMAC_SECRET_V2'),
  protectorGeneration: z.number().int().positive(),
  innerNonceBase64: z.string().min(1).max(128),
  innerTagBase64: z.string().min(1).max(128),
  outerNonceBase64: z.string().min(1).max(128),
  outerTagBase64: z.string().min(1).max(128),
  outerCiphertextBase64: z.string().min(1).max(4096),
}).strict();

export function wrapVaultRootKeyWithPasskey(params: {
  vaultRootKey: Buffer;
  credentialWrapKey: Buffer;
  deviceWrapKey: Buffer;
  vaultId: string;
  keyId: string;
  protectorId: string;
  credentialId: string;
  deviceKeyId: string;
  prfSalt32: Buffer;
  prfInputMode?: CardVaultPrfInputMode;
  protectorGeneration: number;
}): PasskeyProtectorEnvelope {
  const {
    vaultRootKey,
    credentialWrapKey,
    deviceWrapKey,
    vaultId,
    keyId,
    protectorId,
    credentialId,
    deviceKeyId,
    prfSalt32,
    prfInputMode = 'PRF_OR_HMAC_SECRET_V2',
    protectorGeneration,
  } = params;

  if (!Buffer.isBuffer(vaultRootKey) || vaultRootKey.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'VaultRootKey must be 32 bytes.');
  }
  if (!Buffer.isBuffer(prfSalt32) || prfSalt32.byteLength !== PRF_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'PRF salt must be 32 bytes.');
  }

  const prfSaltBase64 = prfSalt32.toString('base64');
  const innerAad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'passkey-cred-wrap-layer',
    vaultId,
    keyId,
    protectorId,
    credentialId,
    deviceKeyId,
    prfSaltBase64,
    prfInputMode,
    protectorGeneration,
  ]);
  const inner = aeadEncrypt(credentialWrapKey, vaultRootKey, innerAad);

  const outerAad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'passkey-device-wrap-layer',
    vaultId,
    keyId,
    protectorId,
    credentialId,
    deviceKeyId,
    prfSaltBase64,
    prfInputMode,
    protectorGeneration,
    inner.nonce.toString('base64'),
    inner.tag.toString('base64'),
  ]);
  try {
    const outer = aeadEncrypt(deviceWrapKey, inner.ciphertext, outerAad);
    return {
      version: VAULT_CRYPTO_VERSION,
      vaultId,
      keyId,
      protectorId,
      credentialId,
      deviceKeyId,
      prfSaltBase64,
      prfInputMode,
      protectorGeneration,
      innerNonceBase64: inner.nonce.toString('base64'),
      innerTagBase64: inner.tag.toString('base64'),
      outerNonceBase64: outer.nonce.toString('base64'),
      outerTagBase64: outer.tag.toString('base64'),
      outerCiphertextBase64: outer.ciphertext.toString('base64'),
    };
  } finally {
    zeroizeBuffer(inner.ciphertext);
  }
}

export function unwrapVaultRootKeyWithPasskey(params: {
  envelope: unknown;
  credentialWrapKey: Buffer;
  deviceWrapKey: Buffer;
  expectedVaultId: string;
  expectedKeyId: string;
  expectedProtectorId: string;
  expectedCredentialId: string;
  expectedDeviceKeyId: string;
  expectedProtectorGeneration: number;
}): Buffer {
  const parsed = passkeyProtectorEnvelopeSchema.safeParse(params.envelope);
  if (!parsed.success) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Malformed passkey protector envelope.');
  }
  const env = parsed.data;
  if (
    env.vaultId !== params.expectedVaultId ||
    env.keyId !== params.expectedKeyId ||
    env.protectorId !== params.expectedProtectorId ||
    env.credentialId !== params.expectedCredentialId ||
    env.deviceKeyId !== params.expectedDeviceKeyId ||
    env.protectorGeneration !== params.expectedProtectorGeneration
  ) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Passkey protector envelope context mismatch.');
  }

  const outerNonce = decodeStrictBase64(env.outerNonceBase64, NONCE_BYTES, NONCE_BYTES);
  const outerTag = decodeStrictBase64(env.outerTagBase64, TAG_BYTES, TAG_BYTES);
  const outerCiphertext = decodeStrictBase64(env.outerCiphertextBase64, KEY_BYTES, KEY_BYTES);
  const innerNonce = decodeStrictBase64(env.innerNonceBase64, NONCE_BYTES, NONCE_BYTES);
  const innerTag = decodeStrictBase64(env.innerTagBase64, TAG_BYTES, TAG_BYTES);

  const outerAad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'passkey-device-wrap-layer',
    env.vaultId,
    env.keyId,
    env.protectorId,
    env.credentialId,
    env.deviceKeyId,
    env.prfSaltBase64,
    env.prfInputMode,
    env.protectorGeneration,
    env.innerNonceBase64,
    env.innerTagBase64,
  ]);
  const innerCiphertext = aeadDecrypt(
    params.deviceWrapKey,
    outerCiphertext,
    outerNonce,
    outerTag,
    outerAad,
    'INTEGRITY_FAILED'
  );

  const innerAad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'passkey-cred-wrap-layer',
    env.vaultId,
    env.keyId,
    env.protectorId,
    env.credentialId,
    env.deviceKeyId,
    env.prfSaltBase64,
    env.prfInputMode,
    env.protectorGeneration,
  ]);

  try {
    return aeadDecrypt(
      params.credentialWrapKey,
      innerCiphertext,
      innerNonce,
      innerTag,
      innerAad,
      'INVALID_PROOF'
    );
  } finally {
    zeroizeBuffer(innerCiphertext);
  }
}

// ===== Canary Record (Key Verification) =====

export interface EncryptedCanaryRecord {
  version: number;
  vaultId: string;
  keyId: string;
  nonceBase64: string;
  tagBase64: string;
  ciphertextBase64: string;
}

const encryptedCanaryRecordSchema = z.object({
  version: z.literal(VAULT_CRYPTO_VERSION),
  vaultId: z.string().min(1).max(128),
  keyId: z.string().min(1).max(128),
  nonceBase64: z.string().min(1).max(128),
  tagBase64: z.string().min(1).max(128),
  ciphertextBase64: z.string().min(1).max(1024),
}).strict();

export function encryptCanaryRecord(params: {
  vaultRootKey: Buffer;
  vaultId: string;
  keyId: string;
}): EncryptedCanaryRecord {
  const canaryKey = deriveCanaryKey(params.vaultRootKey, params.vaultId, params.keyId);
  const plaintextBuf = Buffer.from(CANARY_EXPECTED_PLAINTEXT, 'utf8');
  const aad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'vault-canary-record',
    params.vaultId,
    params.keyId,
  ]);
  try {
    const { ciphertext, nonce, tag } = aeadEncrypt(canaryKey, plaintextBuf, aad);
    return {
      version: VAULT_CRYPTO_VERSION,
      vaultId: params.vaultId,
      keyId: params.keyId,
      nonceBase64: nonce.toString('base64'),
      tagBase64: tag.toString('base64'),
      ciphertextBase64: ciphertext.toString('base64'),
    };
  } finally {
    zeroizeBuffer(canaryKey);
    zeroizeBuffer(plaintextBuf);
  }
}

export function verifyCanaryRecord(params: {
  vaultRootKey: Buffer;
  record: unknown;
  expectedVaultId: string;
  expectedKeyId: string;
}): void {
  const parsed = encryptedCanaryRecordSchema.safeParse(params.record);
  if (!parsed.success) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Malformed vault canary record.');
  }
  const rec = parsed.data;
  if (rec.vaultId !== params.expectedVaultId || rec.keyId !== params.expectedKeyId) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Canary record metadata mismatch.');
  }
  const canaryKey = deriveCanaryKey(params.vaultRootKey, params.expectedVaultId, params.expectedKeyId);
  const nonce = decodeStrictBase64(rec.nonceBase64, NONCE_BYTES, NONCE_BYTES);
  const tag = decodeStrictBase64(rec.tagBase64, TAG_BYTES, TAG_BYTES);
  const ciphertext = decodeStrictBase64(rec.ciphertextBase64, 1, 1024);
  const aad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'vault-canary-record',
    params.expectedVaultId,
    params.expectedKeyId,
  ]);
  let decryptedBuf: Buffer | null = null;
  try {
    decryptedBuf = aeadDecrypt(canaryKey, ciphertext, nonce, tag, aad, 'INTEGRITY_FAILED');
    if (decryptedBuf.toString('utf8') !== CANARY_EXPECTED_PLAINTEXT) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Canary plaintext mismatch.');
    }
  } finally {
    zeroizeBuffer(canaryKey);
    zeroizeBuffer(decryptedBuf);
  }
}

export interface EncryptedSecretRecord {
  formatVersion: number;
  keyId: string;
  recordVersion: number;
  nonceBase64: string;
  tagBase64: string;
  ciphertextBase64: string;
}

const encryptedSecretRecordSchema = z.object({
  formatVersion: z.literal(VAULT_CRYPTO_VERSION),
  keyId: z.string().min(1).max(128),
  recordVersion: z.number().int().positive(),
  nonceBase64: z.string().min(1).max(128),
  tagBase64: z.string().min(1).max(128),
  ciphertextBase64: z.string().min(1).max(MAX_CIPHERTEXT_BYTES),
}).strict();

export function encryptCardSecretRecord(params: {
  fieldKey: Buffer;
  plaintext: string;
  vaultId: string;
  cardUid: string;
  purpose: CardSecretPurpose;
  keyId: string;
  recordVersion: number;
}): EncryptedSecretRecord {
  if (typeof params.plaintext !== 'string' || params.plaintext.length === 0) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Secret plaintext cannot be empty.');
  }
  const plaintextBuf = Buffer.from(params.plaintext, 'utf8');
  const aad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'card-secret-record',
    params.vaultId,
    params.cardUid,
    params.purpose,
    params.keyId,
    params.recordVersion,
  ]);
  try {
    const { ciphertext, nonce, tag } = aeadEncrypt(params.fieldKey, plaintextBuf, aad);
    return {
      formatVersion: VAULT_CRYPTO_VERSION,
      keyId: params.keyId,
      recordVersion: params.recordVersion,
      nonceBase64: nonce.toString('base64'),
      tagBase64: tag.toString('base64'),
      ciphertextBase64: ciphertext.toString('base64'),
    };
  } finally {
    zeroizeBuffer(plaintextBuf);
  }
}

export function decryptCardSecretRecord(params: {
  fieldKey: Buffer;
  record: unknown;
  expectedVaultId: string;
  expectedCardUid: string;
  expectedPurpose: CardSecretPurpose;
  expectedKeyId: string;
  expectedRecordVersion: number;
}): string {
  const parsed = encryptedSecretRecordSchema.safeParse(params.record);
  if (!parsed.success) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Malformed card secret record.');
  }
  const rec = parsed.data;
  if (rec.keyId !== params.expectedKeyId || rec.recordVersion !== params.expectedRecordVersion) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Card secret record metadata mismatch.');
  }
  const nonce = decodeStrictBase64(rec.nonceBase64, NONCE_BYTES, NONCE_BYTES);
  const tag = decodeStrictBase64(rec.tagBase64, TAG_BYTES, TAG_BYTES);
  const ciphertext = decodeStrictBase64(rec.ciphertextBase64, 1, MAX_CIPHERTEXT_BYTES);
  const aad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'card-secret-record',
    params.expectedVaultId,
    params.expectedCardUid,
    params.expectedPurpose,
    params.expectedKeyId,
    params.expectedRecordVersion,
  ]);
  const decryptedBuf = aeadDecrypt(params.fieldKey, ciphertext, nonce, tag, aad, 'INTEGRITY_FAILED');
  try {
    return decryptedBuf.toString('utf8');
  } finally {
    zeroizeBuffer(decryptedBuf);
  }
}

export interface VaultAuthStatePayload {
  failedAttempts: number;
  lockedUntil: string | null;
}

const vaultAuthStatePayloadSchema = z.object({
  failedAttempts: z.number().int().min(0),
  lockedUntil: z.string().nullable(),
}).strict();

export interface EncryptedAuthStateEnvelope {
  formatVersion: number;
  vaultId: string;
  deviceKeyId: string;
  nonceBase64: string;
  tagBase64: string;
  ciphertextBase64: string;
}

const encryptedAuthStateEnvelopeSchema = z.object({
  formatVersion: z.literal(VAULT_CRYPTO_VERSION),
  vaultId: z.string().min(1).max(128),
  deviceKeyId: z.string().min(1).max(128),
  nonceBase64: z.string().min(1).max(128),
  tagBase64: z.string().min(1).max(128),
  ciphertextBase64: z.string().min(1).max(MAX_CIPHERTEXT_BYTES),
}).strict();

export function encryptAuthStateEnvelope(params: {
  deviceAuthKey: Buffer;
  state: VaultAuthStatePayload;
  vaultId: string;
  deviceKeyId: string;
}): EncryptedAuthStateEnvelope {
  const validatedState = vaultAuthStatePayloadSchema.parse(params.state);
  const plaintextBuf = Buffer.from(JSON.stringify(validatedState), 'utf8');
  const aad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'vault-auth-state',
    params.vaultId,
    params.deviceKeyId,
  ]);
  try {
    const { ciphertext, nonce, tag } = aeadEncrypt(params.deviceAuthKey, plaintextBuf, aad);
    return {
      formatVersion: VAULT_CRYPTO_VERSION,
      vaultId: params.vaultId,
      deviceKeyId: params.deviceKeyId,
      nonceBase64: nonce.toString('base64'),
      tagBase64: tag.toString('base64'),
      ciphertextBase64: ciphertext.toString('base64'),
    };
  } finally {
    zeroizeBuffer(plaintextBuf);
  }
}

export function decryptAuthStateEnvelope(params: {
  deviceAuthKey: Buffer;
  envelope: unknown;
  expectedVaultId: string;
  expectedDeviceKeyId: string;
}): VaultAuthStatePayload {
  const parsedEnv = encryptedAuthStateEnvelopeSchema.safeParse(params.envelope);
  if (!parsedEnv.success) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Malformed auth state envelope.');
  }
  const env = parsedEnv.data;
  if (env.vaultId !== params.expectedVaultId || env.deviceKeyId !== params.expectedDeviceKeyId) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Auth state envelope context mismatch.');
  }
  const nonce = decodeStrictBase64(env.nonceBase64, NONCE_BYTES, NONCE_BYTES);
  const tag = decodeStrictBase64(env.tagBase64, TAG_BYTES, TAG_BYTES);
  const ciphertext = decodeStrictBase64(env.ciphertextBase64, 1, MAX_CIPHERTEXT_BYTES);
  const aad = serializeDeterministicAad([
    VAULT_CRYPTO_VERSION,
    'vault-auth-state',
    params.expectedVaultId,
    params.expectedDeviceKeyId,
  ]);
  const decryptedBuf = aeadDecrypt(params.deviceAuthKey, ciphertext, nonce, tag, aad, 'INTEGRITY_FAILED');
  try {
    const parsedState = vaultAuthStatePayloadSchema.safeParse(JSON.parse(decryptedBuf.toString('utf8')));
    if (!parsedState.success) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Corrupted decrypted auth state payload.');
    }
    return parsedState.data;
  } catch (err) {
    if (err instanceof VaultCryptoDomainError) throw err;
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Failed to parse decrypted auth state JSON.');
  } finally {
    zeroizeBuffer(decryptedBuf);
  }
}

// ===== V2 Portable Recovery Container (Independent of Windows DPAPI & iPhone) =====


export function generatePortableRecoveryKey32(): {
  rawKey32: Buffer;
  displayKey: string;
} {
  const rawKey32 = crypto.randomBytes(KEY_BYTES);
  // Encode 32 bytes (256 bits) as hex grouped by 4 chars for deterministic lossless decoding
  const hex = rawKey32.toString('hex').toUpperCase();
  const groups: string[] = [];
  for (let i = 0; i < hex.length; i += 4) {
    groups.push(hex.slice(i, i + 4));
  }
  return {
    rawKey32,
    displayKey: groups.join('-'),
  };
}

export function parsePortableRecoveryKeyDisplay(displayKey: string): Buffer {
  if (typeof displayKey !== 'string') {
    throw new VaultCryptoDomainError('INVALID_PROOF', 'Invalid recovery key format.');
  }
  const cleanHex = displayKey.replace(/[\s-]+/g, '').toUpperCase();
  if (cleanHex.length !== 64 || !/^[0-9A-F]{64}$/.test(cleanHex)) {
    throw new VaultCryptoDomainError('INVALID_PROOF', 'Khóa khôi phục (Recovery Key) phải gồm đủ 64 ký tự Hex (16 cụm 4 ký tự).');
  }
  return Buffer.from(cleanHex, 'hex');
}

export function deriveRecoveryKeyWrap(rawKey32: Buffer, salt: Buffer, vaultId: string, containerId: string): Buffer {
  if (!Buffer.isBuffer(rawKey32) || rawKey32.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('INVALID_PROOF', 'RecoveryKey must be 32 bytes.');
  }
  const info = Buffer.from(`anca-vault:v2:portable-recovery-key:${vaultId}:${containerId}`, 'utf8');
  const derived = crypto.hkdfSync('sha256', rawKey32, salt, info, KEY_BYTES);
  return Buffer.from(derived);
}

export interface PortableRecoverySecretSnapshotItem {
  cardUid: string;
  alias: string;
  bin6: string;
  last4: string;
  bankName: string | null;
  cardType: string | null;
  fundingType?: CardFundingType | null;
  expiryMonthYear: string | null;
  notes: string | null;
  keyId: string;
  recordVersion: number;
  panRecordJson: string;
  noteRecordJson: string | null;
}

export interface PortableRecoveryInnerPayload {
  vaultId: string;
  keyId: string;
  vaultRootKeyBase64: string;
  canaryRecord: EncryptedCanaryRecord;
  dataGeneration: number;
  secrets: PortableRecoverySecretSnapshotItem[];
}

export interface PortableRecoveryContainerManifest {
  format: 'ANCA_PORTABLE_RECOVERY_CONTAINER_V2';
  version: number;
  containerId: string;
  vaultId: string;
  keyId: string;
  dataGeneration: number;
  cardCount: number;
  payloadDigestSha256Base64: string;
  createdAt: string;
}

export interface PortableRecoveryContainerEnvelope {
  manifest: PortableRecoveryContainerManifest;
  kdfSaltBase64: string;
  hkdfSaltBase64: string;
  kdfProfile: KdfProfile;
  innerNonceBase64: string;
  innerTagBase64: string;
  outerNonceBase64: string;
  outerTagBase64: string;
  outerCiphertextBase64: string;
}

const portableRecoveryContainerSchema = z.object({
  manifest: z.object({
    format: z.literal('ANCA_PORTABLE_RECOVERY_CONTAINER_V2'),
    version: z.literal(VAULT_CRYPTO_VERSION),
    containerId: z.string().min(1).max(128),
    vaultId: z.string().min(1).max(128),
    keyId: z.string().min(1).max(128),
    dataGeneration: z.number().int().min(1),
    cardCount: z.number().int().min(0),
    payloadDigestSha256Base64: z.string().min(1).max(128),
    createdAt: z.string().min(1).max(64),
  }).strict(),
  kdfSaltBase64: z.string().min(1).max(128),
  hkdfSaltBase64: z.string().min(1).max(128),
  kdfProfile: z.object({
    memoryCost: z.number().int().positive(),
    timeCost: z.number().int().positive(),
    parallelism: z.number().int().positive(),
    outputLen: z.number().int().positive(),
  }).strict(),
  innerNonceBase64: z.string().min(1).max(128),
  innerTagBase64: z.string().min(1).max(128),
  outerNonceBase64: z.string().min(1).max(128),
  outerTagBase64: z.string().min(1).max(128),
  outerCiphertextBase64: z.string().min(1).max(MAX_RECOVERY_CIPHERTEXT_BYTES),
}).strict();

export async function createPortableRecoveryContainer(params: {
  containerId: string;
  vaultId: string;
  keyId: string;
  vaultRootKey: Buffer;
  canaryRecord: EncryptedCanaryRecord;
  dataGeneration: number;
  secrets: PortableRecoverySecretSnapshotItem[];
  recoveryPassphrase: string;
  rawRecoveryKey32: Buffer;
  createdAt?: string;
  kdfProfile?: KdfProfile;
}): Promise<PortableRecoveryContainerEnvelope> {
  const {
    containerId,
    vaultId,
    keyId,
    vaultRootKey,
    canaryRecord,
    dataGeneration,
    secrets,
    recoveryPassphrase,
    rawRecoveryKey32,
    createdAt = new Date().toISOString(),
    kdfProfile = DEFAULT_KDF_PROFILE,
  } = params;

  if (!Buffer.isBuffer(vaultRootKey) || vaultRootKey.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'VaultRootKey must be 32 bytes.');
  }
  if (!Buffer.isBuffer(rawRecoveryKey32) || rawRecoveryKey32.byteLength !== KEY_BYTES) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'RecoveryKey must be 32 bytes.');
  }

  // Verify canary with the VaultRootKey before creating container
  verifyCanaryRecord({
    vaultRootKey,
    record: canaryRecord,
    expectedVaultId: vaultId,
    expectedKeyId: keyId,
  });

  const innerPayload: PortableRecoveryInnerPayload = {
    vaultId,
    keyId,
    vaultRootKeyBase64: vaultRootKey.toString('base64'),
    canaryRecord,
    dataGeneration,
    secrets,
  };
  const plaintextBuf = Buffer.from(JSON.stringify(innerPayload), 'utf8');
  const payloadDigestSha256Base64 = crypto.createHash('sha256').update(plaintextBuf).digest('base64');

  const manifest: PortableRecoveryContainerManifest = {
    format: 'ANCA_PORTABLE_RECOVERY_CONTAINER_V2',
    version: VAULT_CRYPTO_VERSION,
    containerId,
    vaultId,
    keyId,
    dataGeneration,
    cardCount: secrets.length,
    payloadDigestSha256Base64,
    createdAt,
  };

  const kdfSalt = generateKdfSalt();
  const hkdfSalt = generateKdfSalt();
  let passwordRecoveryKey: Buffer | null = null;
  let recoveryWrapKey: Buffer | null = null;

  try {
    passwordRecoveryKey = await deriveRecoveryPassphraseKey(recoveryPassphrase, kdfSalt, kdfProfile);
    recoveryWrapKey = deriveRecoveryKeyWrap(rawRecoveryKey32, hkdfSalt, vaultId, containerId);

    const kdfSaltBase64 = kdfSalt.toString('base64');
    const hkdfSaltBase64 = hkdfSalt.toString('base64');

    const innerAad = serializeDeterministicAad([
      VAULT_CRYPTO_VERSION,
      'portable-recovery-inner-passphrase',
      manifest.containerId,
      manifest.vaultId,
      manifest.keyId,
      manifest.dataGeneration,
      manifest.cardCount,
      manifest.payloadDigestSha256Base64,
      manifest.createdAt,
      kdfSaltBase64,
      hkdfSaltBase64,
    ]);
    const inner = aeadEncrypt(passwordRecoveryKey, plaintextBuf, innerAad);

    const outerAad = serializeDeterministicAad([
      VAULT_CRYPTO_VERSION,
      'portable-recovery-outer-key',
      manifest.containerId,
      manifest.vaultId,
      manifest.keyId,
      manifest.dataGeneration,
      manifest.cardCount,
      manifest.payloadDigestSha256Base64,
      manifest.createdAt,
      kdfSaltBase64,
      hkdfSaltBase64,
      inner.nonce.toString('base64'),
      inner.tag.toString('base64'),
    ]);
    const outer = aeadEncrypt(recoveryWrapKey, inner.ciphertext, outerAad);
    zeroizeBuffer(inner.ciphertext);

    return {
      manifest,
      kdfSaltBase64,
      hkdfSaltBase64,
      kdfProfile,
      innerNonceBase64: inner.nonce.toString('base64'),
      innerTagBase64: inner.tag.toString('base64'),
      outerNonceBase64: outer.nonce.toString('base64'),
      outerTagBase64: outer.tag.toString('base64'),
      outerCiphertextBase64: outer.ciphertext.toString('base64'),
    };
  } finally {
    zeroizeBuffer(plaintextBuf);
    zeroizeBuffer(passwordRecoveryKey);
    zeroizeBuffer(recoveryWrapKey);
    zeroizeBuffer(kdfSalt);
    zeroizeBuffer(hkdfSalt);
  }
}

export async function decryptPortableRecoveryContainer(params: {
  container: unknown;
  recoveryPassphrase: string;
  rawRecoveryKey32: Buffer;
  expectedVaultId?: string;
}): Promise<{
  manifest: PortableRecoveryContainerManifest;
  vaultRootKey: Buffer;
  payload: PortableRecoveryInnerPayload;
}> {
  const parsed = portableRecoveryContainerSchema.safeParse(params.container);
  if (!parsed.success) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'File gói khôi phục di động không đúng định dạng hoặc bị hỏng.');
  }
  const env = parsed.data;
  if (params.expectedVaultId && env.manifest.vaultId !== params.expectedVaultId) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Gói khôi phục không thuộc về kho thẻ hiện tại (vaultId mismatch).');
  }
  if (!isApprovedKdfProfile(env.kdfProfile)) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Unsupported KDF profile in recovery container.');
  }

  const kdfSalt = decodeStrictBase64(env.kdfSaltBase64, SALT_BYTES, 64);
  const hkdfSalt = decodeStrictBase64(env.hkdfSaltBase64, SALT_BYTES, 64);
  const outerNonce = decodeStrictBase64(env.outerNonceBase64, NONCE_BYTES, NONCE_BYTES);
  const outerTag = decodeStrictBase64(env.outerTagBase64, TAG_BYTES, TAG_BYTES);
  const outerCiphertext = decodeStrictBase64(env.outerCiphertextBase64, 1, MAX_RECOVERY_CIPHERTEXT_BYTES);
  const innerNonce = decodeStrictBase64(env.innerNonceBase64, NONCE_BYTES, NONCE_BYTES);
  const innerTag = decodeStrictBase64(env.innerTagBase64, TAG_BYTES, TAG_BYTES);

  let recoveryWrapKey: Buffer | null = null;
  let passwordRecoveryKey: Buffer | null = null;
  let innerCiphertext: Buffer | null = null;
  let decryptedBuf: Buffer | null = null;

  try {
    recoveryWrapKey = deriveRecoveryKeyWrap(
      params.rawRecoveryKey32,
      hkdfSalt,
      env.manifest.vaultId,
      env.manifest.containerId
    );
    passwordRecoveryKey = await deriveRecoveryPassphraseKey(params.recoveryPassphrase, kdfSalt, env.kdfProfile);

    const outerAad = serializeDeterministicAad([
      VAULT_CRYPTO_VERSION,
      'portable-recovery-outer-key',
      env.manifest.containerId,
      env.manifest.vaultId,
      env.manifest.keyId,
      env.manifest.dataGeneration,
      env.manifest.cardCount,
      env.manifest.payloadDigestSha256Base64,
      env.manifest.createdAt,
      env.kdfSaltBase64,
      env.hkdfSaltBase64,
      env.innerNonceBase64,
      env.innerTagBase64,
    ]);
    innerCiphertext = aeadDecrypt(
      recoveryWrapKey,
      outerCiphertext,
      outerNonce,
      outerTag,
      outerAad,
      'INVALID_PROOF',
      MAX_RECOVERY_CIPHERTEXT_BYTES
    );

    const innerAad = serializeDeterministicAad([
      VAULT_CRYPTO_VERSION,
      'portable-recovery-inner-passphrase',
      env.manifest.containerId,
      env.manifest.vaultId,
      env.manifest.keyId,
      env.manifest.dataGeneration,
      env.manifest.cardCount,
      env.manifest.payloadDigestSha256Base64,
      env.manifest.createdAt,
      env.kdfSaltBase64,
      env.hkdfSaltBase64,
    ]);
    decryptedBuf = aeadDecrypt(
      passwordRecoveryKey,
      innerCiphertext,
      innerNonce,
      innerTag,
      innerAad,
      'INVALID_PROOF',
      MAX_RECOVERY_CIPHERTEXT_BYTES
    );

    const actualDigest = crypto.createHash('sha256').update(decryptedBuf).digest('base64');
    if (actualDigest !== env.manifest.payloadDigestSha256Base64) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Recovery payload digest mismatch.');
    }

    const rawInner = JSON.parse(decryptedBuf.toString('utf8'));
    const innerSchema = z.object({
      vaultId: z.string().min(1),
      keyId: z.string().min(1),
      vaultRootKeyBase64: z.string().min(1),
      canaryRecord: encryptedCanaryRecordSchema,
      dataGeneration: z.number().int().min(1),
      secrets: z.array(
        z.object({
          cardUid: z.string().min(1),
          alias: z.string(),
          bin6: z.string(),
          last4: z.string(),
          bankName: z.string().nullable().default(null),
          cardType: z.string().nullable().default(null),
          fundingType: z.enum(CARD_FUNDING_TYPES).nullable().optional(),
          expiryMonthYear: z.string().nullable().default(null),
          notes: z.string().nullable().default(null),
          keyId: z.string().min(1),
          recordVersion: z.number().int().min(1),
          panRecordJson: z.string().min(1),
          noteRecordJson: z.string().nullable(),
        })
      ),
    });
    const parsedInner = innerSchema.safeParse(rawInner);
    if (!parsedInner.success) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Recovery inner payload structure is invalid.');
    }
    const payload: PortableRecoveryInnerPayload = parsedInner.data;
    if (
      payload.vaultId !== env.manifest.vaultId ||
      payload.keyId !== env.manifest.keyId ||
      payload.dataGeneration !== env.manifest.dataGeneration ||
      payload.secrets.length !== env.manifest.cardCount
    ) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Recovery inner payload does not match manifest.');
    }

    const vaultRootKey = decodeStrictBase64(payload.vaultRootKeyBase64, KEY_BYTES, KEY_BYTES);
    verifyCanaryRecord({
      vaultRootKey,
      record: payload.canaryRecord,
      expectedVaultId: env.manifest.vaultId,
      expectedKeyId: env.manifest.keyId,
    });

    // Verify every card secret record in the recovery snapshot can be decrypted cleanly
    for (const item of payload.secrets) {
      const panFieldKey = deriveCardFieldKey(vaultRootKey, payload.vaultId, item.cardUid, 'pan', item.keyId);
      try {
        decryptCardSecretRecord({
          fieldKey: panFieldKey,
          record: JSON.parse(item.panRecordJson),
          expectedVaultId: payload.vaultId,
          expectedCardUid: item.cardUid,
          expectedPurpose: 'pan',
          expectedKeyId: item.keyId,
          expectedRecordVersion: item.recordVersion,
        });
      } finally {
        zeroizeBuffer(panFieldKey);
      }
    }

    return {
      manifest: env.manifest,
      vaultRootKey,
      payload,
    };
  } finally {
    zeroizeBuffer(recoveryWrapKey);
    zeroizeBuffer(passwordRecoveryKey);
    zeroizeBuffer(innerCiphertext);
    zeroizeBuffer(decryptedBuf);
    zeroizeBuffer(kdfSalt);
    zeroizeBuffer(hkdfSalt);
  }
}

