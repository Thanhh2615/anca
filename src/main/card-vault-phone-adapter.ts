import * as crypto from 'node:crypto';
import { CardVaultPasskeyAdapter, PasskeyGetAssertionParams, PasskeyGetAssertionOutput, PasskeyMakeCredentialParams, PasskeyMakeCredentialOutput } from './card-vault-passkey';
import { PasskeyCapabilityReport } from '../shared/card-vault';
import { VaultCryptoDomainError } from './card-vault-crypto';

/**
 * Fail-closed stand-in until the phone-approval protector protocol is implemented.
 * It performs no cryptography and never fabricates a PRF output, assertion or credential.
 * Every ceremony fails with PASSKEY_NOT_SUPPORTED so the vault stays locked instead of
 * pretending the user was verified.
 */
export class UnavailablePasskeyAdapter implements CardVaultPasskeyAdapter {
  public getCapabilityReport(): PasskeyCapabilityReport {
    return {
      available: false,
      apiVersion: 1,
      uvpaaAvailable: false,
      prfSupported: false,
      osRelease: '',
      hybridTransportSupported: false,
      detailMessage: 'Chưa có phương thức xác thực bằng điện thoại. Kho thẻ đang khóa an toàn.',
    };
  }

  public allocateCancellationId(): string {
    return crypto.randomUUID();
  }

  public cancelOperation(_cancellationId: string | null | undefined): void {
    // No ceremony is ever started.
  }

  public async makeCredential(
    _params: PasskeyMakeCredentialParams,
    _cancellationId?: string
  ): Promise<PasskeyMakeCredentialOutput> {
    throw new VaultCryptoDomainError('PASSKEY_NOT_SUPPORTED', 'Credential creation is not available.');
  }

  public async getAssertion(
    _params: PasskeyGetAssertionParams,
    _cancellationId?: string
  ): Promise<PasskeyGetAssertionOutput> {
    throw new VaultCryptoDomainError('PASSKEY_NOT_SUPPORTED', 'Assertion is not available.');
  }
}
