import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { app, safeStorage } from 'electron';
import { z } from 'zod';
import { CredentialStorage } from './credential-storage';
import { resolveAppDataRoot } from './profile-paths';
import { decodeStrictBase64, VaultCryptoDomainError, VAULT_CRYPTO_VERSION, zeroizeBuffer } from './card-vault-crypto';

const DEVICE_KEY_FILENAME = 'card-vault-device-key.v2.json';

const deviceKeyFileSchema = z.object({
  formatVersion: z.literal(VAULT_CRYPTO_VERSION),
  vaultId: z.string().min(1).max(128),
  deviceKeyId: z.string().min(1).max(128),
  createdAt: z.string().min(1).max(64),
  protectedBlobBase64: z.string().min(1).max(8192),
  keyCommitmentHex: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

function computeKeyCommitment(vaultId: string, deviceKeyId: string, deviceRootKey: Buffer): string {
  return crypto
    .createHmac('sha256', deviceRootKey)
    .update(`anca-device-key-commitment:v2:${vaultId}:${deviceKeyId}`, 'utf8')
    .digest('hex');
}

export class CardVaultDeviceKeyStore {
  private readonly vaultDir: string;
  private filePath: string;

  constructor(
    customBaseDir?: string,
    private readonly customStorage?: CredentialStorage
  ) {
    let baseDir = customBaseDir;
    if (!baseDir) {
      try {
        baseDir = app ? path.join(app.getPath('userData'), 'vault') : path.join(resolveAppDataRoot(), 'Anca', 'vault');
      } catch {
        baseDir = path.join(resolveAppDataRoot(), 'Anca', 'vault');
      }
    }
    this.vaultDir = baseDir;
    this.filePath = path.join(this.vaultDir, DEVICE_KEY_FILENAME);
  }

  private resolveDeviceKeyPath(deviceKeyId: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceKeyId)) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Device key identifier is invalid.');
    }
    return path.join(this.vaultDir, `card-vault-device-key.${deviceKeyId}.v2.json`);
  }

  public getFilePath(): string {
    return this.filePath;
  }

  public exists(): boolean {
    return fs.existsSync(this.filePath);
  }

  public isEncryptionAvailable(): boolean {
    if (this.customStorage) {
      try {
        const probe = this.customStorage.encrypt('probe');
        return Boolean(probe && this.customStorage.isEncrypted(probe));
      } catch {
        return false;
      }
    }
    try {
      return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  private protectKeyPayload(payloadJson: string): string {
    if (!this.isEncryptionAvailable()) {
      throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'Windows DPAPI user-scope encryption is unavailable.');
    }
    if (this.customStorage) {
      const encrypted = this.customStorage.encrypt(payloadJson);
      if (!encrypted || !this.customStorage.isEncrypted(encrypted)) {
        throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'Custom credential storage failed to encrypt device key.');
      }
      return Buffer.from(encrypted, 'utf8').toString('base64');
    }
    const encryptedBuf = safeStorage.encryptString(payloadJson);
    return encryptedBuf.toString('base64');
  }

  private unprotectKeyPayload(protectedBlobBase64: string): string {
    if (!this.isEncryptionAvailable()) {
      throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'Windows DPAPI user-scope decryption is unavailable.');
    }
    const rawBlob = decodeStrictBase64(protectedBlobBase64, 1, 8192);
    try {
      if (this.customStorage) {
        const encodedStr = rawBlob.toString('utf8');
        if (!this.customStorage.isEncrypted(encodedStr)) {
          throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Device key payload is not encrypted with expected storage prefix.');
        }
        const decrypted = this.customStorage.decrypt(encodedStr);
        if (!decrypted) {
          throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'Empty decrypted device key payload.');
        }
        return decrypted;
      }
      return safeStorage.decryptString(rawBlob);
    } catch (err) {
      if (err instanceof VaultCryptoDomainError) throw err;
      throw new VaultCryptoDomainError(
        'DEVICE_KEY_UNAVAILABLE',
        'Device key cannot be decrypted under the current Windows profile.'
      );
    }
  }

  public createDeviceKeyFile(params: {
    vaultId: string;
    deviceKeyId: string;
    deviceRootKey: Buffer;
    allowReplaceOrphan?: boolean;
  }): void {
    this.filePath = this.resolveDeviceKeyPath(params.deviceKeyId);
    if (!Buffer.isBuffer(params.deviceRootKey) || params.deviceRootKey.byteLength !== 32) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'DeviceRootKey must be exactly 32 bytes.');
    }
    if (!fs.existsSync(this.vaultDir)) {
      fs.mkdirSync(this.vaultDir, { recursive: true, mode: 0o700 });
    }
    if (fs.existsSync(this.filePath) && !params.allowReplaceOrphan) {
      throw new VaultCryptoDomainError(
        'PERSISTENCE_FAILED',
        'Device key file already exists; refusing to overwrite existing vault device key.'
      );
    }

    const innerPayload = JSON.stringify({
      vaultId: params.vaultId,
      deviceKeyId: params.deviceKeyId,
      keyBase64: params.deviceRootKey.toString('base64'),
    });
    const protectedBlobBase64 = this.protectKeyPayload(innerPayload);
    const keyCommitmentHex = computeKeyCommitment(params.vaultId, params.deviceKeyId, params.deviceRootKey);

    const fileRecord = {
      formatVersion: VAULT_CRYPTO_VERSION,
      vaultId: params.vaultId,
      deviceKeyId: params.deviceKeyId,
      createdAt: new Date().toISOString(),
      protectedBlobBase64,
      keyCommitmentHex,
    };

    const tempPath = `${this.filePath}.tmp-${process.pid}-${crypto.randomUUID()}`;
    try {
      fs.writeFileSync(tempPath, JSON.stringify(fileRecord, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tempPath, this.filePath);
    } catch (err) {
      try { fs.rmSync(tempPath, { force: true }); } catch { /* ignore cleanup error */ }
      throw new VaultCryptoDomainError(
        'PERSISTENCE_FAILED',
        `Failed to persist device key file: ${err instanceof Error ? err.message : 'unknown error'}`
      );
    }
  }

  public removeOrphanDeviceKeyFile(expectedVaultId: string, expectedDeviceKeyId: string): void {
    const orphanPath = this.resolveDeviceKeyPath(expectedDeviceKeyId);
    if (!fs.existsSync(orphanPath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(orphanPath, 'utf8'));
      if (raw?.vaultId === expectedVaultId && raw?.deviceKeyId === expectedDeviceKeyId) {
        fs.rmSync(orphanPath, { force: true });
      }
    } catch {
      // Do not remove unknown or active device key files on error
    }
  }

  public loadDeviceKey(params: {
    expectedVaultId: string;
    expectedDeviceKeyId: string;
  }): { vaultId: string; deviceKeyId: string; deviceRootKey: Buffer } {
    this.filePath = this.resolveDeviceKeyPath(params.expectedDeviceKeyId);
    if (!fs.existsSync(this.filePath)) {
      throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'Device key file is missing from userData vault directory.');
    }
    let parsedHeader: z.infer<typeof deviceKeyFileSchema>;
    try {
      const content = fs.readFileSync(this.filePath, 'utf8');
      parsedHeader = deviceKeyFileSchema.parse(JSON.parse(content));
    } catch {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Device key file is corrupted or has invalid format.');
    }

    if (
      parsedHeader.vaultId !== params.expectedVaultId ||
      parsedHeader.deviceKeyId !== params.expectedDeviceKeyId
    ) {
      throw new VaultCryptoDomainError(
        'INTEGRITY_FAILED',
        'Device key file vaultId or deviceKeyId does not match the database vault configuration.'
      );
    }

    const unprotectedJson = this.unprotectKeyPayload(parsedHeader.protectedBlobBase64);
    let innerObj: { vaultId: string; deviceKeyId: string; keyBase64: string };
    try {
      innerObj = z.object({
        vaultId: z.string(),
        deviceKeyId: z.string(),
        keyBase64: z.string(),
      }).strict().parse(JSON.parse(unprotectedJson));
    } catch {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Decrypted device key payload is malformed.');
    }

    if (
      innerObj.vaultId !== params.expectedVaultId ||
      innerObj.deviceKeyId !== params.expectedDeviceKeyId
    ) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Decrypted device key inner binding mismatch.');
    }

    const keyBuf = decodeStrictBase64(innerObj.keyBase64, 32, 32);
    const actualCommitment = computeKeyCommitment(params.expectedVaultId, params.expectedDeviceKeyId, keyBuf);
    if (
      actualCommitment.length !== parsedHeader.keyCommitmentHex.length ||
      !crypto.timingSafeEqual(Buffer.from(actualCommitment, 'utf8'), Buffer.from(parsedHeader.keyCommitmentHex, 'utf8'))
    ) {
      zeroizeBuffer(keyBuf);
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Device key commitment verification failed.');
    }

    return {
      vaultId: innerObj.vaultId,
      deviceKeyId: innerObj.deviceKeyId,
      deviceRootKey: keyBuf,
    };
  }
}
