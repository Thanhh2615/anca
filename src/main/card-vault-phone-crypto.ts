import crypto from 'node:crypto';
import { z } from 'zod';
import { VaultCryptoDomainError, zeroizeBuffer } from './card-vault-crypto';
import { canonicalPhoneTranscript } from '../shared/card-vault-phone-transcript';

export interface PhoneEnvelopeContext {
  protocolVersion: number;
  profile: string;
  vaultId: string;
  credentialId: string;
  protectorId: string;
  rpId: string;
}

export interface PhoneSecretEnvelope {
  version: number;
  ivBase64url: string;
  tagBase64url: string;
  ciphertextBase64url: string;
}

export interface PhoneRootProtectorRecord {
  version: number;
  protocolVersion: number;
  profile: string;
  vaultId: string;
  keyId: string;
  protectorId: string;
  credentialId: string;
  deviceKeyId: string;
  protectorGeneration: number;
  remoteContextSaltBase64url: string;
  outerIvBase64url: string;
  outerTagBase64url: string;
  outerCiphertextBase64url: string;
}

export interface PhoneRootProtectorContext {
  protocolVersion: number;
  profile: string;
  vaultId: string;
  keyId: string;
  protectorId: string;
  credentialId: string;
  deviceKeyId: string;
  protectorGeneration: number;
}

const PhoneEnvelopeSchema = z
  .object({
    version: z
      .number({ message: 'Expected integer version' })
      .int('Expected integer version')
      .refine((v) => v === 1, { message: 'Unsupported version' }),
    ivBase64url: z.string({ message: 'Required' }).min(1, 'Required'),
    tagBase64url: z.string({ message: 'Required' }).min(1, 'Required'),
    ciphertextBase64url: z.string({ message: 'Required' }).min(1, 'Required'),
  })
  .strict();

/**
 * Validates untrusted phone secret envelope shape with strict schema and limits.
 */
export function validatePhoneEnvelope(envelope: unknown): PhoneSecretEnvelope {
  const result = PhoneEnvelopeSchema.safeParse(envelope);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new VaultCryptoDomainError('VALIDATION_ERROR', `${issue.message} at ${issue.path.join('.')}`);
  }
  return result.data;
}

/**
 * Decodes strict base64url string with zero tolerance for padding, whitespace, or invalid alphabet.
 */
export function decodeStrictBase64url(value: string, expectedBytes?: number): Buffer {
  if (typeof value !== 'string') {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid base64url: value must be a string');
  }

  // Reject whitespace, padding, or non-base64url characters
  if (/\s/.test(value) || value.includes('=') || /[^A-Za-z0-9_-]/.test(value)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid base64url format');
  }

  const buf = Buffer.from(value, 'base64url');

  // Verify canonical encoding (avoids overlong or ambiguous representations)
  if (buf.toString('base64url') !== value) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid base64url: non-canonical encoding');
  }

  if (expectedBytes !== undefined && buf.byteLength !== expectedBytes) {
    throw new VaultCryptoDomainError(
      'VALIDATION_ERROR',
      `Invalid byte length: expected ${expectedBytes}, got ${buf.byteLength}`
    );
  }

  return buf;
}

/**
 * Wraps unlockSecretU using HKDF-SHA256 derived key from PRF and context-bound AAD.
 */
export function wrapPhoneSecretEnvelope(params: {
  unlockSecretU: Buffer;
  prf32: Buffer;
  contextSalt: Buffer;
  context: PhoneEnvelopeContext;
}): PhoneSecretEnvelope {
  const { unlockSecretU, prf32, contextSalt, context } = params;

  if (unlockSecretU.byteLength !== 32 || unlockSecretU.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero or invalid U secret');
  }
  if (prf32.byteLength !== 32 || prf32.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero or invalid PRF secret');
  }
  if (contextSalt.byteLength !== 32) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid context salt length');
  }

  const aad = Buffer.from(
    canonicalPhoneTranscript({ domainTag: 'anca-phone-envelope-v1', ...context }),
    'utf8'
  );

  const phoneEnvelopeKey = Buffer.from(crypto.hkdfSync('sha256', prf32, contextSalt, aad, 32));
  const iv = crypto.randomBytes(12);

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', phoneEnvelopeKey, iv, { authTagLength: 16 });
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(unlockSecretU), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
      version: 1,
      ivBase64url: iv.toString('base64url'),
      tagBase64url: tag.toString('base64url'),
      ciphertextBase64url: ciphertext.toString('base64url'),
    };
  } finally {
    zeroizeBuffer(phoneEnvelopeKey);
  }
}

