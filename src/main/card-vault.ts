import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import { AppDatabase } from './database';
import { CardVaultDeviceKeyStore } from './card-vault-device';
import { resolveAppDataRoot } from './profile-paths';
import { CardVaultClipboardAdapter, Win32ProtectedClipboardAdapter } from './card-vault-clipboard';
import {
  CardVaultPasskeyAdapter,
  DEFAULT_RP_ID,
  DEFAULT_RP_NAME,
  Win32NativePasskeyAdapter,
  buildWebAuthnClientDataJson,
  computeActionBindingChallenge,
  verifyWebAuthnAssertionSignature,
  parseAndVerifyAuthenticatorData,
} from './card-vault-passkey';
import { UnavailablePasskeyAdapter } from './card-vault-phone-adapter';
import {
  DEFAULT_KDF_PROFILE,
  EncryptedCanaryRecord,
  KdfProfile,
  PortableRecoverySecretSnapshotItem,
  VAULT_CRYPTO_VERSION,
  VaultAuthStatePayload,
  VaultCryptoDomainError,
  createPortableRecoveryContainer,
  decryptAuthStateEnvelope,
  decryptCardSecretRecord,
  decryptPortableRecoveryContainer,
  deriveCardFieldKey,
  deriveCredentialWrapKey,
  deriveDeviceAuthKey,
  deriveDeviceWrapKey,
  encryptAuthStateEnvelope,
  encryptCanaryRecord,
  encryptCardSecretRecord,
  generateDeviceRootKey,
  generatePortableRecoveryKey32,
  generatePrfSalt32,
  generateVaultRootKey,
  parsePortableRecoveryKeyDisplay,
  unwrapVaultRootKeyWithPasskey,
  verifyCanaryRecord,
  wrapVaultRootKeyWithPasskey,
  zeroizeBuffer,
} from './card-vault-crypto';
import {
  CARD_VAULT_CLIPBOARD_TTL_SECONDS,
  CardVaultCeremonyState,
  CardVaultErrorCode,
  CardVaultMode,
  CardVaultRecoveryStatus,
  CardVaultResult,
  CardVaultStatus,
  CopyCardNumberInput,
  CopyCardNumberResult,
  CreateCardWithSecretInput,
  CreatePortableRecoveryContainerInput,
  CreatePortableRecoveryContainerResult,
  DeleteProtectedCardInput,
  EnrollPasskeyInput,
  EnrollPasskeyResult,
  PasskeyCapabilityReport,
  PasskeyCredentialSummary,
  RestoreVaultFromRecoveryContainerInput,
  RestoreVaultFromRecoveryContainerResult,
  RevealCardNumberInput,
  RevealCardNumberResult,
  RevokePasskeyCredentialInput,
  RevokePasskeyCredentialResult,
  StoreCardSecretInput,
  StoreCardSecretResult,
  VerifyPortableRecoveryContainerInput,
  VerifyPortableRecoveryContainerResult,
  containsPanOrCvvPattern,
  validateAndNormalizePan,
  validateRecoveryPassphrasePolicy,
} from '../shared/card-vault';
import {
  CARD_VAULT_PHONE_V3_PROFILE,
  CardVaultV3ActionType,
  PHONE_V3_PROTOCOL_VERSION,
  PhoneDomainError,
} from '../shared/card-vault-phone';
import {
  PhoneRootProtectorV3Record,
  unwrapPhoneRootProtectorV3,
  wrapPhoneRootProtectorV3,
} from './card-vault-phone-crypto';
import type { PairingCompletionResult, PhoneApprovalService } from './phone-approval';

const REVEAL_TTL_SECONDS = 20;
const MAX_RECOVERY_CONTAINER_FILE_BYTES = 24 * 1024 * 1024;

function readBoundedRecoveryContainerJson(resolvedPath: string): unknown {
  const stats = fs.statSync(resolvedPath);
  if (!stats.isFile() || stats.size > MAX_RECOVERY_CONTAINER_FILE_BYTES) {
    throw new VaultCryptoDomainError(
      'VALIDATION_ERROR',
      'File gói khôi phục không hợp lệ hoặc vượt quá giới hạn dung lượng cho phép.'
    );
  }
  return JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
}

export interface CardVaultServiceOptions {
  nowMs?: () => number;
  kdfProfile?: KdfProfile;
  passkeyAdapter?: CardVaultPasskeyAdapter;
  recoveryBaseDir?: string;
  phoneApproval?: PhoneApprovalService;
}

function getSafeErrorMessage(code: CardVaultErrorCode, fallback?: string): string {
  switch (code) {
    case 'NETWORK_SETUP_REQUIRED':
      return 'Chưa xác định được domain HTTPS để mở trang duyệt trên iPhone. Hãy kiểm tra cấu hình Tailscale trên PC rồi mở lại Anca.';
    case 'TAILSCALE_OFFLINE':
      return 'Tailscale trên PC chưa kết nối. Hãy bật Tailscale rồi mở lại Anca.';
    case 'HTTPS_NOT_READY':
      return 'Kết nối HTTPS tới trang duyệt chưa sẵn sàng. Hãy kiểm tra Tailscale Serve và kết nối Anca trên PC rồi mở lại ứng dụng.';
    case 'BRIDGE_UNAVAILABLE':
      return 'Không mở được kết nối trang duyệt trên PC. Hãy kiểm tra tiến trình đang giữ cổng 51890 hoặc bộ giao diện điện thoại của Anca rồi mở lại ứng dụng.';
    case 'VAULT_NOT_CONFIGURED':
      return 'Kho bảo vệ thẻ chưa được thiết lập. Hãy bấm "Thiết lập bảo vệ thẻ" trước.';
    case 'VAULT_ALREADY_CONFIGURED':
      return 'Kho bảo vệ thẻ đã được thiết lập từ trước.';
    case 'INVALID_PROOF':
      return fallback || 'Xác thực kho thẻ không hợp lệ.';
    case 'RATE_LIMITED':
      return 'Kho thẻ tạm khóa 5 phút do nhập sai thông tin xác thực quá 5 lần liên tiếp.';
    case 'DEVICE_KEY_UNAVAILABLE':
      return 'Không thể truy cập khóa thiết bị Windows (DPAPI) hoặc thiếu file khóa thiết bị của hồ sơ người dùng hiện tại.';
    case 'INTEGRITY_FAILED':
      return fallback || 'Kiểm tra toàn vẹn dữ liệu mật mã thất bại (dữ liệu bị sửa đổi hoặc không khớp khóa). Thao tác bị từ chối.';
    case 'PERSISTENCE_FAILED':
      return 'Không thể lưu trạng thái an toàn xuống ổ đĩa. Thao tác bị từ chối để bảo vệ dữ liệu.';
    case 'REQUEST_EXPIRED':
      return 'Yêu cầu xác thực đã hết hạn hoặc bị hủy do chuyển trạng thái cửa sổ.';
    case 'MISSING_FULL_NUMBER':
      return 'Thẻ này chỉ có BIN và 4 số cuối, chưa được bổ sung số thẻ đầy đủ (PAN).';
    case 'VALIDATION_ERROR':
      return fallback || 'Dữ liệu đầu vào không hợp lệ.';
    case 'CLIPBOARD_UNAVAILABLE':
      return fallback || 'Không thể thiết lập cờ bảo vệ Clipboard Windows. Đã từ chối sao chép số thẻ đầy đủ.';
    case 'CONCURRENT_REQUEST':
      return 'Đang xử lý một thao tác bảo mật khác. Vui lòng chờ hoàn tất.';
    case 'PASSKEY_NOT_SUPPORTED':
      return fallback || 'Chưa có phương thức xác thực bằng điện thoại cho kho thẻ.';
    case 'PASSKEY_PRF_UNAVAILABLE':
      return fallback || 'Thiết bị xác thực không trả về khóa mật mã hợp lệ. Kho thẻ giữ nguyên trạng thái bảo vệ hiện tại (Fail-Closed).';
    case 'PASSKEY_CANCELED':
      return fallback || 'Phiên xác nhận trên điện thoại đã bị hủy hoặc hết thời gian chờ.';
    case 'PASSKEY_CLONED_SUSPECTED':
      return 'Phát hiện bộ đếm chữ ký bị lùi bất thường (nghi vấn sao chép khóa). Thao tác bị từ chối.';
    case 'RECOVERY_NOT_VERIFIED':
      return fallback || 'Bạn phải tạo và xác minh đọc lại File Gói Khôi Phục Di Động (.anca-vault-recovery) trước khi kích hoạt chế độ bảo vệ kho thẻ.';

  }
}

export class CardVaultService {
  private activeOperationLock = false;
  private ceremonyState: CardVaultCeremonyState = 'Idle';
  private activeCancellationId: string | null = null;
  private lifecycleGeneration = 1;
  private readonly nowMs: () => number;
  private readonly kdfProfile: KdfProfile;
  private readonly passkeyAdapter: CardVaultPasskeyAdapter;
  private readonly recoveryBaseDir: string;
  private readonly phoneApproval: PhoneApprovalService | null;

  constructor(
    private readonly db: AppDatabase,
    private readonly deviceKeyStore: CardVaultDeviceKeyStore = new CardVaultDeviceKeyStore(),
    private readonly clipboardAdapter: CardVaultClipboardAdapter = new Win32ProtectedClipboardAdapter(),
    options: CardVaultServiceOptions = {}
  ) {
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.kdfProfile = options.kdfProfile ?? DEFAULT_KDF_PROFILE;
    this.passkeyAdapter = options.passkeyAdapter ?? new UnavailablePasskeyAdapter();
    this.phoneApproval = options.phoneApproval ?? null;
    if (options.recoveryBaseDir) {
      this.recoveryBaseDir = options.recoveryBaseDir;
    } else {
      try {
        this.recoveryBaseDir = app ? app.getPath('userData') : path.join(resolveAppDataRoot(), 'Anca');
      } catch {
        this.recoveryBaseDir = path.join(resolveAppDataRoot(), 'Anca');
      }
    }
  }

  public getCeremonyState(): CardVaultCeremonyState {
    return this.ceremonyState;
  }

  public getPasskeyCapabilities(): PasskeyCapabilityReport {
    return this.passkeyAdapter.getCapabilityReport();
  }

  public getPhoneApproval(): PhoneApprovalService | null {
    return this.phoneApproval;
  }

  /**
   * V3 pairing: the PC operator starts the QR handshake, the phone claims it over the local
   * bridge, and only a candidate explicitly confirmed on the PC may deliver `U`.
   */
  public beginPhoneSetup(traceId?: string): CardVaultResult<ReturnType<PhoneApprovalService['beginPairing']>> {
    if (!this.phoneApproval) return this.fail('VALIDATION_ERROR', 'VAULT_PHONE_SETUP', null, 'Dịch vụ ghép điện thoại chưa sẵn sàng.');
    try {
      const view = this.phoneApproval.beginPairing({ traceId });
      return { success: true, data: view };
    } catch (err) {
      if (err instanceof PhoneDomainError) return this.phoneErrorToVaultResult(err, 'VAULT_PHONE_SETUP', null);
      return this.fail(err instanceof VaultCryptoDomainError ? err.code : 'VALIDATION_ERROR', 'VAULT_PHONE_SETUP');
    }
  }

  public confirmPhoneCandidate(candidateId: string): CardVaultResult<{ confirmed: true }> {
    if (!this.phoneApproval) return this.fail('VALIDATION_ERROR', 'VAULT_PHONE_CONFIRM');
    if (typeof candidateId !== 'string' || candidateId.length === 0 || candidateId.length > 128) {
      return this.fail('VALIDATION_ERROR', 'VAULT_PHONE_CONFIRM');
    }
    try {
      this.phoneApproval.confirmCandidateOnPc(candidateId);
      return { success: true, data: { confirmed: true } };
    } catch (err) {
      return this.fail(err instanceof VaultCryptoDomainError ? err.code : 'INVALID_PROOF', 'VAULT_PHONE_CONFIRM');
    }
  }

  public cancelPhonePairing(): CardVaultResult<{ canceled: true }> {
    this.phoneApproval?.cancelPairing();
    return { success: true, data: { canceled: true } };
  }

