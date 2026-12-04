import { safeStorage } from 'electron';

const ENCRYPTED_PREFIX = 'safe-storage:v1:';

export interface CredentialStorage {
  isEncrypted(value: string): boolean;
  encrypt(value: string | null): string | null;
  decrypt(value: string | null): string | null;
}

export const electronCredentialStorage: CredentialStorage = {
  isEncrypted(value) {
    return value.startsWith(ENCRYPTED_PREFIX);
  },
  encrypt(value) {
    if (value === null || value === '' || this.isEncrypted(value)) return value;
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows credential encryption is unavailable; sensitive data was not saved.');
    }
    return `${ENCRYPTED_PREFIX}${safeStorage.encryptString(value).toString('base64')}`;
  },
  decrypt(value) {
    if (value === null || value === '' || !this.isEncrypted(value)) return value;
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows credential decryption is unavailable; sensitive data was not exposed.');
    }
    const encrypted = value.slice(ENCRYPTED_PREFIX.length);
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  },
};