/**
 * Unwraps PhoneSecretEnvelope on iPhone or simulator to recover U.
 */
export function unwrapPhoneSecretEnvelope(params: {
  envelope: unknown;
  prf32: Buffer;
  contextSalt: Buffer;
  context: PhoneEnvelopeContext;
}): Buffer {
  const { envelope, prf32, contextSalt, context } = params;
  const validEnvelope = validatePhoneEnvelope(envelope);

  if (prf32.byteLength !== 32 || prf32.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero or invalid PRF secret');
  }
  if (contextSalt.byteLength !== 32) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid context salt length');
  }

  const iv = decodeStrictBase64url(validEnvelope.ivBase64url, 12);
  const tag = decodeStrictBase64url(validEnvelope.tagBase64url, 16);
  const ciphertext = decodeStrictBase64url(validEnvelope.ciphertextBase64url);

  const aad = Buffer.from(
    canonicalPhoneTranscript({ domainTag: 'anca-phone-envelope-v1', ...context }),
    'utf8'
  );

  const phoneEnvelopeKey = Buffer.from(crypto.hkdfSync('sha256', prf32, contextSalt, aad, 32));

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', phoneEnvelopeKey, iv, { authTagLength: 16 });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const recoveredU = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

    if (recoveredU.byteLength !== 32) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Recovered secret length out of bounds');
    }
    return recoveredU;
  } catch (err: unknown) {
    if (err instanceof VaultCryptoDomainError) throw err;
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Phone envelope decryption failed: auth tag mismatch');
  } finally {
    zeroizeBuffer(phoneEnvelopeKey);
  }
}

/**
 * Wraps PC root key with two nested layers:
 * Inner: AES-256-GCM(HKDF(U, remoteContextSalt), VaultRootKey)
 * Outer: AES-256-GCM(HKDF(DeviceRootKey, remoteContextSalt), InnerPayload)
 */
export function wrapPhoneRootProtector(params: {
  vaultRootKey: Buffer;
  unlockSecretU: Buffer;
  deviceRootKey: Buffer;
  remoteContextSalt: Buffer;
  protocolVersion: number;
  profile: string;
  vaultId: string;
  keyId: string;
  protectorId: string;
  credentialId: string;
  deviceKeyId: string;
  protectorGeneration: number;
}): PhoneRootProtectorRecord {
  const {
    vaultRootKey,
    unlockSecretU,
    deviceRootKey,
    remoteContextSalt,
    protocolVersion,
    profile,
    vaultId,
    keyId,
    protectorId,
    credentialId,
    deviceKeyId,
    protectorGeneration,
  } = params;

  if (vaultRootKey.byteLength !== 32 || vaultRootKey.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero or invalid vault root key');
  }
  if (unlockSecretU.byteLength !== 32 || unlockSecretU.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero or invalid U secret');
  }
  if (deviceRootKey.byteLength !== 32 || deviceRootKey.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero or invalid device root key');
  }
  if (remoteContextSalt.byteLength !== 32) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid remote context salt length');
  }

  const context: PhoneRootProtectorContext = {
    protocolVersion,
    profile,
    vaultId,
    keyId,
    protectorId,
    credentialId,
    deviceKeyId,
    protectorGeneration,
  };

  const innerAad = Buffer.from(
    canonicalPhoneTranscript({ domainTag: 'anca-remote-inner-v1', ...context }),
    'utf8'
  );
  const outerAad = Buffer.from(
    canonicalPhoneTranscript({ domainTag: 'anca-remote-outer-v1', ...context }),
    'utf8'
  );

  const remoteWrapKey = Buffer.from(crypto.hkdfSync('sha256', unlockSecretU, remoteContextSalt, innerAad, 32));
  const deviceWrapKey = Buffer.from(crypto.hkdfSync('sha256', deviceRootKey, remoteContextSalt, outerAad, 32));

  let innerPayload: Buffer | null = null;
  try {
    const innerIv = crypto.randomBytes(12);
    const innerCipher = crypto.createCipheriv('aes-256-gcm', remoteWrapKey, innerIv, { authTagLength: 16 });
    innerCipher.setAAD(innerAad);
    const innerCiphertext = Buffer.concat([innerCipher.update(vaultRootKey), innerCipher.final()]);
    const innerTag = innerCipher.getAuthTag();

    innerPayload = Buffer.concat([innerIv, innerTag, innerCiphertext]);

    const outerIv = crypto.randomBytes(12);
    const outerCipher = crypto.createCipheriv('aes-256-gcm', deviceWrapKey, outerIv, { authTagLength: 16 });
    outerCipher.setAAD(outerAad);
    const outerCiphertext = Buffer.concat([outerCipher.update(innerPayload), outerCipher.final()]);
    const outerTag = outerCipher.getAuthTag();

    return {
      version: 1,
      protocolVersion,
      profile,
      vaultId,
      keyId,
      protectorId,
      credentialId,
      deviceKeyId,
      protectorGeneration,
      remoteContextSaltBase64url: remoteContextSalt.toString('base64url'),
      outerIvBase64url: outerIv.toString('base64url'),
      outerTagBase64url: outerTag.toString('base64url'),
      outerCiphertextBase64url: outerCiphertext.toString('base64url'),
    };
  } finally {
    zeroizeBuffer(remoteWrapKey);
    zeroizeBuffer(deviceWrapKey);
    zeroizeBuffer(innerPayload);
  }
}