  /**
   * Called by PhoneApprovalService after the phone proved the pairing candidate and delivered U.
   * Creates the V3 protector + device record atomically. Never activates V3 over legacy V2 data.
   */
  public async completePhoneSetup(params: { phoneSecret: Buffer; deviceLabel: string }): Promise<PairingCompletionResult> {
    const { phoneSecret } = params;
    if (!Buffer.isBuffer(phoneSecret) || phoneSecret.byteLength !== 32 || phoneSecret.every((byte) => byte === 0)) {
      throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Phone secret must be 32 non-zero bytes');
    }
    if (!this.deviceKeyStore.isEncryptionAvailable()) {
      throw new VaultCryptoDomainError('DEVICE_KEY_UNAVAILABLE', 'DPAPI is not available for the vault device key');
    }

    const existingConfig = this.db.getCardVaultConfigRow();
    const existingPolicy = this.db.getCardVaultPolicyRow();

    if (existingConfig && existingPolicy?.mode === 'V2_PASSKEY') {
      // Fail closed: never overwrite a legacy V2 vault from a fresh pairing.
      throw new VaultCryptoDomainError(
        'VAULT_ALREADY_CONFIGURED',
        'Legacy V2 vault requires migration through a recovery container before pairing a phone'
      );
    }
    if (existingConfig && existingPolicy?.mode === 'V3_PHONE_APPROVAL') {
      // Re-pairing needs an existing approved device to unwrap the current root key first.
      throw new VaultCryptoDomainError(
        'VAULT_ALREADY_CONFIGURED',
        'Vault is already paired; rotate the phone from an approved device'
      );
    }

    const vaultId = existingConfig?.vaultId ?? crypto.randomUUID();
    const keyId = existingConfig?.keyId ?? crypto.randomUUID();
    const deviceKeyId = existingConfig?.deviceKeyId ?? crypto.randomUUID();
    const deviceId = `dev-${crypto.randomUUID()}`;
    const protectorId = `prot-${crypto.randomUUID()}`;
    const deviceLabel = (params.deviceLabel || 'Điện thoại của tôi').slice(0, 100);
    const deviceToken = crypto.randomBytes(32).toString('base64url');
    const deviceTokenHash = crypto.createHash('sha256').update(deviceToken, 'utf8').digest('hex');

    const vaultRootKey = generateVaultRootKey();
    const deviceRootKey = generateDeviceRootKey();
    const deviceAuthKey = deriveDeviceAuthKey(deviceRootKey, vaultId, deviceKeyId);
    let deviceKeyFileCreated = false;
    try {
      const canaryRecord = encryptCanaryRecord({ vaultRootKey, vaultId, keyId });
      verifyCanaryRecord({ vaultRootKey, record: canaryRecord, expectedVaultId: vaultId, expectedKeyId: keyId });
      const authEnvelopeJson = JSON.stringify(
        encryptAuthStateEnvelope({
          deviceAuthKey,
          state: { failedAttempts: 0, lockedUntil: null },
          vaultId,
          deviceKeyId,
        })
      );
      const protectorRecord = wrapPhoneRootProtectorV3({
        vaultRootKey,
        phoneSecret,
        deviceRootKey,
        contextSalt: crypto.randomBytes(32),
        context: {
          protocolVersion: PHONE_V3_PROTOCOL_VERSION,
          profile: CARD_VAULT_PHONE_V3_PROFILE,
          vaultId,
          keyId,
          protectorId,
          deviceId,
          deviceKeyId,
          protectorGeneration: 1,
        },
      });

      if (!existingConfig) {
        this.deviceKeyStore.createDeviceKeyFile({ vaultId, deviceKeyId, deviceRootKey });
        deviceKeyFileCreated = true;
      }

      this.db.installPhoneVaultTransaction({
        vaultId,
        cryptoVersion: VAULT_CRYPTO_VERSION,
        keyId,
        deviceKeyId,
        configEnvelopeJson: JSON.stringify({ mode: 'V3_PHONE_APPROVAL', profile: CARD_VAULT_PHONE_V3_PROFILE }),
        authEnvelopeJson,
        canaryRecordJson: JSON.stringify(canaryRecord),
        device: { deviceId, label: deviceLabel, deviceTokenHash },
        protector: { protectorId, protectorGeneration: 1, envelopeJson: JSON.stringify(protectorRecord) },
        recoveryCodesRemaining: 0,
      });

      this.db.addVaultAuditEvent({
        actionType: 'VAULT_PHONE_PAIRING',
        cardId: null,
        result: 'SUCCESS',
        traceId: `pair-${deviceId}`,
      });

      return { deviceId, deviceLabel, vaultId, keyId, deviceToken };
    } catch (err) {
      if (deviceKeyFileCreated) {
        try { this.deviceKeyStore.removeOrphanDeviceKeyFile(vaultId, deviceKeyId); } catch { /* ignore cleanup */ }
      }
      this.db.addVaultAuditEvent({
        actionType: 'VAULT_PHONE_PAIRING',
        cardId: null,
        result: 'ERROR',
        reasonCode: err instanceof VaultCryptoDomainError ? err.code : 'PERSISTENCE_FAILED',
        traceId: `pair-${deviceId}`,
      });
      throw err;
    } finally {
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceRootKey);
      zeroizeBuffer(deviceAuthKey);
    }
  }

  public async selectRecoveryFile<T>(selectFile: () => Promise<T>): Promise<CardVaultResult<T>> {
    if (this.activeOperationLock) return this.fail('CONCURRENT_REQUEST', 'VAULT_SELECT_RECOVERY_FILE');
    this.activeOperationLock = true;
    this.ceremonyState = 'AwaitingNative';
    const generation = this.lifecycleGeneration;
    try {
      const selected = await selectFile();
      if (generation !== this.lifecycleGeneration) return this.fail('REQUEST_EXPIRED', 'VAULT_SELECT_RECOVERY_FILE');
      return { success: true, data: selected };
    } finally {
      this.activeOperationLock = false;
      this.ceremonyState = 'Idle';
    }
  }

  public cancelActivePasskeyCeremony(): CardVaultResult<{ canceled: true }> {
    if (this.activeCancellationId) {
      this.passkeyAdapter.cancelOperation(this.activeCancellationId);
      this.activeCancellationId = null;
    }
    if (this.activeOperationLock || this.ceremonyState !== 'Idle') {
      this.lifecycleGeneration++;
      this.ceremonyState = 'Idle';
    }
    return { success: true, data: { canceled: true } };
  }

  /**
   * V2 Owned-Dialog Blur State Machine (Section 13 of Plan V2):
   * - When Windows opens the native WebAuthn / Passkey dialog, Electron's BrowserWindow fires `blur`.
   * - If `ceremonyState === 'AwaitingNative'`, `window_blur` MUST NOT cancel the active passkey ceremony or increment `lifecycleGeneration`!
   * - However, any revealed PAN on screen is still immediately wiped by the renderer, and hard events (`os_lock_screen`, `os_suspend`, `window_minimize`, `window_hide`, `window_closed`, `before_quit`) always hard-cancel.
   */
  public handleSecurityLifecycleEvent(reason: string): { keptActiveCeremony: boolean } {
    if (reason === 'window_blur' && (this.ceremonyState === 'AwaitingNative' || this.phoneApproval?.getActiveRequest())) {
      return { keptActiveCeremony: true };
    }

    this.lifecycleGeneration++;
    const pendingPhoneRequest = this.phoneApproval?.getActiveRequest();
    if (pendingPhoneRequest) this.phoneApproval?.cancel(pendingPhoneRequest.requestId);
    if (this.activeCancellationId) {
      try {
        this.passkeyAdapter.cancelOperation(this.activeCancellationId);
      } catch {
        // Ignore cancellation error
      }
      this.activeCancellationId = null;
    }
    this.ceremonyState = 'Idle';
    // Keep completed copies available for pasting into another application until their TTL expires.
    if (['window_blur', 'window_minimize', 'window_hide'].includes(reason)) {
      return { keptActiveCeremony: false };
    }
    try {
      this.clipboardAdapter.clearOwnedContent();
    } catch {
      // Ignore clipboard cleanup error during suspend/lock
    }
    return { keptActiveCeremony: false };
  }

  public dispose(): void {
    this.handleSecurityLifecycleEvent('dispose');
    this.clipboardAdapter.dispose();
  }

  private fail<T>(
    code: CardVaultErrorCode,
    actionType: string,
    cardId: number | null = null,
    customMessage?: string,
    lockedUntil?: string | null
  ): CardVaultResult<T> {
    const traceId = crypto.randomUUID();
    try {
      this.db.addVaultAuditEvent({
        actionType,
        cardId,
        result: code === 'PERSISTENCE_FAILED' || code === 'INTEGRITY_FAILED' || code === 'DEVICE_KEY_UNAVAILABLE' ? 'ERROR' : 'DENIED',
        reasonCode: code,
        traceId,
      });
    } catch {
      // Never throw from audit logging if persistence is failing
    }
    return {
      success: false,
      error: {
        code,
        message: getSafeErrorMessage(code, customMessage),
        traceId,
        lockedUntil,
      },
    };
  }

  private loadVerifiedVaultState(): {
    configRow: NonNullable<ReturnType<AppDatabase['getCardVaultConfigRow']>>;
    deviceRootKey: Buffer;
    deviceWrapKey: Buffer;
    deviceAuthKey: Buffer;
    authState: VaultAuthStatePayload;
  } {
    const configRow = this.db.getCardVaultConfigRow();
    const authRow = this.db.getCardVaultAuthRow();
    if (!configRow || !authRow) {
      throw new VaultCryptoDomainError('VAULT_NOT_CONFIGURED', 'Vault config or auth row is missing.');
    }
    if (
      configRow.vaultId !== authRow.vaultId ||
      configRow.deviceKeyId !== authRow.deviceKeyId ||
      configRow.cryptoVersion !== VAULT_CRYPTO_VERSION
    ) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Vault config and auth table headers do not match.');
    }

    const policy = this.db.getCardVaultPolicyRow();
    if (policy?.mode !== 'V2_PASSKEY' || policy.vaultId !== configRow.vaultId) throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid passkey vault policy.');

    const { deviceRootKey } = this.deviceKeyStore.loadDeviceKey({
      expectedVaultId: configRow.vaultId,
      expectedDeviceKeyId: configRow.deviceKeyId,
    });

    try {
      const deviceWrapKey = deriveDeviceWrapKey(deviceRootKey, configRow.vaultId, configRow.deviceKeyId);
      const deviceAuthKey = deriveDeviceAuthKey(deviceRootKey, configRow.vaultId, configRow.deviceKeyId);
      let parsedAuthEnvelope: unknown;
      try {
        parsedAuthEnvelope = JSON.parse(authRow.envelopeJson);
      } catch {
        zeroizeBuffer(deviceWrapKey);
        zeroizeBuffer(deviceAuthKey);
        throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Auth row envelope JSON is malformed.');
      }
      const authState = decryptAuthStateEnvelope({
        deviceAuthKey,
        envelope: parsedAuthEnvelope,
        expectedVaultId: configRow.vaultId,
        expectedDeviceKeyId: configRow.deviceKeyId,
      });
      return { configRow, deviceRootKey, deviceWrapKey, deviceAuthKey, authState };
    } catch (err) {
      zeroizeBuffer(deviceRootKey);
      throw err;
    }
  }

  private resolveCurrentModeAndMetadata(vaultId: string | null): {
    mode: CardVaultMode;
    passkeyCapabilities: PasskeyCapabilityReport;
    credentials: PasskeyCredentialSummary[];
    activeCredentialsCount: number;
    activeProtectorsCount: number;
    recoveryStatus: CardVaultRecoveryStatus;
    recoveryFilePath: string | null;
    recoveryVerifiedAt: string | null;
    unbackedSecretChangesCount: number;
    credentialPolicyGeneration: number;
    protectorGeneration: number;
    dataGeneration: number;
  } {
    const passkeyCapabilities = this.passkeyAdapter.getCapabilityReport();
    if (!vaultId) {
      return {
        mode: 'V2_PASSKEY',
        passkeyCapabilities,
        credentials: [],
        activeCredentialsCount: 0,
        activeProtectorsCount: 0,
        recoveryStatus: 'NOT_CREATED',
        recoveryFilePath: null,
        recoveryVerifiedAt: null,
        unbackedSecretChangesCount: 0,
        credentialPolicyGeneration: 1,
        protectorGeneration: 1,
        dataGeneration: 1,
      };
    }

    const policyRow = this.db.getCardVaultPolicyRow();
    const creds = this.db.getCardVaultCredentials(vaultId);
    const protectors = this.db.getCardVaultProtectors(vaultId);

    const credentials: PasskeyCredentialSummary[] = creds.map((c) => {
      const matchingProtector = protectors.find((p) => p.credentialId === c.credentialId && p.status === 'ACTIVE') ?? protectors.find((p) => p.credentialId === c.credentialId);
      return {
        credentialId: c.credentialId,
        protectorId: matchingProtector?.protectorId ?? '',
        label: c.label,
        rpId: c.rpId,
        prfInputMode: 'PRF_OR_HMAC_SECRET_V2',
        signCount: c.signCount,
        transports: c.transports,
        status: c.status,
        createdAt: c.createdAt,
        lastUsedAt: c.lastUsedAt,
      };
    });

    const activeCredentialsCount = creds.filter((c) => c.status === 'ACTIVE').length;
    const activeProtectorsCount = protectors.filter((p) => p.status === 'ACTIVE').length;
    const mode: CardVaultMode = policyRow?.mode ?? 'V2_PASSKEY';
    const unbackedSecretChangesCount = policyRow?.unbackedSecretChangesCount ?? 0;
    const recoveryVerifiedAt = policyRow?.recoveryVerifiedAt ?? null;
    const recoveryFilePath = policyRow?.recoveryFilePath ?? null;

    let recoveryStatus: CardVaultRecoveryStatus = 'NOT_CREATED';
    if (recoveryVerifiedAt && recoveryFilePath && fs.existsSync(recoveryFilePath)) {
      recoveryStatus = unbackedSecretChangesCount > 0 ? 'STALE_BACKUP_REQUIRED' : 'READY';
    }

    return {
      mode,
      passkeyCapabilities,
      credentials,
      activeCredentialsCount,
      activeProtectorsCount,
      recoveryStatus,
      recoveryFilePath,
      recoveryVerifiedAt,
      unbackedSecretChangesCount,
      credentialPolicyGeneration: policyRow?.credentialPolicyGeneration ?? 1,
      protectorGeneration: policyRow?.protectorGeneration ?? 1,
      dataGeneration: policyRow?.dataGeneration ?? 1,
    };
  }

  public getStatus(): CardVaultStatus {
    const now = this.nowMs();

    const encryptionAvail = this.deviceKeyStore.isEncryptionAvailable();
    const configRow = this.db.getCardVaultConfigRow();
    const authRow = this.db.getCardVaultAuthRow();
    const v2Meta = this.resolveCurrentModeAndMetadata(configRow?.vaultId ?? null);

    if (!configRow && !authRow) {
      if (this.db.hasCardVaultSecrets()) {
        return {
          state: 'CORRUPTED',
          vaultId: null,
          lockedUntil: null,
          failedAttempts: 0,
          deviceEncryptionAvailable: encryptionAvail,
          message: 'Phát hiện dữ liệu thẻ đã mã hóa nhưng thiếu cấu hình kho bảo vệ.',
          ceremonyState: this.ceremonyState,
          ...v2Meta,
        };
      }
      return {
        state: 'NOT_CONFIGURED',
        vaultId: null,
        lockedUntil: null,
        failedAttempts: 0,
        deviceEncryptionAvailable: encryptionAvail,
        ceremonyState: this.ceremonyState,
        ...v2Meta,
      };
    }

    if (!configRow || !authRow) {
      return {
        state: 'CORRUPTED',
        vaultId: configRow?.vaultId ?? authRow?.vaultId ?? null,
        lockedUntil: null,
        failedAttempts: 0,
        deviceEncryptionAvailable: encryptionAvail,
        message: 'Cấu hình kho thẻ không đồng nhất giữa các bảng bảo mật.',
        ceremonyState: this.ceremonyState,
        ...v2Meta,
      };
    }

    if (!encryptionAvail) {
      return {
        state: 'DEVICE_KEY_UNAVAILABLE',
        vaultId: configRow.vaultId,
        lockedUntil: null,
        failedAttempts: 0,
        deviceEncryptionAvailable: false,
        message: getSafeErrorMessage('DEVICE_KEY_UNAVAILABLE'),
        ceremonyState: this.ceremonyState,
        ...v2Meta,
      };
    }

    const policyRowForStatus = this.db.getCardVaultPolicyRow();
    if (policyRowForStatus?.mode === 'V3_PHONE_APPROVAL') {
      const activeDevice = this.db.getActiveCardVaultPhoneDevice(configRow.vaultId);
      const activeProtector = activeDevice
        ? this.db.getActiveCardVaultPhoneProtector(configRow.vaultId, activeDevice.deviceId)
        : null;
      const paired = Boolean(activeDevice && activeProtector);
      return {
        state: paired ? 'READY' : 'SETUP_PENDING',
        vaultId: configRow.vaultId,
        lockedUntil: null,
        failedAttempts: 0,
        deviceEncryptionAvailable: true,
        message: paired
          ? undefined
          : 'Điện thoại đã ghép nhưng thiếu bộ bảo vệ khóa đang hoạt động. Hãy ghép lại điện thoại.',
        ceremonyState: this.ceremonyState,
        mode: 'V3_PHONE_APPROVAL',
        passkeyCapabilities: this.passkeyAdapter.getCapabilityReport(),
        activeCredentialsCount: activeDevice ? 1 : 0,
        activeProtectorsCount: activeProtector ? 1 : 0,
        credentials: [],
        recoveryStatus: policyRowForStatus.recoveryVerifiedAt ? 'READY' : 'NOT_CREATED',
        recoveryFilePath: policyRowForStatus.recoveryFilePath,
        recoveryVerifiedAt: policyRowForStatus.recoveryVerifiedAt,
        unbackedSecretChangesCount: policyRowForStatus.unbackedSecretChangesCount,
        credentialPolicyGeneration: policyRowForStatus.credentialPolicyGeneration,
        protectorGeneration: policyRowForStatus.protectorGeneration,
        dataGeneration: policyRowForStatus.dataGeneration,
      };
    }

    let loaded: ReturnType<CardVaultService['loadVerifiedVaultState']> | null = null;
    try {
      loaded = this.loadVerifiedVaultState();
      const { authState } = loaded;
      const lockedUntilMs = authState.lockedUntil ? Date.parse(authState.lockedUntil) : 0;
      const isLocked = Number.isFinite(lockedUntilMs) && lockedUntilMs > now;
      const isLegacyV2 = v2Meta.mode === 'V2_PASSKEY' && !v2Meta.passkeyCapabilities.available;

      return {
        state: isLocked
          ? 'RATE_LIMITED'
          : isLegacyV2
            ? 'LEGACY_V2_REQUIRES_MIGRATION'
            : v2Meta.recoveryVerifiedAt
              ? 'READY'
              : 'SETUP_PENDING',
        vaultId: configRow.vaultId,
        lockedUntil: isLocked ? authState.lockedUntil : null,
        failedAttempts: authState.failedAttempts,
        deviceEncryptionAvailable: true,
        message: isLegacyV2
          ? 'Kho thẻ đang ở định dạng cũ và chưa có phương thức xác thực bằng điện thoại. Dữ liệu được giữ nguyên, chưa thể mở khóa.'
          : undefined,
        ceremonyState: this.ceremonyState,
        ...v2Meta,
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'CORRUPTED';
      return {
        state: code === 'DEVICE_KEY_UNAVAILABLE' ? 'DEVICE_KEY_UNAVAILABLE' : 'CORRUPTED',
        vaultId: configRow.vaultId,
        lockedUntil: null,
        failedAttempts: 0,
        deviceEncryptionAvailable: encryptionAvail,
        message: code === 'DEVICE_KEY_UNAVAILABLE'
          ? getSafeErrorMessage('DEVICE_KEY_UNAVAILABLE')
          : getSafeErrorMessage('INTEGRITY_FAILED'),
        ceremonyState: this.ceremonyState,
        ...v2Meta,
      };
    } finally {
      if (loaded) {
        zeroizeBuffer(loaded.deviceRootKey);
        zeroizeBuffer(loaded.deviceWrapKey);
        zeroizeBuffer(loaded.deviceAuthKey);
      }
    }
  }

  /**
   * Unlocks `VaultRootKey` via Passkey Assertion + PRF (V2 mode) with strict Per-Action Request Binding
   * and Owned-Dialog Blur State Machine (`Idle -> AwaitingNative -> Verifying -> Executing`).
   */
  private async verifyPasskeyAssertionAndUnwrapKey(params: {
    actionType: string;
    cardId: number | null;
    cardUid: string;
    payloadDigestBase64: string;
    preferredCredentialId?: string;
  }): Promise<
    | {
        ok: true;
        vaultId: string;
        keyId: string;
        deviceKeyId: string;
        vaultRootKey: Buffer;
        deviceWrapKey: Buffer;
        deviceAuthKey: Buffer;
        credentialId: string;
        protectorId: string;
      }
    | { ok: false; result: CardVaultResult<never> }
  > {
    const startGen = this.lifecycleGeneration;
    const now = this.nowMs();
    const loaded = this.loadVerifiedVaultState();
    const { configRow, deviceRootKey, deviceWrapKey, deviceAuthKey, authState } = loaded;
    let prfSalt32: Buffer | null = null;
    let prfOutput32: Buffer | null = null;
    let credentialWrapKey: Buffer | null = null;
    let unlockedRootKey: Buffer | null = null;

    try {
      if (authState.lockedUntil) {
        const lockUntilMs = Date.parse(authState.lockedUntil);
        if (Number.isFinite(lockUntilMs) && lockUntilMs > now) {
          zeroizeBuffer(deviceWrapKey);
          zeroizeBuffer(deviceAuthKey);
          return {
            ok: false,
            result: this.fail('RATE_LIMITED', params.actionType, params.cardId, undefined, authState.lockedUntil),
          };
        }
      }

      const policyRow = this.db.getCardVaultPolicyRow();
      const activeCredentials = this.db.getCardVaultCredentials(configRow.vaultId).filter((c) => c.status === 'ACTIVE');
      const activeProtectors = this.db.getCardVaultProtectors(configRow.vaultId).filter((p) => p.status === 'ACTIVE');

      if (activeCredentials.length === 0 || activeProtectors.length === 0) {
        zeroizeBuffer(deviceWrapKey);
        zeroizeBuffer(deviceAuthKey);
        return {
          ok: false,
          result: this.fail('INVALID_PROOF', params.actionType, params.cardId, 'Chưa có khóa xác thực nào đang hoạt động cho kho thẻ này.'),
        };
      }

      // Select target protector & credential
      const selectedProtector = params.preferredCredentialId
        ? activeProtectors.find((p) => p.credentialId === params.preferredCredentialId)
        : activeProtectors[0];
      if (!selectedProtector) {
        zeroizeBuffer(deviceWrapKey);
        zeroizeBuffer(deviceAuthKey);
        return {
          ok: false,
          result: this.fail('INVALID_PROOF', params.actionType, params.cardId, 'Không tìm thấy bộ bọc khóa xác thực hợp lệ.'),
        };
      }

      const selectedCred = activeCredentials.find((c) => c.credentialId === selectedProtector.credentialId);
      if (!selectedCred) {
        zeroizeBuffer(deviceWrapKey);
        zeroizeBuffer(deviceAuthKey);
        return {
          ok: false,
          result: this.fail('INVALID_PROOF', params.actionType, params.cardId, 'Khóa xác thực đã bị thu hồi hoặc không tồn tại.'),
        };
      }

      prfSalt32 = Buffer.from(selectedProtector.prfSaltBase64, 'base64');
      const challengeNonce32 = crypto.randomBytes(32);
      const challengeBytes = computeActionBindingChallenge({
        challengeNonce32,
        vaultId: configRow.vaultId,
        cardUid: params.cardUid,
        actionType: params.actionType,
        payloadDigestBase64: params.payloadDigestBase64,
        credentialPolicyGeneration: policyRow?.credentialPolicyGeneration ?? 1,
      });

      // Transition: Idle -> AwaitingNative
      const cancelId = this.passkeyAdapter.allocateCancellationId();
      this.activeCancellationId = cancelId;
      this.ceremonyState = 'AwaitingNative';

      let assertion: Awaited<ReturnType<CardVaultPasskeyAdapter['getAssertion']>>;
      try {
        assertion = await this.passkeyAdapter.getAssertion(
          {
            rpId: selectedCred.rpId || DEFAULT_RP_ID,
            challengeBytes,
            allowCredentialIds: [selectedCred.credentialId],
            prfSalt32,
          },
          cancelId
        );
      } finally {
        this.activeCancellationId = null;
      }

      // Check if hard lifecycle event occurred while awaiting native dialog
      if (this.lifecycleGeneration !== startGen || this.ceremonyState !== 'AwaitingNative') {
        zeroizeBuffer(assertion.prfOutput32);
        zeroizeBuffer(deviceWrapKey);
        zeroizeBuffer(deviceAuthKey);
        this.ceremonyState = 'Idle';
        return { ok: false, result: this.fail('REQUEST_EXPIRED', params.actionType, params.cardId) };
      }

      // Transition: AwaitingNative -> Verifying
      this.ceremonyState = 'Verifying';
      prfOutput32 = assertion.prfOutput32;

      const verifiedAuth = parseAndVerifyAuthenticatorData({ authenticatorData: assertion.authenticatorData, expectedRpId: selectedCred.rpId });
      if (verifiedAuth.signCount !== assertion.signCount) throw new VaultCryptoDomainError('INVALID_PROOF', 'Authenticator counter mismatch.');

      if (assertion.credentialIdBase64 !== selectedCred.credentialId) {
        zeroizeBuffer(deviceWrapKey);
        zeroizeBuffer(deviceAuthKey);
        this.ceremonyState = 'Idle';
        return {
          ok: false,
          result: this.fail('INVALID_PROOF', params.actionType, params.cardId, 'Thiết bị trả về Credential ID không khớp với khóa đã đăng ký.'),
        };
      }

      if (selectedCred.cosePublicKeyBase64) {
        const expectedClientData = buildWebAuthnClientDataJson({
          type: 'webauthn.get',
          challengeBytes,
        });
        const sigOk = verifyWebAuthnAssertionSignature({
          cosePublicKeyBase64: selectedCred.cosePublicKeyBase64,
          authenticatorData: assertion.authenticatorData,
          clientDataBytes: expectedClientData,
          signature: assertion.signature,
        });
        if (!sigOk) {
          zeroizeBuffer(deviceWrapKey);
          zeroizeBuffer(deviceAuthKey);
          this.ceremonyState = 'Idle';
          return {
            ok: false,
            result: this.fail('INVALID_PROOF', params.actionType, params.cardId, 'Chữ ký mật mã WebAuthn không hợp lệ với khóa công khai đã đăng ký.'),
          };
        }
      }

      // Check signCount rollback if authenticator reports positive counters
      if (selectedCred.signCount > 0 && assertion.signCount > 0 && assertion.signCount <= selectedCred.signCount) {
        zeroizeBuffer(deviceWrapKey);
        zeroizeBuffer(deviceAuthKey);
        this.ceremonyState = 'Idle';
        return {
          ok: false,
          result: this.fail('PASSKEY_CLONED_SUSPECTED', params.actionType, params.cardId),
        };
      }

      credentialWrapKey = deriveCredentialWrapKey({
        prfOutput32,
        vaultId: configRow.vaultId,
        credentialId: selectedCred.credentialId,
        protectorId: selectedProtector.protectorId,
        prfInputMode: selectedProtector.prfInputMode,
      });

      const vaultRootKey = unwrapVaultRootKeyWithPasskey({
        envelope: JSON.parse(selectedProtector.envelopeJson),
        credentialWrapKey,
        deviceWrapKey,
        expectedVaultId: configRow.vaultId,
        expectedKeyId: configRow.keyId,
        expectedProtectorId: selectedProtector.protectorId,
        expectedCredentialId: selectedCred.credentialId,
        expectedDeviceKeyId: configRow.deviceKeyId,
        expectedProtectorGeneration: selectedProtector.protectorGeneration,
      });

      unlockedRootKey = vaultRootKey;
      // Verify Canary if present
      if (policyRow?.canaryRecordJson) {
        verifyCanaryRecord({
          vaultRootKey,
          record: JSON.parse(policyRow.canaryRecordJson),
          expectedVaultId: configRow.vaultId,
          expectedKeyId: configRow.keyId,
        });
      }

      // Update credential signCount and lastUsedAt
      const nextSignCount = Math.max(selectedCred.signCount, assertion.signCount);
      this.db.updatePasskeyCredentialCounter(selectedCred.credentialId, nextSignCount, new Date(now).toISOString());

      // Transition: Verifying -> Executing
      this.ceremonyState = 'Executing';
      unlockedRootKey = null;

      return {
        ok: true,
        vaultId: configRow.vaultId,
        keyId: configRow.keyId,
        deviceKeyId: configRow.deviceKeyId,
        vaultRootKey,
        deviceWrapKey,
        deviceAuthKey,
        credentialId: selectedCred.credentialId,
        protectorId: selectedProtector.protectorId,
      };
    } catch (err) {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INVALID_PROOF';
      const customMsg = err instanceof VaultCryptoDomainError ? err.message.replace(`${code}: `, '') : undefined;
      return {
        ok: false,
        result: this.fail(code, params.actionType, params.cardId, customMsg),
      };
    } finally {
      zeroizeBuffer(unlockedRootKey);
      zeroizeBuffer(deviceRootKey);
      zeroizeBuffer(prfSalt32);
      zeroizeBuffer(prfOutput32);
      zeroizeBuffer(credentialWrapKey);
    }
  }

  private getVaultMode(): CardVaultMode | 'NONE' {
    const policy = this.db.getCardVaultPolicyRow();
    return policy?.mode ?? 'NONE';
  }

  private phoneErrorToVaultResult(
    error: unknown,
    actionType: string,
    cardId: number | null
  ): CardVaultResult<never> {
    if (!(error instanceof PhoneDomainError)) {
      return this.fail('INVALID_PROOF', actionType, cardId, 'Duyệt trên điện thoại gặp lỗi không xác định.');
    }
    const message = error.message.replace(`${error.code}: `, '');
    switch (error.code) {
      case 'NETWORK_SETUP_REQUIRED':
      case 'TAILSCALE_OFFLINE':
      case 'HTTPS_NOT_READY':
      case 'BRIDGE_UNAVAILABLE':
        return this.fail(error.code, actionType, cardId);
      case 'CONCURRENT_REQUEST':
        return this.fail('CONCURRENT_REQUEST', actionType, cardId);
      case 'RATE_LIMITED':
        return this.fail('RATE_LIMITED', actionType, cardId);
      case 'REQUEST_EXPIRED':
      case 'PAIRING_EXPIRED':
        return this.fail('REQUEST_EXPIRED', actionType, cardId);
      case 'VAULT_NOT_CONFIGURED':
      case 'LEGACY_V2_REQUIRES_MIGRATION':
        return this.fail('VAULT_NOT_CONFIGURED', actionType, cardId);
      case 'DEVICE_KEY_UNAVAILABLE':
        return this.fail('DEVICE_KEY_UNAVAILABLE', actionType, cardId);
      default:
        return this.fail('INVALID_PROOF', actionType, cardId, message);
    }
  }

  /**
   * V3 path: builds a bound transaction on the PC, shows the approval modal, waits for the phone
   * to unlock with its PIN and approve. The bridge validates the bound response before
   * returning U; root unwrapping and canary verification precede access to any card secret.
   */
  private async unlockVaultRootKeyWithPhone(params: {
    actionType: string;
    cardId: number | null;
    cardUid: string;
    payloadDigestBase64: string;
    maskedCard: string;
    actionLabel: string;
  }): Promise<
    | {
        ok: true;
        vaultId: string;
        keyId: string;
        deviceKeyId: string;
        vaultRootKey: Buffer;
        deviceWrapKey: Buffer;
        deviceAuthKey: Buffer;
        credentialId: string;
        protectorId: string;
      }
    | { ok: false; result: CardVaultResult<never> }
  > {
    const requestGeneration = this.lifecycleGeneration;
    const unlockedRootState: { key: Buffer | null } = { key: null };
    const failActionType = params.actionType;
    const failCardId = params.cardId;
    if (!this.phoneApproval) {
      return {
        ok: false,
        result: this.fail('VALIDATION_ERROR', failActionType, failCardId, 'Dịch vụ duyệt qua điện thoại chưa sẵn sàng.'),
      };
    }

    const configRow = this.db.getCardVaultConfigRow();
    const authRow = this.db.getCardVaultAuthRow();
    if (!configRow || !authRow) {
      return { ok: false, result: this.fail('VAULT_NOT_CONFIGURED', failActionType, failCardId) };
    }
    const policyRow = this.db.getCardVaultPolicyRow();
    if (!policyRow || policyRow.mode !== 'V3_PHONE_APPROVAL') {
      return {
        ok: false,
        result: this.fail('INTEGRITY_FAILED', failActionType, failCardId, 'Chính sách kho thẻ không khớp định dạng V3.'),
      };
    }
    const activeDevice = this.db.getActiveCardVaultPhoneDevice(configRow.vaultId);
    const protectorRow = activeDevice
      ? this.db.getActiveCardVaultPhoneProtector(configRow.vaultId, activeDevice.deviceId)
      : null;
    if (!activeDevice || !protectorRow) {
      return {
        ok: false,
        result: this.fail(
          'INVALID_PROOF',
          failActionType,
          failCardId,
          'Kho thẻ chưa ghép một điện thoại đang hoạt động. Hãy ghép nối trong tab Thẻ.'
        ),
      };
    }

    let secretU: Buffer | null = null;
    let deviceRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;

    try {
      // Legacy call sites digested payloads with plain base64; the V3 transcript requires
      // strict base64url, so canonicalize here once for every protected action.
      const payloadDigestCanonical = Buffer.from(params.payloadDigestBase64, 'base64').toString('base64url');
      const request = this.phoneApproval.requestApproval({
        actionType: params.actionType as CardVaultV3ActionType,
        cardId: params.cardId,
        cardUid: params.cardUid,
        payloadDigestBase64: payloadDigestCanonical,
        maskedCard: params.maskedCard,
        actionLabel: params.actionLabel,
      });

      try {
        secretU = await this.phoneApproval.awaitSecret(request.requestId);
      } catch (err) {
        return { ok: false, result: this.phoneErrorToVaultResult(err, failActionType, failCardId) };
      }

      if (requestGeneration !== this.lifecycleGeneration || this.nowMs() >= request.expiresAt) {
        return { ok: false, result: this.fail('REQUEST_EXPIRED', failActionType, failCardId) };
      }

      const loadedDeviceKey = this.deviceKeyStore.loadDeviceKey({
        expectedVaultId: configRow.vaultId,
        expectedDeviceKeyId: configRow.deviceKeyId,
      });
      deviceRootKey = loadedDeviceKey.deviceRootKey;

      const protectorRecord = JSON.parse(protectorRow.envelopeJson) as PhoneRootProtectorV3Record;
      const expectedContext = {
        protocolVersion: PHONE_V3_PROTOCOL_VERSION,
        profile: CARD_VAULT_PHONE_V3_PROFILE,
        vaultId: configRow.vaultId,
        keyId: configRow.keyId,
        protectorId: protectorRow.protectorId,
        deviceId: protectorRow.deviceId,
        deviceKeyId: protectorRow.deviceKeyId,
        protectorGeneration: protectorRow.protectorGeneration,
      };

      const vaultRootKey = unwrapPhoneRootProtectorV3({
        protector: protectorRecord,
        phoneSecret: secretU,
        deviceRootKey,
        expectedContext,
      });
      unlockedRootState.key = vaultRootKey;

      if (policyRow.canaryRecordJson) {
        verifyCanaryRecord({
          vaultRootKey,
          record: JSON.parse(policyRow.canaryRecordJson),
          expectedVaultId: configRow.vaultId,
          expectedKeyId: configRow.keyId,
        });
      }

      deviceWrapKey = deriveDeviceWrapKey(deviceRootKey, configRow.vaultId, configRow.deviceKeyId);
      deviceAuthKey = deriveDeviceAuthKey(deviceRootKey, configRow.vaultId, configRow.deviceKeyId);

      this.db.touchCardVaultPhoneDevice(activeDevice.deviceId);

      return {
        ok: true,
        vaultId: configRow.vaultId,
        keyId: configRow.keyId,
        deviceKeyId: configRow.deviceKeyId,
        vaultRootKey: Buffer.from(vaultRootKey),
        deviceWrapKey: Buffer.from(deviceWrapKey),
        deviceAuthKey: Buffer.from(deviceAuthKey),
        credentialId: activeDevice.deviceId,
        protectorId: protectorRow.protectorId,
      };
    } catch (err) {
      if (err instanceof PhoneDomainError) return { ok: false, result: this.phoneErrorToVaultResult(err, failActionType, failCardId) };
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INTEGRITY_FAILED';
      const customMsg = err instanceof Error ? err.message.replace(`${code}: `, '') : undefined;
      return { ok: false, result: this.fail(code, failActionType, failCardId, customMsg) };
    } finally {
      zeroizeBuffer(unlockedRootState.key);
      zeroizeBuffer(secretU);
      zeroizeBuffer(deviceRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
    }
  }

  private verifyVaultRootKeyForAction(params: {
    actionType: string;
    cardId: number | null;
    cardUid: string;
    payloadDigestBase64: string;
    preferredCredentialId?: string;
    maskedCard: string;
    actionLabel: string;
  }): Promise<
    | {
        ok: true;
        vaultId: string;
        keyId: string;
        deviceKeyId: string;
        vaultRootKey: Buffer;
        deviceWrapKey: Buffer;
        deviceAuthKey: Buffer;
        credentialId: string;
        protectorId: string;
      }
    | { ok: false; result: CardVaultResult<never> }
  > {
    if (this.getVaultMode() === 'V3_PHONE_APPROVAL') {
      return this.unlockVaultRootKeyWithPhone({
        actionType: params.actionType,
        cardId: params.cardId,
        cardUid: params.cardUid,
        payloadDigestBase64: params.payloadDigestBase64,
        maskedCard: params.maskedCard,
        actionLabel: params.actionLabel,
      });
    }
    return this.verifyPasskeyAssertionAndUnwrapKey({
      actionType: params.actionType,
      cardId: params.cardId,
      cardUid: params.cardUid,
      payloadDigestBase64: params.payloadDigestBase64,
      preferredCredentialId: params.preferredCredentialId,
    });
  }

  public async storeCardNumber(input: StoreCardSecretInput): Promise<CardVaultResult<StoreCardSecretResult>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_STORE_PAN', input.cardId);
    }
    this.activeOperationLock = true;
    let vaultRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;
    let panFieldKey: Buffer | null = null;
    let noteFieldKey: Buffer | null = null;

    try {
      const card = this.db.getCardById(input.cardId);
      if (!card || !card.card_uid || card.card_uid !== input.cardUid) {
        return this.fail('VALIDATION_ERROR', 'VAULT_STORE_PAN', input.cardId, 'Không tìm thấy thẻ hoặc định danh thẻ (cardUid) không khớp.');
      }

      const panValidation = validateAndNormalizePan(input.fullPan, card.bin_6, card.card_last4);
      if (!panValidation.valid) {
        return this.fail('VALIDATION_ERROR', 'VAULT_STORE_PAN', input.cardId, panValidation.error);
      }

      if (input.secretNote && input.secretNote.length > 4000) {
        return this.fail('VALIDATION_ERROR', 'VAULT_STORE_PAN', input.cardId, 'Ghi chú bảo mật vượt quá độ dài cho phép (4000 ký tự).');
      }

      const trimmedNote = input.secretNote?.trim() ?? '';
      const payloadDigestBase64 = crypto
        .createHash('sha256')
        .update(`${card.card_uid}|${panValidation.normalizedPan}|${trimmedNote}`, 'utf8')
        .digest('base64');

      if (this.getVaultMode() !== 'V3_PHONE_APPROVAL' && !this.db.getCardVaultPolicyRow()?.recoveryVerifiedAt) {
        return this.fail('RECOVERY_NOT_VERIFIED', 'VAULT_STORE_PAN');
      }

      const verified = await this.verifyVaultRootKeyForAction({
        preferredCredentialId: input.credentialId,
        actionType: 'VAULT_STORE_PAN',
        cardId: input.cardId,
        cardUid: card.card_uid,
        payloadDigestBase64,
        maskedCard: `${card.bin_6} •••••• ${card.card_last4}`,
        actionLabel: 'Lưu số thẻ đầy đủ',
      });
      if (!verified.ok) {
        return verified.result;
      }

      vaultRootKey = verified.vaultRootKey;
      deviceWrapKey = verified.deviceWrapKey;
      deviceAuthKey = verified.deviceAuthKey;

      const existingSecret = this.db.getCardVaultSecretRow(card.card_uid);
      const nextRecordVersion = (existingSecret?.recordVersion ?? 0) + 1;

      panFieldKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, card.card_uid, 'pan', verified.keyId);
      const encryptedPanRecord = encryptCardSecretRecord({
        fieldKey: panFieldKey,
        plaintext: panValidation.normalizedPan,
        vaultId: verified.vaultId,
        cardUid: card.card_uid,
        purpose: 'pan',
        keyId: verified.keyId,
        recordVersion: nextRecordVersion,
      });

      let noteRecordJson: string | null = null;
      if (trimmedNote.length > 0) {
        noteFieldKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, card.card_uid, 'secret_note', verified.keyId);
        const encryptedNoteRecord = encryptCardSecretRecord({
          fieldKey: noteFieldKey,
          plaintext: trimmedNote,
          vaultId: verified.vaultId,
          cardUid: card.card_uid,
          purpose: 'secret_note',
          keyId: verified.keyId,
          recordVersion: nextRecordVersion,
        });
        noteRecordJson = JSON.stringify(encryptedNoteRecord);
      }

      try {
        this.db.upsertCardVaultSecretTransaction({
          cardId: card.id,
          cardUid: card.card_uid,
          keyId: verified.keyId,
          recordVersion: nextRecordVersion,
          panRecordJson: JSON.stringify(encryptedPanRecord),
          noteRecordJson,
        });
      } catch {
        return this.fail('PERSISTENCE_FAILED', 'VAULT_STORE_PAN', input.cardId);
      }

      const policyAfter = this.db.getCardVaultPolicyRow();
      this.db.addVaultAuditEvent({
        actionType: 'VAULT_STORE_PAN',
        cardId: card.id,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          cardId: card.id,
          cardUid: card.card_uid,
          hasFullNumber: true,
          hasSecretNote: noteRecordJson !== null,
          updatedAt: new Date(this.nowMs()).toISOString(),
          unbackedSecretChangesCount: policyAfter?.unbackedSecretChangesCount ?? 0,
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INTEGRITY_FAILED';
      return this.fail(code, 'VAULT_STORE_PAN', input.cardId);
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      zeroizeBuffer(panFieldKey);
      zeroizeBuffer(noteFieldKey);
      this.activeOperationLock = false;
    }
  }

  public async createCardWithOptionalSecret(
    input: CreateCardWithSecretInput
  ): Promise<CardVaultResult<{ cardId: number; cardUid: string; hasFullNumber: boolean }>> {
    const hasSecretInput = Boolean(input.fullPan && input.fullPan.trim().length > 0);
    if (!hasSecretInput) {
      try {
        const cardId = this.db.createCard({
          alias: input.alias,
          bin_6: input.bin_6,
          card_last4: input.card_last4,
          bank_name: input.bank_name,
          card_type: input.card_type,
          funding_type: input.funding_type,
          expiry_month_year: input.expiry_month_year,
          notes: input.notes,
        });
        const card = this.db.getCardById(cardId);
        return {
          success: true,
          data: {
            cardId,
            cardUid: card?.card_uid ?? '',
            hasFullNumber: false,
          },
        };
      } catch (err) {
        return this.fail('VALIDATION_ERROR', 'CREATE_CARD', null, err instanceof Error ? err.message : undefined);
      }
    }

    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_CREATE_CARD_WITH_PAN');
    }
    this.activeOperationLock = true;
    let vaultRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;
    let panFieldKey: Buffer | null = null;
    let noteFieldKey: Buffer | null = null;

    try {
      if (containsPanOrCvvPattern(input.alias) || containsPanOrCvvPattern(input.notes)) {
        return this.fail(
          'VALIDATION_ERROR',
          'VAULT_CREATE_CARD_WITH_PAN',
          null,
          'Không được dán số thẻ đầy đủ (PAN) hoặc chuỗi thẻ/CVV vào nhãn gợi nhớ hay ghi chú công khai.'
        );
      }
      const cleanBin = input.bin_6.trim().replace(/\D/g, '').slice(0, 6);
      const cleanLast4 = input.card_last4.trim().replace(/\D/g, '').slice(-4);
      const panCheck = validateAndNormalizePan(input.fullPan ?? '', cleanBin, cleanLast4);
      if (!panCheck.valid) {
        return this.fail('VALIDATION_ERROR', 'VAULT_CREATE_CARD_WITH_PAN', null, panCheck.error);
      }
      if (input.secretNote && input.secretNote.length > 4000) {
        return this.fail('VALIDATION_ERROR', 'VAULT_CREATE_CARD_WITH_PAN', null, 'Ghi chú bảo mật vượt quá độ dài cho phép (4000 ký tự).');
      }

      // Bind the new card identity and payload before inserting anything into SQLite.
      const candidateCardUid = crypto.randomUUID();
      const trimmedNote = input.secretNote?.trim() ?? '';
      const payloadDigestBase64 = crypto
        .createHash('sha256')
        .update(`${candidateCardUid}|${panCheck.normalizedPan}|${trimmedNote}`, 'utf8')
        .digest('base64');

      if (this.getVaultMode() !== 'V3_PHONE_APPROVAL' && !this.db.getCardVaultPolicyRow()?.recoveryVerifiedAt) {
        return this.fail('RECOVERY_NOT_VERIFIED', 'VAULT_STORE_PAN');
      }

      const verified = await this.verifyVaultRootKeyForAction({
        preferredCredentialId: input.credentialId,
        actionType: 'VAULT_CREATE_CARD',
        cardId: null,
        cardUid: candidateCardUid,
        payloadDigestBase64,
        maskedCard: `${cleanBin} •••••• ${cleanLast4}`,
        actionLabel: 'Tạo thẻ mới kèm số thẻ',
      });
      if (!verified.ok) {
        return verified.result;
      }

      vaultRootKey = verified.vaultRootKey;
      deviceWrapKey = verified.deviceWrapKey;
      deviceAuthKey = verified.deviceAuthKey;

      const recordVersion = 1;
      panFieldKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, candidateCardUid, 'pan', verified.keyId);
      const encryptedPanRecord = encryptCardSecretRecord({
        fieldKey: panFieldKey,
        plaintext: panCheck.normalizedPan,
        vaultId: verified.vaultId,
        cardUid: candidateCardUid,
        purpose: 'pan',
        keyId: verified.keyId,
        recordVersion,
      });

      let noteRecordJson: string | null = null;
      if (trimmedNote.length > 0) {
        noteFieldKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, candidateCardUid, 'secret_note', verified.keyId);
        const encryptedNoteRecord = encryptCardSecretRecord({
          fieldKey: noteFieldKey,
          plaintext: trimmedNote,
          vaultId: verified.vaultId,
          cardUid: candidateCardUid,
          purpose: 'secret_note',
          keyId: verified.keyId,
          recordVersion,
        });
        noteRecordJson = JSON.stringify(encryptedNoteRecord);
      }

      let cardId: number;
      try {
        cardId = this.db.createCardWithSecretTransaction({
          cardUid: candidateCardUid,
          alias: input.alias,
          bin6: cleanBin,
          cardLast4: cleanLast4,
          bankName: input.bank_name,
          cardType: input.card_type,
          fundingType: input.funding_type,
          expiryMonthYear: input.expiry_month_year,
          notes: input.notes,
          keyId: verified.keyId,
          recordVersion,
          panRecordJson: JSON.stringify(encryptedPanRecord),
          noteRecordJson,
        });
      } catch {
        return this.fail('PERSISTENCE_FAILED', 'VAULT_CREATE_CARD_WITH_PAN');
      }

      this.db.addVaultAuditEvent({
        actionType: 'VAULT_STORE_PAN',
        cardId,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          cardId,
          cardUid: candidateCardUid,
          hasFullNumber: true,
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INTEGRITY_FAILED';
      return this.fail(code, 'VAULT_CREATE_CARD_WITH_PAN');
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      zeroizeBuffer(panFieldKey);
      zeroizeBuffer(noteFieldKey);
      this.activeOperationLock = false;
    }
  }

  public async revealCardNumber(input: RevealCardNumberInput): Promise<CardVaultResult<RevealCardNumberResult>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_REVEAL_PAN', input.cardId);
    }
    this.activeOperationLock = true;
    const startGen = this.lifecycleGeneration;
    let vaultRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;
    let panFieldKey: Buffer | null = null;
    let noteFieldKey: Buffer | null = null;

    try {
      const card = this.db.getCardById(input.cardId);
      if (!card || !card.card_uid || card.card_uid !== input.cardUid) {
        return this.fail('VALIDATION_ERROR', 'VAULT_REVEAL_PAN', input.cardId, 'Không tìm thấy thẻ hoặc định danh thẻ không khớp.');
      }

      const secretRow = this.db.getCardVaultSecretRow(card.card_uid);
      if (!secretRow || !secretRow.panRecordJson) {
        return this.fail('MISSING_FULL_NUMBER', 'VAULT_REVEAL_PAN', input.cardId);
      }

      const payloadDigestBase64 = crypto
        .createHash('sha256')
        .update(`REVEAL|${card.card_uid}|${secretRow.recordVersion}`, 'utf8')
        .digest('base64');

      const verified = await this.verifyVaultRootKeyForAction({
        preferredCredentialId: input.credentialId,
        actionType: 'VAULT_REVEAL_PAN',
        cardId: input.cardId,
        cardUid: card.card_uid,
        payloadDigestBase64,
        maskedCard: `${card.bin_6} •••••• ${card.card_last4}`,
        actionLabel: 'Xem số thẻ đầy đủ',
      });
      if (!verified.ok) {
        return verified.result;
      }

      vaultRootKey = verified.vaultRootKey;
      deviceWrapKey = verified.deviceWrapKey;
      deviceAuthKey = verified.deviceAuthKey;

      if (this.lifecycleGeneration !== startGen) {
        return this.fail('REQUEST_EXPIRED', 'VAULT_REVEAL_PAN', input.cardId);
      }

      panFieldKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, card.card_uid, 'pan', secretRow.keyId);
      const decryptedPan = decryptCardSecretRecord({
        fieldKey: panFieldKey,
        record: JSON.parse(secretRow.panRecordJson),
        expectedVaultId: verified.vaultId,
        expectedCardUid: card.card_uid,
        expectedPurpose: 'pan',
        expectedKeyId: secretRow.keyId,
        expectedRecordVersion: secretRow.recordVersion,
      });

      const panCheck = validateAndNormalizePan(decryptedPan, card.bin_6, card.card_last4);
      if (!panCheck.valid) {
        return this.fail('INTEGRITY_FAILED', 'VAULT_REVEAL_PAN', input.cardId);
      }

      let decryptedNote: string | null = null;
      if (secretRow.noteRecordJson) {
        noteFieldKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, card.card_uid, 'secret_note', secretRow.keyId);
        decryptedNote = decryptCardSecretRecord({
          fieldKey: noteFieldKey,
          record: JSON.parse(secretRow.noteRecordJson),
          expectedVaultId: verified.vaultId,
          expectedCardUid: card.card_uid,
          expectedPurpose: 'secret_note',
          expectedKeyId: secretRow.keyId,
          expectedRecordVersion: secretRow.recordVersion,
        });
      }

      if (this.lifecycleGeneration !== startGen) {
        return this.fail('REQUEST_EXPIRED', 'VAULT_REVEAL_PAN', input.cardId);
      }

      const expiresAt = new Date(this.nowMs() + REVEAL_TTL_SECONDS * 1000).toISOString();
      this.db.addVaultAuditEvent({
        actionType: 'VAULT_REVEAL_PAN',
        cardId: card.id,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          cardId: card.id,
          cardUid: card.card_uid,
          fullPan: decryptedPan,
          secretNote: decryptedNote,
          expiresAt,
          ttlSeconds: REVEAL_TTL_SECONDS,
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INTEGRITY_FAILED';
      return this.fail(code, 'VAULT_REVEAL_PAN', input.cardId);
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      zeroizeBuffer(panFieldKey);
      zeroizeBuffer(noteFieldKey);
      this.activeOperationLock = false;
    }
  }

  public async copyCardNumber(input: CopyCardNumberInput): Promise<CardVaultResult<CopyCardNumberResult>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_COPY_PAN', input.cardId);
    }
    this.activeOperationLock = true;
    const startGen = this.lifecycleGeneration;
    let vaultRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;
    let panFieldKey: Buffer | null = null;

    try {
      const card = this.db.getCardById(input.cardId);
      if (!card || !card.card_uid || card.card_uid !== input.cardUid) {
        return this.fail('VALIDATION_ERROR', 'VAULT_COPY_PAN', input.cardId, 'Không tìm thấy thẻ hoặc định danh thẻ không khớp.');
      }

      const secretRow = this.db.getCardVaultSecretRow(card.card_uid);
      if (!secretRow || !secretRow.panRecordJson) {
        return this.fail('MISSING_FULL_NUMBER', 'VAULT_COPY_PAN', input.cardId);
      }

      const payloadDigestBase64 = crypto
        .createHash('sha256')
        .update(`COPY|${card.card_uid}|${secretRow.recordVersion}`, 'utf8')
        .digest('base64');

      const verified = await this.verifyVaultRootKeyForAction({
        preferredCredentialId: input.credentialId,
        actionType: 'VAULT_COPY_PAN',
        cardId: input.cardId,
        cardUid: card.card_uid,
        payloadDigestBase64,
        maskedCard: `${card.bin_6} •••••• ${card.card_last4}`,
        actionLabel: 'Sao chép số thẻ',
      });
      if (!verified.ok) {
        return verified.result;
      }

      vaultRootKey = verified.vaultRootKey;
      deviceWrapKey = verified.deviceWrapKey;
      deviceAuthKey = verified.deviceAuthKey;

      if (this.lifecycleGeneration !== startGen) {
        return this.fail('REQUEST_EXPIRED', 'VAULT_COPY_PAN', input.cardId);
      }

      panFieldKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, card.card_uid, 'pan', secretRow.keyId);
      const decryptedPan = decryptCardSecretRecord({
        fieldKey: panFieldKey,
        record: JSON.parse(secretRow.panRecordJson),
        expectedVaultId: verified.vaultId,
        expectedCardUid: card.card_uid,
        expectedPurpose: 'pan',
        expectedKeyId: secretRow.keyId,
        expectedRecordVersion: secretRow.recordVersion,
      });

      const panCheck = validateAndNormalizePan(decryptedPan, card.bin_6, card.card_last4);
      if (!panCheck.valid) {
        return this.fail('INTEGRITY_FAILED', 'VAULT_COPY_PAN', input.cardId);
      }

      if (this.lifecycleGeneration !== startGen) {
        return this.fail('REQUEST_EXPIRED', 'VAULT_COPY_PAN', input.cardId);
      }

      const clipReceipt = this.clipboardAdapter.writeProtectedPan(decryptedPan, CARD_VAULT_CLIPBOARD_TTL_SECONDS);

      this.db.addVaultAuditEvent({
        actionType: 'VAULT_COPY_PAN',
        cardId: card.id,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          copied: true,
          cardId: card.id,
          cardUid: card.card_uid,
          clearsAt: clipReceipt.clearsAt,
          ttlSeconds: clipReceipt.ttlSeconds,
          requestId: clipReceipt.requestId,
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INTEGRITY_FAILED';
      return this.fail(code, 'VAULT_COPY_PAN', input.cardId);
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      zeroizeBuffer(panFieldKey);
      this.activeOperationLock = false;
    }
  }

  public async deleteProtectedCard(input: DeleteProtectedCardInput): Promise<CardVaultResult<{ deleted: true }>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_DELETE_CARD', input.cardId);
    }
    this.activeOperationLock = true;
    let vaultRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;

    try {
      const card = this.db.getCardById(input.cardId);
      if (!card || !card.card_uid || card.card_uid !== input.cardUid) {
        return this.fail('VALIDATION_ERROR', 'VAULT_DELETE_CARD', input.cardId, 'Không tìm thấy thẻ hoặc định danh thẻ không khớp.');
      }

      const payloadDigestBase64 = crypto
        .createHash('sha256')
        .update(`DELETE|${card.card_uid}`, 'utf8')
        .digest('base64');

      const verified = await this.verifyVaultRootKeyForAction({
        preferredCredentialId: input.credentialId,
        actionType: 'VAULT_DELETE_CARD',
        cardId: input.cardId,
        cardUid: card.card_uid,
        payloadDigestBase64,
        maskedCard: `${card.bin_6} •••••• ${card.card_last4}`,
        actionLabel: 'Xóa thẻ khỏi kho bảo vệ',
      });
      if (!verified.ok) {
        return verified.result;
      }

      vaultRootKey = verified.vaultRootKey;
      deviceWrapKey = verified.deviceWrapKey;
      deviceAuthKey = verified.deviceAuthKey;

      try {
        this.db.deleteProtectedCardTransaction({
          cardId: card.id,
          cardUid: card.card_uid,
        });
      } catch {
        return this.fail('PERSISTENCE_FAILED', 'VAULT_DELETE_CARD', input.cardId);
      }

      return { success: true, data: { deleted: true } };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INTEGRITY_FAILED';
      return this.fail(code, 'VAULT_DELETE_CARD', input.cardId);
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      this.activeOperationLock = false;
    }
  }

  // ==================== V2 PASSKEY ENROLLMENT & PRF PROBE ====================

  /**
   * Enrolls a Passkey (iPhone Face ID / Windows Hello) and immediately runs a mandatory PRF Assertion Probe
   * to verify the authenticator produces a deterministic 32-byte PRF output before persisting the protector!
   */
  private async probeEnrollmentPrf(
    credential: Awaited<ReturnType<CardVaultPasskeyAdapter['makeCredential']>>,
    vaultId: string,
    prfSalt32: Buffer,
    generation: number
  ) {
    const challengeBytes = computeActionBindingChallenge({
      challengeNonce32: crypto.randomBytes(32), vaultId, cardUid: 'VAULT_PRF_PROBE',
      actionType: 'VAULT_ENROLL_PASSKEY_PROBE', payloadDigestBase64: prfSalt32.toString('base64'), credentialPolicyGeneration: 1,
    });
    const cancellationId = this.passkeyAdapter.allocateCancellationId();
    this.activeCancellationId = cancellationId;
    this.ceremonyState = 'AwaitingNative';
    try {
      const assertion = await this.passkeyAdapter.getAssertion({ rpId: DEFAULT_RP_ID, challengeBytes, allowCredentialIds: [credential.credentialIdBase64], prfSalt32 }, cancellationId);
      try {
        if (generation !== this.lifecycleGeneration || this.ceremonyState !== 'AwaitingNative') {
          throw new VaultCryptoDomainError('REQUEST_EXPIRED', 'Passkey enrollment expired.');
        }
        const auth = parseAndVerifyAuthenticatorData({ authenticatorData: assertion.authenticatorData, expectedRpId: DEFAULT_RP_ID });
        if (assertion.credentialIdBase64 !== credential.credentialIdBase64 || auth.signCount !== assertion.signCount ||
            (credential.signCount > 0 && auth.signCount > 0 && auth.signCount <= credential.signCount) ||
            !verifyWebAuthnAssertionSignature({ cosePublicKeyBase64: credential.cosePublicKeyBase64, authenticatorData: assertion.authenticatorData,
              clientDataBytes: buildWebAuthnClientDataJson({ type: 'webauthn.get', challengeBytes }), signature: assertion.signature })) {
          throw new VaultCryptoDomainError('INVALID_PROOF', 'Passkey enrollment probe is invalid.');
        }
        return assertion;
      } catch (error) {
        zeroizeBuffer(assertion.prfOutput32);
        throw error;
      }
    } finally {
      this.activeCancellationId = null;
    }
  }

  private async registerPasskeyProtector(
    verified: { vaultId: string; keyId: string; deviceKeyId: string; vaultRootKey: Buffer; deviceWrapKey: Buffer },
    label: string,
    startGen: number
  ) {
    const { vaultRootKey, deviceWrapKey } = verified;
    let prfSalt32: Buffer | null = null;
    let prfOutput32: Buffer | null = null;
    let credentialWrapKey: Buffer | null = null;
    try {
      const existingCreds = this.db.getCardVaultCredentials(verified.vaultId).filter((c) => c.status === 'ACTIVE');
      const enrollChallenge = crypto.randomBytes(32);
      const userId = Buffer.from(verified.vaultId.replace(/-/g, ''), 'hex');

      // Step 1: MakeCredential (AwaitingNative)
      const makeCancelId = this.passkeyAdapter.allocateCancellationId();
      this.activeCancellationId = makeCancelId;
      this.ceremonyState = 'AwaitingNative';

      let createdCred: Awaited<ReturnType<CardVaultPasskeyAdapter['makeCredential']>>;
      try {
        createdCred = await this.passkeyAdapter.makeCredential(
          {
            rpId: DEFAULT_RP_ID,
            rpName: DEFAULT_RP_NAME,
            userId: userId.byteLength > 0 ? userId : Buffer.from(verified.vaultId, 'utf8'),
            userName: `anca-vault-${verified.vaultId.slice(0, 8)}`,
            userDisplayName: `Anca Card Vault (${label})`,
            challengeBytes: enrollChallenge,
            excludeCredentialIds: existingCreds.map((c) => c.credentialId),
          },
          makeCancelId
        );
      } finally {
        this.activeCancellationId = null;
      }

      if (this.lifecycleGeneration !== startGen || this.ceremonyState !== 'AwaitingNative') {
        this.ceremonyState = 'Idle';
        throw new VaultCryptoDomainError('REQUEST_EXPIRED', 'Passkey enrollment expired.');
      }

      // Two fresh signed challenges must produce the same PRF key for this fixed salt.
      prfSalt32 = generatePrfSalt32();
      const probe = await this.probeEnrollmentPrf(createdCred, verified.vaultId, prfSalt32, startGen);
      prfOutput32 = probe.prfOutput32;
      const repeat = await this.probeEnrollmentPrf({ ...createdCred, signCount: probe.signCount }, verified.vaultId, prfSalt32, startGen);
      try {
        if (prfOutput32.byteLength !== 32 || repeat.prfOutput32.byteLength !== 32 || !crypto.timingSafeEqual(prfOutput32, repeat.prfOutput32)) {
          throw new VaultCryptoDomainError('PASSKEY_PRF_UNAVAILABLE', 'Passkey PRF output is not stable.');
        }
      } finally {
        zeroizeBuffer(repeat.prfOutput32);
      }
      this.ceremonyState = 'Verifying';
      const protectorId = crypto.randomUUID();
      const policyRow = this.db.getCardVaultPolicyRow();
      const protectorGeneration = policyRow?.protectorGeneration ?? 1;

      credentialWrapKey = deriveCredentialWrapKey({
        prfOutput32,
        vaultId: verified.vaultId,
        credentialId: createdCred.credentialIdBase64,
        protectorId,
        prfInputMode: 'PRF_OR_HMAC_SECRET_V2',
      });

      const protectorEnvelope = wrapVaultRootKeyWithPasskey({
        vaultRootKey,
        credentialWrapKey,
        deviceWrapKey,
        vaultId: verified.vaultId,
        keyId: verified.keyId,
        protectorId,
        credentialId: createdCred.credentialIdBase64,
        deviceKeyId: verified.deviceKeyId,
        prfSalt32,
        prfInputMode: 'PRF_OR_HMAC_SECRET_V2',
        protectorGeneration,
      });

      // Self-verify unwrap before saving
      const selfUnwrapped = unwrapVaultRootKeyWithPasskey({
        envelope: protectorEnvelope,
        credentialWrapKey,
        deviceWrapKey,
        expectedVaultId: verified.vaultId,
        expectedKeyId: verified.keyId,
        expectedProtectorId: protectorId,
        expectedCredentialId: createdCred.credentialIdBase64,
        expectedDeviceKeyId: verified.deviceKeyId,
        expectedProtectorGeneration: protectorGeneration,
      });
      zeroizeBuffer(selfUnwrapped);

      const canaryRecord = encryptCanaryRecord({
        vaultRootKey,
        vaultId: verified.vaultId,
        keyId: verified.keyId,
      });

      this.ceremonyState = 'Executing';
      const finalSignCount = Math.max(createdCred.signCount, repeat.signCount);
      return {
        vaultId: verified.vaultId,
        credentialId: createdCred.credentialIdBase64,
        label,
        rpId: DEFAULT_RP_ID,
        cosePublicKeyBase64: createdCred.cosePublicKeyBase64,
        signCount: finalSignCount,
        transports: createdCred.transports,
        prfSupported: true,
        protectorId,
        keyId: verified.keyId,
        deviceKeyId: verified.deviceKeyId,
        prfSaltBase64: prfSalt32.toString('base64'),
        protectorGeneration,
        envelopeJson: JSON.stringify(protectorEnvelope),
        canaryRecordJson: JSON.stringify(canaryRecord),
      };
    } finally {
      zeroizeBuffer(prfSalt32);
      zeroizeBuffer(prfOutput32);
      zeroizeBuffer(credentialWrapKey);
    }
  }

  public async enrollPasskeyCredential(input: EnrollPasskeyInput): Promise<CardVaultResult<EnrollPasskeyResult>> {
    if (this.activeOperationLock) return this.fail('CONCURRENT_REQUEST', 'VAULT_ENROLL_PASSKEY');
    this.activeOperationLock = true;
    const startGen = this.lifecycleGeneration;
    let vaultRootKey: Buffer | null = null;
    let deviceRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;
    let orphanDevice: { vaultId: string; deviceKeyId: string } | null = null;
    try {
      const label = input.label.trim();
      if (label.length < 2 || label.length > 100) return this.fail('VALIDATION_ERROR', 'VAULT_ENROLL_PASSKEY');
      const cap = this.passkeyAdapter.getCapabilityReport();
      if (!cap.available || !cap.prfSupported) return this.fail('PASSKEY_NOT_SUPPORTED', 'VAULT_ENROLL_PASSKEY', null, cap.detailMessage);
      if (!this.deviceKeyStore.isEncryptionAvailable()) return this.fail('DEVICE_KEY_UNAVAILABLE', 'VAULT_ENROLL_PASSKEY');
      const existing = this.db.getCardVaultConfigRow();
      const vaultId = existing?.vaultId ?? crypto.randomUUID();
      const keyId = existing?.keyId ?? crypto.randomUUID();
      const deviceKeyId = existing?.deviceKeyId ?? crypto.randomUUID();
      if (existing) {
        const proof = await this.verifyPasskeyAssertionAndUnwrapKey({
          preferredCredentialId: input.existingCredentialId, actionType: 'VAULT_ENROLL_PASSKEY', cardId: null,
          cardUid: 'VAULT_ENROLL_PASSKEY', payloadDigestBase64: crypto.createHash('sha256').update(label).digest('base64'),

        });
        if (!proof.ok) return proof.result;
        vaultRootKey = proof.vaultRootKey;
        deviceWrapKey = proof.deviceWrapKey;
        deviceAuthKey = proof.deviceAuthKey;
      } else {
        if (this.db.getCardVaultAuthRow() || this.db.hasCardVaultSecrets()) return this.fail('INTEGRITY_FAILED', 'VAULT_ENROLL_PASSKEY');
        vaultRootKey = generateVaultRootKey();
        deviceRootKey = generateDeviceRootKey();
        deviceWrapKey = deriveDeviceWrapKey(deviceRootKey, vaultId, deviceKeyId);
        deviceAuthKey = deriveDeviceAuthKey(deviceRootKey, vaultId, deviceKeyId);
      }
      const credential = await this.registerPasskeyProtector({ vaultId, keyId, deviceKeyId, vaultRootKey, deviceWrapKey }, label, startGen);
      if (existing) {
        this.db.savePasskeyCredentialAndProtectorTransaction(credential);
      } else {
        this.deviceKeyStore.createDeviceKeyFile({ vaultId, deviceKeyId, deviceRootKey: deviceRootKey ?? Buffer.alloc(0) });
        orphanDevice = { vaultId, deviceKeyId };
        this.db.installPasskeyVaultTransaction({
          vaultId, cryptoVersion: VAULT_CRYPTO_VERSION, keyId, deviceKeyId, mode: 'V2_PASSKEY',
          configEnvelopeJson: JSON.stringify({ mode: 'V2_PASSKEY' }),
          authEnvelopeJson: JSON.stringify(encryptAuthStateEnvelope({ deviceAuthKey, state: { failedAttempts: 0, lockedUntil: null }, vaultId, deviceKeyId })),
          canaryRecordJson: credential.canaryRecordJson,
          recoveryContainerId: null, recoveryFilePath: null, recoveryVerifiedAt: null, dataGeneration: 1,
          credential: { ...credential, protectorEnvelopeJson: credential.envelopeJson }, secrets: [],
        });
        orphanDevice = null;
      }
      const status = this.getStatus();
      const summary = status.credentials?.find((item) => item.credentialId === credential.credentialId);
      if (!summary) return this.fail('INTEGRITY_FAILED', 'VAULT_ENROLL_PASSKEY');
      return { success: true, data: { vaultId, credential: summary, status } };
    } catch (err) {
      return this.fail(err instanceof VaultCryptoDomainError ? err.code : 'PERSISTENCE_FAILED', 'VAULT_ENROLL_PASSKEY');
    } finally {
      if (orphanDevice) this.deviceKeyStore.removeOrphanDeviceKeyFile(orphanDevice.vaultId, orphanDevice.deviceKeyId);
      zeroizeBuffer(vaultRootKey); zeroizeBuffer(deviceRootKey); zeroizeBuffer(deviceWrapKey); zeroizeBuffer(deviceAuthKey);
      this.ceremonyState = 'Idle'; this.activeOperationLock = false;
    }
  }

  // ==================== PORTABLE RECOVERY CONTAINER (EXPORT & READ-BACK VERIFICATION) ====================

  public async createPortableRecoveryContainerFile(
    input: CreatePortableRecoveryContainerInput
  ): Promise<CardVaultResult<CreatePortableRecoveryContainerResult>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_CREATE_RECOVERY_CONTAINER');
    }
    this.activeOperationLock = true;
    const startGen = this.lifecycleGeneration;
    let vaultRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;
    let rawRecoveryKey32: Buffer | null = null;

    try {
      const pwCheck = validateRecoveryPassphrasePolicy(input.recoveryPassphrase);
      if (!pwCheck.valid) {
        return this.fail(
          'VALIDATION_ERROR',
          'VAULT_CREATE_RECOVERY_CONTAINER',
          null,
          'Cụm mật khẩu khôi phục (Recovery Passphrase) phải có ít nhất 15 ký tự.'
        );
      }

      const verified = await this.verifyPasskeyAssertionAndUnwrapKey({

        preferredCredentialId: input.credentialId,
        actionType: 'VAULT_CREATE_RECOVERY_CONTAINER',
        cardId: null,
        cardUid: 'VAULT_RECOVERY_EXPORT',
        payloadDigestBase64: crypto.createHash('sha256').update('CREATE_RECOVERY_CONTAINER', 'utf8').digest('base64'),

      });
      if (!verified.ok) {
        return verified.result;
      }

      vaultRootKey = verified.vaultRootKey;
      deviceWrapKey = verified.deviceWrapKey;
      deviceAuthKey = verified.deviceAuthKey;

      const policyRow = this.db.getCardVaultPolicyRow();
      const dataGeneration = policyRow?.dataGeneration ?? 1;
      const allSecrets = this.db.getAllCardVaultSecrets();
      const snapshots: PortableRecoverySecretSnapshotItem[] = [];

      for (const sec of allSecrets) {
        const card = this.db.getCardByUid(sec.cardUid);
        if (!card) continue;
        // Verify each secret is decryptable under current VaultRootKey before packaging
        const panKey = deriveCardFieldKey(vaultRootKey, verified.vaultId, sec.cardUid, 'pan', sec.keyId);
        try {
          decryptCardSecretRecord({
            fieldKey: panKey,
            record: JSON.parse(sec.panRecordJson),
            expectedVaultId: verified.vaultId,
            expectedCardUid: sec.cardUid,
            expectedPurpose: 'pan',
            expectedKeyId: sec.keyId,
            expectedRecordVersion: sec.recordVersion,
          });
        } finally {
          zeroizeBuffer(panKey);
        }

        snapshots.push({
          cardUid: sec.cardUid,
          alias: card.alias,
          bin6: card.bin_6,
          last4: card.card_last4,
          bankName: card.bank_name ?? null,
          cardType: card.card_type ?? null,
          fundingType: card.funding_type ?? null,
          expiryMonthYear: card.expiry_month_year ?? null,
          notes: card.notes ?? null,
          keyId: sec.keyId,
          recordVersion: sec.recordVersion,
          panRecordJson: sec.panRecordJson,
          noteRecordJson: sec.noteRecordJson,
        });
      }

      const canaryRecord: EncryptedCanaryRecord = policyRow?.canaryRecordJson
        ? JSON.parse(policyRow.canaryRecordJson)
        : encryptCanaryRecord({
            vaultRootKey,
            vaultId: verified.vaultId,
            keyId: verified.keyId,
          });

      const containerId = crypto.randomUUID();
      const generatedRecovery = generatePortableRecoveryKey32();
      rawRecoveryKey32 = generatedRecovery.rawKey32;
      const createdAt = new Date(this.nowMs()).toISOString();

      const containerEnvelope = await createPortableRecoveryContainer({
        containerId,
        vaultId: verified.vaultId,
        keyId: verified.keyId,
        vaultRootKey,
        canaryRecord,
        dataGeneration,
        secrets: snapshots,
        recoveryPassphrase: input.recoveryPassphrase,
        rawRecoveryKey32,
        createdAt,
        kdfProfile: this.kdfProfile,
      });

      if (startGen !== this.lifecycleGeneration) return this.fail('REQUEST_EXPIRED', 'VAULT_CREATE_RECOVERY_CONTAINER');
      const recoveryDir = path.join(this.recoveryBaseDir, 'vault-recovery');
      if (!fs.existsSync(recoveryDir)) {
        fs.mkdirSync(recoveryDir, { recursive: true });
      }
      const targetPath = input.targetFilePath
        ? path.resolve(input.targetFilePath)
        : path.join(recoveryDir, `anca-vault-${verified.vaultId.slice(0, 8)}-gen${dataGeneration}.anca-vault-recovery`);

      const tempPath = `${targetPath}.tmp-${process.pid}`;
      fs.writeFileSync(tempPath, JSON.stringify(containerEnvelope, null, 2), { mode: 0o600 });
      fs.renameSync(tempPath, targetPath);

      // Update policy row with container path (but recoveryVerifiedAt remains null until user completes read-back verification!)
      this.db.upsertCardVaultPolicyRow({
        vaultId: verified.vaultId,
        mode: policyRow?.mode ?? 'V2_PASSKEY',
        credentialPolicyGeneration: policyRow?.credentialPolicyGeneration ?? 1,
        protectorGeneration: policyRow?.protectorGeneration ?? 1,
        dataGeneration,
        canaryRecordJson: JSON.stringify(canaryRecord),
        recoveryContainerId: containerId,
        recoveryFilePath: targetPath,
        recoveryVerifiedAt: null,
        unbackedSecretChangesCount: policyRow?.unbackedSecretChangesCount ?? 0,
      });

      this.db.addVaultAuditEvent({
        actionType: 'VAULT_CREATE_RECOVERY_CONTAINER',
        cardId: null,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          containerId,
          filePath: targetPath,
          recoveryKeyDisplay: generatedRecovery.displayKey,
          cardCount: snapshots.length,
          dataGeneration,
          createdAt,
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'PERSISTENCE_FAILED';
      const customMsg = err instanceof VaultCryptoDomainError ? err.message.replace(`${code}: `, '') : undefined;
      return this.fail(code, 'VAULT_CREATE_RECOVERY_CONTAINER', null, customMsg);
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      zeroizeBuffer(rawRecoveryKey32);
      this.activeOperationLock = false;
    }
  }

  /**
   * Mandatory recovery read-back gate before storing full card numbers:
   * Reads the recovery container file back from disk and verifies decryption using the user's re-entered
   * `recoveryPassphrase` and `recoveryKeyDisplay` in complete isolation (without DPAPI or Passkey).
   */
  public async verifyPortableRecoveryContainerFromDisk(
    input: VerifyPortableRecoveryContainerInput
  ): Promise<CardVaultResult<VerifyPortableRecoveryContainerResult>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_VERIFY_RECOVERY_CONTAINER');
    }
    this.activeOperationLock = true;
    const startGen = this.lifecycleGeneration;
    let rawRecoveryKey32: Buffer | null = null;
    let decryptedRootKey: Buffer | null = null;

    try {
      const configRow = this.db.getCardVaultConfigRow();
      if (!configRow) {
        return this.fail('VAULT_NOT_CONFIGURED', 'VAULT_VERIFY_RECOVERY_CONTAINER');
      }
      const resolvedPath = path.resolve(input.filePath);
      if (!fs.existsSync(resolvedPath)) {
        return this.fail(
          'VALIDATION_ERROR',
          'VAULT_VERIFY_RECOVERY_CONTAINER',
          null,
          `Không tìm thấy file gói khôi phục tại đường dẫn: ${resolvedPath}`
        );
      }

      rawRecoveryKey32 = parsePortableRecoveryKeyDisplay(input.recoveryKeyDisplay);
      const rawJson = readBoundedRecoveryContainerJson(resolvedPath);

      const verified = await decryptPortableRecoveryContainer({
        container: rawJson,
        recoveryPassphrase: input.recoveryPassphrase,
        rawRecoveryKey32,
        expectedVaultId: configRow.vaultId,
      });
      decryptedRootKey = verified.vaultRootKey;

      if (startGen !== this.lifecycleGeneration) return this.fail('REQUEST_EXPIRED', 'VAULT_VERIFY_RECOVERY_CONTAINER');
      const policyRow = this.db.getCardVaultPolicyRow();
      if (!policyRow || verified.manifest.keyId !== configRow.keyId ||
          verified.manifest.dataGeneration !== policyRow.dataGeneration ||
          verified.manifest.containerId !== policyRow.recoveryContainerId ||
          resolvedPath !== policyRow.recoveryFilePath) {
        return this.fail('RECOVERY_NOT_VERIFIED', 'VAULT_VERIFY_RECOVERY_CONTAINER', null, 'File khôi phục không phải bản sao mới nhất của kho hiện tại.');
      }
      const verifiedAt = new Date(this.nowMs()).toISOString();

      this.db.upsertCardVaultPolicyRow({
        vaultId: configRow.vaultId,
        mode: policyRow?.mode ?? 'V2_PASSKEY',
        credentialPolicyGeneration: policyRow?.credentialPolicyGeneration ?? 1,
        protectorGeneration: policyRow?.protectorGeneration ?? 1,
        dataGeneration: verified.manifest.dataGeneration,
        canaryRecordJson: JSON.stringify(verified.payload.canaryRecord),
        recoveryContainerId: verified.manifest.containerId,
        recoveryFilePath: resolvedPath,
        recoveryVerifiedAt: verifiedAt,
        unbackedSecretChangesCount: 0,
      });

      this.db.addVaultAuditEvent({
        actionType: 'VAULT_VERIFY_RECOVERY_CONTAINER',
        cardId: null,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          verified: true,
          containerId: verified.manifest.containerId,
          vaultId: verified.manifest.vaultId,
          keyId: verified.manifest.keyId,
          cardCount: verified.manifest.cardCount,
          dataGeneration: verified.manifest.dataGeneration,
          verifiedAt,
          status: this.getStatus(),
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INVALID_PROOF';
      const customMsg = err instanceof VaultCryptoDomainError ? err.message.replace(`${code}: `, '') : undefined;
      return this.fail(code, 'VAULT_VERIFY_RECOVERY_CONTAINER', null, customMsg);
    } finally {
      zeroizeBuffer(rawRecoveryKey32);
      zeroizeBuffer(decryptedRootKey);
      this.activeOperationLock = false;
    }
  }

  public async revokePasskeyCredential(
    input: RevokePasskeyCredentialInput
  ): Promise<CardVaultResult<RevokePasskeyCredentialResult>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_REVOKE_PASSKEY');
    }
    this.activeOperationLock = true;
    let vaultRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;

    try {
      const configRow = this.db.getCardVaultConfigRow();
      if (!configRow) {
        return this.fail('VAULT_NOT_CONFIGURED', 'VAULT_REVOKE_PASSKEY');
      }
      const activeCreds = this.db.getCardVaultCredentials(configRow.vaultId).filter((c) => c.status === 'ACTIVE');
      const policyRow = this.db.getCardVaultPolicyRow();
      if (policyRow?.mode === 'V2_PASSKEY' && activeCreds.length <= 1) {
        return this.fail(
          'VALIDATION_ERROR',
          'VAULT_REVOKE_PASSKEY',
          null,
          'Không thể thu hồi khóa xác thực duy nhất. Hãy ghép nối thêm 1 thiết bị dự phòng trước khi thu hồi khóa này.'
        );
      }

      const verified = await this.verifyPasskeyAssertionAndUnwrapKey({

        preferredCredentialId: input.authorizingCredentialId,
        actionType: 'VAULT_REVOKE_PASSKEY',
        cardId: null,
        cardUid: 'VAULT_REVOKE_PASSKEY',
        payloadDigestBase64: crypto.createHash('sha256').update(`REVOKE|${input.targetCredentialId}`, 'utf8').digest('base64'),

      });
      if (!verified.ok) {
        return verified.result;
      }

      vaultRootKey = verified.vaultRootKey;
      deviceWrapKey = verified.deviceWrapKey;
      deviceAuthKey = verified.deviceAuthKey;

      this.db.revokePasskeyCredentialTransaction({
        vaultId: configRow.vaultId,
        targetCredentialId: input.targetCredentialId,
      });

      const remaining = this.db.getCardVaultCredentials(configRow.vaultId).filter((c) => c.status === 'ACTIVE').length;
      this.db.addVaultAuditEvent({
        actionType: 'VAULT_REVOKE_PASSKEY',
        cardId: null,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          revokedCredentialId: input.targetCredentialId,
          remainingActiveCredentials: remaining,
          status: this.getStatus(),
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INTEGRITY_FAILED';
      return this.fail(code, 'VAULT_REVOKE_PASSKEY');
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      this.activeOperationLock = false;
    }
  }

  /**
   * Disaster Recovery (Section 16.2):
   * Restores the entire vault (even on a brand-new Windows installation without DPAPI device key or when iPhone is lost)
   * from a Portable Recovery Container file + `recoveryPassphrase` + `recoveryKeyDisplay`.
   */
  public async restoreVaultFromRecoveryContainer(
    input: RestoreVaultFromRecoveryContainerInput
  ): Promise<CardVaultResult<RestoreVaultFromRecoveryContainerResult>> {
    if (this.activeOperationLock) {
      return this.fail('CONCURRENT_REQUEST', 'VAULT_RESTORE_FROM_CONTAINER');
    }
    this.activeOperationLock = true;
    let rawRecoveryKey32: Buffer | null = null;
    let vaultRootKey: Buffer | null = null;
    let deviceRootKey: Buffer | null = null;
    let deviceWrapKey: Buffer | null = null;
    let deviceAuthKey: Buffer | null = null;
    const startGen = this.lifecycleGeneration;
    let orphanDevice: { vaultId: string; deviceKeyId: string } | null = null;

    try {
      if (!this.deviceKeyStore.isEncryptionAvailable()) {
        return this.fail('DEVICE_KEY_UNAVAILABLE', 'VAULT_RESTORE_FROM_CONTAINER');
      }

      if (!input.filePath || !input.filePath.trim()) {
        return this.fail(
          'VALIDATION_ERROR',
          'VAULT_RESTORE_FROM_CONTAINER',
          null,
          'Vui lòng chọn file Portable Recovery Container hợp lệ.'
        );
      }

      const existingConfig = this.db.getCardVaultConfigRow();
      const resolvedPath = path.resolve(input.filePath);
      if (!fs.existsSync(resolvedPath)) {
        return this.fail(
          'VALIDATION_ERROR',
          'VAULT_RESTORE_FROM_CONTAINER',
          null,
          `Không tìm thấy file gói khôi phục tại đường dẫn: ${resolvedPath}`
        );
      }

      rawRecoveryKey32 = parsePortableRecoveryKeyDisplay(input.recoveryKeyDisplay);
      const rawJson = readBoundedRecoveryContainerJson(resolvedPath);

      const decrypted = await decryptPortableRecoveryContainer({
        container: rawJson,
        recoveryPassphrase: input.recoveryPassphrase,
        rawRecoveryKey32,
      });

      vaultRootKey = decrypted.vaultRootKey;
      const { manifest, payload } = decrypted;
      const existingPolicy = this.db.getCardVaultPolicyRow();
      if (existingConfig && (existingConfig.vaultId !== manifest.vaultId || existingConfig.keyId !== manifest.keyId ||
          !existingPolicy || existingPolicy.dataGeneration !== manifest.dataGeneration)) {
        return this.fail('RECOVERY_NOT_VERIFIED', 'VAULT_RESTORE_FROM_CONTAINER', null, 'Chỉ khôi phục kho hiện tại bằng bản sao cùng phiên bản mới nhất để tránh mất dữ liệu.');
      }

      // Create a fresh DPAPI DeviceRootKey for this Windows profile
      const newDeviceKeyId = crypto.randomUUID();
      deviceRootKey = generateDeviceRootKey();
      deviceWrapKey = deriveDeviceWrapKey(deviceRootKey, manifest.vaultId, newDeviceKeyId);
      deviceAuthKey = deriveDeviceAuthKey(deviceRootKey, manifest.vaultId, newDeviceKeyId);

      if (startGen !== this.lifecycleGeneration) return this.fail('REQUEST_EXPIRED', 'VAULT_RESTORE_FROM_CONTAINER');
      const credential = await this.registerPasskeyProtector({
        vaultId: manifest.vaultId, keyId: manifest.keyId, deviceKeyId: newDeviceKeyId, vaultRootKey, deviceWrapKey,
      }, input.enrollNewPasskeyLabel ?? 'Recovery Passkey', startGen);
      this.deviceKeyStore.createDeviceKeyFile({ vaultId: manifest.vaultId, deviceKeyId: newDeviceKeyId, deviceRootKey });
      orphanDevice = { vaultId: manifest.vaultId, deviceKeyId: newDeviceKeyId };
      const authEnvelope = encryptAuthStateEnvelope({
        deviceAuthKey, state: { failedAttempts: 0, lockedUntil: null }, vaultId: manifest.vaultId, deviceKeyId: newDeviceKeyId,
      });

      const nowIso = new Date(this.nowMs()).toISOString();
      const restoredSecretsCount = this.db.installPasskeyVaultTransaction({
        vaultId: manifest.vaultId,
        cryptoVersion: VAULT_CRYPTO_VERSION,
        keyId: manifest.keyId,
        deviceKeyId: newDeviceKeyId,
        mode: 'V2_PASSKEY',
        configEnvelopeJson: JSON.stringify({ mode: 'V2_PASSKEY' }),
        authEnvelopeJson: JSON.stringify(authEnvelope),
        canaryRecordJson: JSON.stringify(payload.canaryRecord),
        recoveryContainerId: manifest.containerId,
        recoveryFilePath: resolvedPath,
        recoveryVerifiedAt: nowIso,
        dataGeneration: manifest.dataGeneration,
        credential: { ...credential, protectorEnvelopeJson: credential.envelopeJson },
        secrets: payload.secrets,
      });

      orphanDevice = null;
      if (existingConfig) this.deviceKeyStore.removeOrphanDeviceKeyFile(existingConfig.vaultId, existingConfig.deviceKeyId);
      this.db.addVaultAuditEvent({
        actionType: 'VAULT_RESTORE_FROM_CONTAINER' ,
        cardId: null,
        result: 'SUCCESS',
        traceId: crypto.randomUUID(),
      });

      return {
        success: true,
        data: {
          restored: true,
          vaultId: manifest.vaultId,
          restoredSecretsCount,
          mode: 'V2_PASSKEY',
          status: this.getStatus(),
        },
      };
    } catch (err) {
      const code = err instanceof VaultCryptoDomainError ? err.code : 'INVALID_PROOF';
      const customMsg = err instanceof VaultCryptoDomainError ? err.message.replace(`${code}: `, '') : undefined;
      return this.fail(code, 'VAULT_RESTORE_FROM_CONTAINER', null, customMsg);
    } finally {
      this.ceremonyState = 'Idle';
      zeroizeBuffer(rawRecoveryKey32);
      zeroizeBuffer(vaultRootKey);
      zeroizeBuffer(deviceRootKey);
      zeroizeBuffer(deviceWrapKey);
      zeroizeBuffer(deviceAuthKey);
      if (orphanDevice) this.deviceKeyStore.removeOrphanDeviceKeyFile(orphanDevice.vaultId, orphanDevice.deviceKeyId);
      this.activeOperationLock = false;
    }
  }

}