/**
 * Unwraps root key from nested protector record using U and DPAPI device key.
 */
export function unwrapPhoneRootProtector(options: {
  protector: PhoneRootProtectorRecord;
  unlockSecretU: Buffer;
  deviceRootKey: Buffer;
  expectedContext: PhoneRootProtectorContext;
}): Buffer {
  const { protector, unlockSecretU, deviceRootKey, expectedContext } = options;

  const contextKeys: (keyof PhoneRootProtectorContext)[] = [
    'protocolVersion',
    'profile',
    'vaultId',
    'keyId',
    'protectorId',
    'credentialId',
    'deviceKeyId',
    'protectorGeneration',
  ];

  for (const key of contextKeys) {
    if (expectedContext[key] !== (protector as unknown as Record<string, unknown>)[key]) {
      throw new VaultCryptoDomainError(
        'INTEGRITY_FAILED',
        `Context mismatch on ${key}: expected ${expectedContext[key]}, got ${
          (protector as unknown as Record<string, unknown>)[key]
        }`
      );
    }
  }

  if (!Buffer.isBuffer(unlockSecretU) || unlockSecretU.byteLength !== 32) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid U secret length: expected 32 bytes');
  }
  if (unlockSecretU.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero U must be rejected');
  }

  if (!Buffer.isBuffer(deviceRootKey) || deviceRootKey.byteLength !== 32) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid device key length: expected 32 bytes');
  }
  if (deviceRootKey.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'All-zero device key must be rejected');
  }

  const remoteContextSalt = decodeStrictBase64url(protector.remoteContextSaltBase64url, 32);
  const outerIv = decodeStrictBase64url(protector.outerIvBase64url, 12);
  const outerTag = decodeStrictBase64url(protector.outerTagBase64url, 16);
  const outerCiphertext = decodeStrictBase64url(protector.outerCiphertextBase64url);

  const outerAad = Buffer.from(
    canonicalPhoneTranscript({ domainTag: 'anca-remote-outer-v1', ...expectedContext }),
    'utf8'
  );
  const innerAad = Buffer.from(
    canonicalPhoneTranscript({ domainTag: 'anca-remote-inner-v1', ...expectedContext }),
    'utf8'
  );

  const deviceWrapKey = Buffer.from(crypto.hkdfSync('sha256', deviceRootKey, remoteContextSalt, outerAad, 32));
  const remoteWrapKey = Buffer.from(crypto.hkdfSync('sha256', unlockSecretU, remoteContextSalt, innerAad, 32));

  let innerPayload: Buffer | null = null;
  try {
    try {
      const outerDecipher = crypto.createDecipheriv('aes-256-gcm', deviceWrapKey, outerIv, { authTagLength: 16 });
      outerDecipher.setAAD(outerAad);
      outerDecipher.setAuthTag(outerTag);
      innerPayload = Buffer.concat([outerDecipher.update(outerCiphertext), outerDecipher.final()]);
    } catch (err: unknown) {
      throw new VaultCryptoDomainError(
        'INTEGRITY_FAILED',
        'Outer root protector decryption failed: tag mismatch or corrupt ciphertext'
      );
    }

    if (innerPayload.byteLength !== 12 + 16 + 32) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Corrupt inner envelope size');
    }

    const innerIv = innerPayload.subarray(0, 12);
    const innerTag = innerPayload.subarray(12, 28);
    const innerCiphertext = innerPayload.subarray(28);

    try {
      const innerDecipher = crypto.createDecipheriv('aes-256-gcm', remoteWrapKey, innerIv, { authTagLength: 16 });
      innerDecipher.setAAD(innerAad);
      innerDecipher.setAuthTag(innerTag);
      const vaultRootKey = Buffer.concat([innerDecipher.update(innerCiphertext), innerDecipher.final()]);

      if (vaultRootKey.byteLength !== 32) {
        throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Recovered root key byte length out of bounds');
      }
      return vaultRootKey;
    } catch (err: unknown) {
      throw new VaultCryptoDomainError(
        'INTEGRITY_FAILED',
        'Inner root protector decryption failed: tag mismatch or corrupt ciphertext'
      );
    }
  } finally {
    zeroizeBuffer(deviceWrapKey);
    zeroizeBuffer(remoteWrapKey);
    zeroizeBuffer(innerPayload);
  }
}

/* ------------------------------------------------------------------------- *
 * V3: phone-held root protector (PIN + phoneSecret U, no PRF, no passkey)
 * Additive to the V2 API above; V2 records keep their own domains/contexts.
 * ------------------------------------------------------------------------- */

export const PHONE_V3_PROTOCOL_VERSION = 3 as const;
export const PHONE_V3_ACTION_DOMAIN = 'anca-card-action-v3' as const;
const PHONE_V3_INNER_DOMAIN = 'anca-phone-root-inner-v3';
const PHONE_V3_OUTER_DOMAIN = 'anca-phone-root-outer-v3';

export interface PhoneRootProtectorV3Context {
  protocolVersion: number;
  profile: string;
  vaultId: string;
  keyId: string;
  protectorId: string;
  deviceId: string;
  deviceKeyId: string;
  protectorGeneration: number;
}

export interface PhoneRootProtectorV3Record extends PhoneRootProtectorV3Context {
  version: number;
  contextSaltBase64url: string;
  outerIvBase64url: string;
  outerTagBase64url: string;
  outerCiphertextBase64url: string;
}

export interface CardActionTranscriptInput {
  vaultId: string;
  requestId: string;
  deviceId: string;
  actionType: string;
  cardId: number | null;
  cardUid: string | null;
  payloadDigestBase64: string;
  challengeBase64: string;
  expiresAt: number;
}

const V3_CONTEXT_FIELDS: readonly (keyof PhoneRootProtectorV3Context)[] = [
  'protocolVersion',
  'profile',
  'vaultId',
  'keyId',
  'protectorId',
  'deviceId',
  'deviceKeyId',
  'protectorGeneration',
];

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', `${field} must be a non-empty string`);
  }
  return value;
}

function requireKey32(value: Buffer, field: string): Buffer {
  if (!Buffer.isBuffer(value) || value.byteLength !== 32 || value.every((b) => b === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', `Invalid or all-zero ${field}: expected 32 bytes`);
  }
  return value;
}

function validateV3Context(context: PhoneRootProtectorV3Context): void {
  if (context.protocolVersion !== PHONE_V3_PROTOCOL_VERSION) {
    throw new VaultCryptoDomainError(
      'VALIDATION_ERROR',
      `Unsupported V3 protocol version: expected ${PHONE_V3_PROTOCOL_VERSION}`
    );
  }
  requireNonEmptyString(context.profile, 'profile');
  requireNonEmptyString(context.vaultId, 'vaultId');
  requireNonEmptyString(context.keyId, 'keyId');
  requireNonEmptyString(context.protectorId, 'protectorId');
  requireNonEmptyString(context.deviceId, 'deviceId');
  requireNonEmptyString(context.deviceKeyId, 'deviceKeyId');
  if (!Number.isSafeInteger(context.protectorGeneration) || context.protectorGeneration < 1) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'protectorGeneration must be a positive integer');
  }
}

function v3Aad(domainTag: string, context: PhoneRootProtectorV3Context): Buffer {
  return Buffer.from(canonicalPhoneTranscript({ domainTag, ...context }), 'utf8');
}

/**
 * Wraps the vault root key for a V3 phone device:
 * inner = AES-256-GCM(HKDF-SHA256(phoneSecret, salt, AAD_inner), VaultRootKey)
 * outer = AES-256-GCM(HKDF-SHA256(DeviceRootKey, salt, AAD_outer), inner)
 */
export function wrapPhoneRootProtectorV3(params: {
  vaultRootKey: Buffer;
  phoneSecret: Buffer;
  deviceRootKey: Buffer;
  contextSalt: Buffer;
  context: PhoneRootProtectorV3Context;
}): PhoneRootProtectorV3Record {
  const { vaultRootKey, phoneSecret, deviceRootKey, contextSalt, context } = params;

  requireKey32(vaultRootKey, 'vault root key');
  requireKey32(phoneSecret, 'phone secret');
  requireKey32(deviceRootKey, 'device root key');
  if (!Buffer.isBuffer(contextSalt) || contextSalt.byteLength !== 32) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid context salt length: expected 32 bytes');
  }
  validateV3Context(context);

  const innerAad = v3Aad(PHONE_V3_INNER_DOMAIN, context);
  const outerAad = v3Aad(PHONE_V3_OUTER_DOMAIN, context);

  const phoneWrapKey = Buffer.from(crypto.hkdfSync('sha256', phoneSecret, contextSalt, innerAad, 32));
  const deviceWrapKey = Buffer.from(crypto.hkdfSync('sha256', deviceRootKey, contextSalt, outerAad, 32));

  let innerPayload: Buffer | null = null;
  try {
    const innerIv = crypto.randomBytes(12);
    const innerCipher = crypto.createCipheriv('aes-256-gcm', phoneWrapKey, innerIv, { authTagLength: 16 });
    innerCipher.setAAD(innerAad);
    const innerCiphertext = Buffer.concat([innerCipher.update(vaultRootKey), innerCipher.final()]);
    const innerTag = innerCipher.getAuthTag();

    innerPayload = Buffer.concat([innerIv, innerTag, innerCiphertext]);

    const outerIv = crypto.randomBytes(12);
    const outerCipher = crypto.createCipheriv('aes-256-gcm', deviceWrapKey, outerIv, { authTagLength: 16 });
    outerCipher.setAAD(outerAad);
    const outerCiphertext = Buffer.concat([outerCipher.update(innerPayload), outerCipher.final()]);
    const outerTag = outerCipher.getAuthTag();

    return {
      version: 1,
      ...context,
      contextSaltBase64url: contextSalt.toString('base64url'),
      outerIvBase64url: outerIv.toString('base64url'),
      outerTagBase64url: outerTag.toString('base64url'),
      outerCiphertextBase64url: outerCiphertext.toString('base64url'),
    };
  } finally {
    zeroizeBuffer(phoneWrapKey);
    zeroizeBuffer(deviceWrapKey);
    zeroizeBuffer(innerPayload);
  }
}

/**
 * Unwraps the vault root key from a V3 protector using phone secret U and the DPAPI device key.
 */
export function unwrapPhoneRootProtectorV3(options: {
  protector: PhoneRootProtectorV3Record;
  phoneSecret: Buffer;
  deviceRootKey: Buffer;
  expectedContext: PhoneRootProtectorV3Context;
}): Buffer {
  const { protector, phoneSecret, deviceRootKey, expectedContext } = options;

  for (const field of V3_CONTEXT_FIELDS) {
    if (expectedContext[field] !== protector[field]) {
      throw new VaultCryptoDomainError(
        'INTEGRITY_FAILED',
        `Context mismatch on ${field}: expected ${String(expectedContext[field])}, got ${String(protector[field])}`
      );
    }
  }
  validateV3Context(expectedContext);
  requireKey32(phoneSecret, 'phone secret');
  requireKey32(deviceRootKey, 'device root key');

  const contextSalt = decodeStrictBase64url(protector.contextSaltBase64url, 32);
  const outerIv = decodeStrictBase64url(protector.outerIvBase64url, 12);
  const outerTag = decodeStrictBase64url(protector.outerTagBase64url, 16);
  const outerCiphertext = decodeStrictBase64url(protector.outerCiphertextBase64url);

  const innerAad = v3Aad(PHONE_V3_INNER_DOMAIN, expectedContext);
  const outerAad = v3Aad(PHONE_V3_OUTER_DOMAIN, expectedContext);

  const phoneWrapKey = Buffer.from(crypto.hkdfSync('sha256', phoneSecret, contextSalt, innerAad, 32));
  const deviceWrapKey = Buffer.from(crypto.hkdfSync('sha256', deviceRootKey, contextSalt, outerAad, 32));

  let innerPayload: Buffer | null = null;
  try {
    try {
      const outerDecipher = crypto.createDecipheriv('aes-256-gcm', deviceWrapKey, outerIv, { authTagLength: 16 });
      outerDecipher.setAAD(outerAad);
      outerDecipher.setAuthTag(outerTag);
      innerPayload = Buffer.concat([outerDecipher.update(outerCiphertext), outerDecipher.final()]);
    } catch {
      throw new VaultCryptoDomainError(
        'INTEGRITY_FAILED',
        'V3 outer root protector decryption failed: tag mismatch or corrupt ciphertext'
      );
    }

    if (innerPayload.byteLength !== 12 + 16 + 32) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Corrupt V3 inner envelope size');
    }

    const innerIv = innerPayload.subarray(0, 12);
    const innerTag = innerPayload.subarray(12, 28);
    const innerCiphertext = innerPayload.subarray(28);

    try {
      const innerDecipher = crypto.createDecipheriv('aes-256-gcm', phoneWrapKey, innerIv, { authTagLength: 16 });
      innerDecipher.setAAD(innerAad);
      innerDecipher.setAuthTag(innerTag);
      const vaultRootKey = Buffer.concat([innerDecipher.update(innerCiphertext), innerDecipher.final()]);
      if (vaultRootKey.byteLength !== 32) {
        zeroizeBuffer(vaultRootKey);
        throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Recovered root key byte length out of bounds');
      }
      return vaultRootKey;
    } catch (err: unknown) {
      if (err instanceof VaultCryptoDomainError) throw err;
      throw new VaultCryptoDomainError(
        'INTEGRITY_FAILED',
        'V3 inner root protector decryption failed: tag mismatch or corrupt ciphertext'
      );
    }
  } finally {
    zeroizeBuffer(phoneWrapKey);
    zeroizeBuffer(deviceWrapKey);
    zeroizeBuffer(innerPayload);
  }
}

/**
 * Serializes the V3 action transcript that both PC and phone sign over.
 */
export function buildActionTranscript(input: CardActionTranscriptInput): Buffer {
  const vaultId = requireNonEmptyString(input.vaultId, 'vaultId');
  const requestId = requireNonEmptyString(input.requestId, 'requestId');
  const deviceId = requireNonEmptyString(input.deviceId, 'deviceId');
  const actionType = requireNonEmptyString(input.actionType, 'actionType');
  const payloadDigestBase64 = requireNonEmptyString(input.payloadDigestBase64, 'payloadDigestBase64');
  const challengeBase64 = requireNonEmptyString(input.challengeBase64, 'challengeBase64');

  const payloadDigest = decodeStrictBase64url(payloadDigestBase64, 32);
  const challenge = decodeStrictBase64url(challengeBase64, 32);

  if (!Number.isSafeInteger(input.expiresAt) || input.expiresAt <= 0) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'expiresAt must be a positive safe integer');
  }
  if (input.cardId !== null && (!Number.isSafeInteger(input.cardId) || input.cardId < 1)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'cardId must be a positive integer or null');
  }
  if (input.cardUid !== null && (typeof input.cardUid !== 'string' || input.cardUid.length === 0)) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'cardUid must be a non-empty string or null');
  }

  return Buffer.from(
    canonicalPhoneTranscript({
      protocolVersion: PHONE_V3_PROTOCOL_VERSION,
      domain: PHONE_V3_ACTION_DOMAIN,
      vaultId,
      requestId,
      deviceId,
      actionType,
      cardId: input.cardId,
      cardUid: input.cardUid,
      payloadDigestBase64: payloadDigest.toString('base64url'),
      challengeBase64: challenge.toString('base64url'),
      expiresAt: input.expiresAt,
    }),
    'utf8'
  );
}

function sixDigitCodeFromDigest(digest: Buffer): string {
  const value = BigInt(`0x${digest.toString('hex')}`) % 1_000_000n;
  return value.toString().padStart(6, '0');
}

/**
 * Public PC <-> phone comparison code: SHA-256(transcript) modulo 1_000_000.
 */
export function deriveComparisonCode(transcript: Buffer): string {
  if (!Buffer.isBuffer(transcript) || transcript.byteLength === 0) {
    throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Transcript must be a non-empty buffer');
  }
  return sixDigitCodeFromDigest(crypto.createHash('sha256').update(transcript).digest());
}

