import * as crypto from 'node:crypto';
import * as os from 'node:os';
import { Worker } from 'node:worker_threads';
import { CardVaultErrorCode, PasskeyCapabilityReport } from '../shared/card-vault';
import { VaultCryptoDomainError, zeroizeBuffer } from './card-vault-crypto';

export const DEFAULT_RP_ID = 'anca.local';
export const DEFAULT_RP_NAME = 'Anca Card Vault';
export const DEFAULT_WEBAUTHN_ORIGIN = 'https://anca.local';

export interface PasskeyMakeCredentialParams {
  rpId?: string;
  rpName?: string;
  userId: Buffer;
  userName: string;
  userDisplayName: string;
  challengeBytes: Buffer;
  excludeCredentialIds?: string[];
  timeoutMs?: number;
  windowHandleBuffer?: Buffer | null;
}

export interface PasskeyMakeCredentialOutput {
  credentialIdBase64: string;
  cosePublicKeyBase64: string;
  prfSupported: boolean;
  signCount: number;
  transports: string[];
  cancellationId: string;
}

export interface PasskeyGetAssertionParams {
  rpId?: string;
  challengeBytes: Buffer;
  allowCredentialIds: string[];
  prfSalt32: Buffer;
  timeoutMs?: number;
  windowHandleBuffer?: Buffer | null;
}

export interface PasskeyGetAssertionOutput {
  credentialIdBase64: string;
  authenticatorData: Buffer;
  signature: Buffer;
  prfOutput32: Buffer;
  signCount: number;
  flags: number;
  userPresent: boolean;
  userVerified: boolean;
  cancellationId: string;
}

export interface CardVaultPasskeyAdapter {
  getCapabilityReport(): PasskeyCapabilityReport;
  allocateCancellationId(): string;
  cancelOperation(cancellationId: string | null | undefined): void;
  makeCredential(
    params: PasskeyMakeCredentialParams,
    cancellationId?: string
  ): Promise<PasskeyMakeCredentialOutput>;
  getAssertion(
    params: PasskeyGetAssertionParams,
    cancellationId?: string
  ): Promise<PasskeyGetAssertionOutput>;
}

export function computeActionBindingChallenge(params: {
  challengeNonce32: Buffer;
  vaultId: string;
  cardUid: string;
  actionType: string;
  payloadDigestBase64: string;
  credentialPolicyGeneration: number;
}): Buffer {
  const hash = crypto.createHash('sha256');
  hash.update('anca-webauthn-action-challenge-v2|', 'utf8');
  hash.update(params.challengeNonce32);
  hash.update(`|${params.vaultId}|${params.cardUid}|${params.actionType}|${params.payloadDigestBase64}|${params.credentialPolicyGeneration}`, 'utf8');
  return hash.digest();
}

export function buildWebAuthnClientDataJson(params: {
  type: 'webauthn.create' | 'webauthn.get';
  challengeBytes: Buffer;
  origin?: string;
}): Buffer {
  const payload = {
    type: params.type,
    challenge: params.challengeBytes.toString('base64url'),
    origin: params.origin ?? DEFAULT_WEBAUTHN_ORIGIN,
    crossOrigin: false,
  };
  return Buffer.from(JSON.stringify(payload), 'utf8');
}

export function parseAndVerifyAuthenticatorData(params: {
  authenticatorData: Buffer;
  expectedRpId?: string;
  requireUserVerification?: boolean;
}): {
  rpIdHash: Buffer;
  flags: number;
  userPresent: boolean;
  userVerified: boolean;
  signCount: number;
} {
  const { authenticatorData, expectedRpId = DEFAULT_RP_ID, requireUserVerification = true } = params;
  if (!Buffer.isBuffer(authenticatorData) || authenticatorData.byteLength < 37) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'AuthenticatorData is shorter than minimum 37 bytes.');
  }

  const rpIdHash = authenticatorData.subarray(0, 32);
  const expectedRpIdHash = crypto.createHash('sha256').update(expectedRpId, 'utf8').digest();
  if (!crypto.timingSafeEqual(rpIdHash, expectedRpIdHash)) {
    throw new VaultCryptoDomainError('INVALID_PROOF', 'WebAuthn Relying Party ID hash mismatch.');
  }

  const flags = authenticatorData[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  const signCount = authenticatorData.readUInt32BE(33);

  if (!userPresent) {
    throw new VaultCryptoDomainError('INVALID_PROOF', 'WebAuthn User Presence (UP) flag was not set.');
  }
  if (requireUserVerification && !userVerified) {
    throw new VaultCryptoDomainError(
      'INVALID_PROOF',
      'WebAuthn User Verification (UV / Face ID) flag was not set.'
    );
  }

  return {
    rpIdHash,
    flags,
    userPresent,
    userVerified,
    signCount,
  };
}

/**
 * Minimal deterministic CBOR decoder for COSE_Key (RFC 8152 / WebAuthn §6.5.1)
 * Supports ES256 (kty=2, alg=-7, crv=1, x=-2, y=-3) and RS256 (kty=3, alg=-257, n=-1, e=-2)
 * as well as direct SPKI/PEM or AuthenticatorData extraction.
 */
function decodeCborItem(buf: Buffer, offset: number): { value: unknown; nextOffset: number } {
  if (offset >= buf.byteLength) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Unexpected end of CBOR buffer.');
  }
  const initial = buf[offset];
  const major = initial >> 5;
  const info = initial & 0x1f;
  let pos = offset + 1;
  let length = 0;

  if (info < 24) {
    length = info;
  } else if (info === 24) {
    length = buf[pos++];
  } else if (info === 25) {
    length = buf.readUInt16BE(pos);
    pos += 2;
  } else if (info === 26) {
    length = buf.readUInt32BE(pos);
    pos += 4;
  } else {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Unsupported CBOR additional info.');
  }

  if (major === 0) {
    return { value: length, nextOffset: pos };
  }
  if (major === 1) {
    return { value: -1 - length, nextOffset: pos };
  }
  if (major === 2) {
    const slice = buf.subarray(pos, pos + length);
    return { value: Buffer.from(slice), nextOffset: pos + length };
  }
  if (major === 3) {
    const str = buf.subarray(pos, pos + length).toString('utf8');
    return { value: str, nextOffset: pos + length };
  }
  if (major === 5) {
    const map = new Map<number | string, unknown>();
    let cur = pos;
    for (let i = 0; i < length; i++) {
      const k = decodeCborItem(buf, cur);
      const v = decodeCborItem(buf, k.nextOffset);
      map.set(k.value as number | string, v.value);
      cur = v.nextOffset;
    }
    return { value: map, nextOffset: cur };
  }
  throw new VaultCryptoDomainError('INTEGRITY_FAILED', `Unsupported CBOR major type ${major}.`);
}

export function extractCosePublicKeyFromAuthenticatorData(authData: Buffer): Buffer {
  if (authData.byteLength <= 55) {
    return authData;
  }
  const flags = authData[32];
  const hasAttestedCredData = (flags & 0x40) !== 0;
  if (!hasAttestedCredData) {
    return authData;
  }
  // 32 (rpIdHash) + 1 (flags) + 4 (signCount) + 16 (aaguid) = 53
  const credIdLen = authData.readUInt16BE(53);
  const coseStart = 55 + credIdLen;
  if (coseStart >= authData.byteLength) {
    return authData;
  }
  const decoded = decodeCborItem(authData, coseStart);
  return Buffer.from(authData.subarray(coseStart, decoded.nextOffset));
}

export function verifyWebAuthnAssertionSignature(params: {
  cosePublicKeyBase64: string;
  authenticatorData: Buffer;
  clientDataBytes: Buffer;
  signature: Buffer;
}): boolean {
  const keyBytes = Buffer.from(params.cosePublicKeyBase64, 'base64');
  const clientDataHash = crypto.createHash('sha256').update(params.clientDataBytes).digest();
  const signedData = Buffer.concat([params.authenticatorData, clientDataHash]);

  // 1. Check if keyBytes is already a DER SPKI public key (used in deterministic tests or SPKI storage)
  if (keyBytes.byteLength > 20 && keyBytes[0] === 0x30) {
    const pubKeyObj = crypto.createPublicKey({ key: keyBytes, format: 'der', type: 'spki' });
    return crypto.verify('sha256', signedData, pubKeyObj, params.signature);
  }

  // 2. Otherwise decode CBOR COSE_Key (or extract from attested authenticatorData if full authData was passed)
  const coseSlice =
    keyBytes.byteLength > 55 && (keyBytes[32] & 0x40) !== 0
      ? extractCosePublicKeyFromAuthenticatorData(keyBytes)
      : keyBytes;

  const decoded = decodeCborItem(coseSlice, 0).value;
  if (!(decoded instanceof Map)) {
    throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid COSE_Key CBOR map.');
  }
  const kty = decoded.get(1);
  if (kty === 2) {
    // EC2 (P-256 / ES256)
    const x = decoded.get(-2);
    const y = decoded.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.byteLength !== 32 || y.byteLength !== 32) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid ES256 COSE coordinates.');
    }
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: x.toString('base64url'),
      y: y.toString('base64url'),
    };
    const pubKeyObj = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return crypto.verify('sha256', signedData, pubKeyObj, params.signature);
  }
  if (kty === 3) {
    // RSA (RS256)
    const n = decoded.get(-1);
    const e = decoded.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw new VaultCryptoDomainError('INTEGRITY_FAILED', 'Invalid RS256 COSE modulus/exponent.');
    }
    const jwk = {
      kty: 'RSA',
      n: n.toString('base64url'),
      e: e.toString('base64url'),
    };
    const pubKeyObj = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return crypto.verify('sha256', signedData, pubKeyObj, params.signature);
  }
  throw new VaultCryptoDomainError('INTEGRITY_FAILED', `Unsupported COSE key type: ${String(kty)}`);
}

interface WinGuidStruct {
  Data1: number;
  Data2: number;
  Data3: number;
  Data4: number[];
}

function formatWinGuid(g: WinGuidStruct): string {
  const d1 = (g.Data1 >>> 0).toString(16).padStart(8, '0');
  const d2 = (g.Data2 >>> 0).toString(16).padStart(4, '0');
  const d3 = (g.Data3 >>> 0).toString(16).padStart(4, '0');
  const d4Bytes = Array.from({ length: 8 }, (_, idx) => Number(g.Data4[idx] ?? 0) & 0xff);
  const p1 = d4Bytes.slice(0, 2).map((b) => b.toString(16).padStart(2, '0')).join('');
  const p2 = d4Bytes.slice(2, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${d1}-${d2}-${d3}-${p1}-${p2}`.toLowerCase();
}

function parseWinGuid(guidStr: string): WinGuidStruct | null {
  const clean = guidStr.trim().replace(/[{}]/g, '');
  const match = /^([0-9a-fA-F]{8})-([0-9a-fA-F]{4})-([0-9a-fA-F]{4})-([0-9a-fA-F]{4})-([0-9a-fA-F]{12})$/.exec(clean);
  if (!match) return null;
  const d1 = parseInt(match[1], 16) >>> 0;
  const d2 = parseInt(match[2], 16) & 0xffff;
  const d3 = parseInt(match[3], 16) & 0xffff;
  const restHex = `${match[4]}${match[5]}`;
  const d4: number[] = [];
  for (let i = 0; i < 16; i += 2) {
    d4.push(parseInt(restHex.slice(i, i + 2), 16) & 0xff);
  }
  return { Data1: d1, Data2: d2, Data3: d3, Data4: d4 };
}

function mapWebAuthnErrorToDomainError(errorName: string, hr: number): VaultCryptoDomainError {
  const normalized = (errorName || '').trim();
  if (normalized === 'NotAllowedError' || normalized === 'AbortError' || hr === -2147023673 || hr === -2146893792) {
    return new VaultCryptoDomainError(
      'PASSKEY_CANCELED',
      'Xác thực Passkey trên iPhone / Windows đã bị hủy hoặc hết thời gian chờ.'
    );
  }
  if (normalized === 'NotSupportedError') {
    return new VaultCryptoDomainError(
      'PASSKEY_NOT_SUPPORTED',
      'Thiết bị xác thực hoặc phiên bản Windows không hỗ trợ tính năng Passkey PRF này.'
    );
  }
  return new VaultCryptoDomainError(
    'INVALID_PROOF',
    `Xác thực Windows WebAuthn thất bại (${normalized || `HRESULT 0x${(hr >>> 0).toString(16)}`}).`
  );
}

// Inline worker script so native blocking WebAuthNAuthenticatorMakeCredential / GetAssertion calls run off the main Electron event loop
const WEBAUTHN_WORKER_SCRIPT = `
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const koffi = require('koffi');

const system32Dir = path.join(process.env.SystemRoot || 'C:\\\\Windows', 'System32');
const webauthn = koffi.load(path.join(system32Dir, 'webauthn.dll'));

const GUID = koffi.struct('WEBAUTHN_GUID_W', {
  Data1: 'uint32',
  Data2: 'uint16',
  Data3: 'uint16',
  Data4: koffi.array('uint8', 8),
});

const WEBAUTHN_RP_ENTITY_INFORMATION = koffi.struct('WEBAUTHN_RP_ENTITY_INFORMATION_W', {
  dwVersion: 'uint32',
  pwszId: 'str16',
  pwszName: 'str16',
  pwszIcon: 'str16',
});

const WEBAUTHN_USER_ENTITY_INFORMATION = koffi.struct('WEBAUTHN_USER_ENTITY_INFORMATION_W', {
  dwVersion: 'uint32',
  cbId: 'uint32',
  pbId: 'void *',
  pwszName: 'str16',
  pwszIcon: 'str16',
  pwszDisplayName: 'str16',
});

const WEBAUTHN_CLIENT_DATA = koffi.struct('WEBAUTHN_CLIENT_DATA_W', {
  dwVersion: 'uint32',
  cbClientDataJSON: 'uint32',
  pbClientDataJSON: 'void *',
  pwszHashAlgId: 'str16',
});

const WEBAUTHN_COSE_CREDENTIAL_PARAMETER = koffi.struct('WEBAUTHN_COSE_CREDENTIAL_PARAMETER_W', {
  dwVersion: 'uint32',
  pwszCredentialType: 'str16',
  lAlg: 'int32',
});

const WEBAUTHN_COSE_CREDENTIAL_PARAMETERS = koffi.struct('WEBAUTHN_COSE_CREDENTIAL_PARAMETERS_W', {
  cCredentialParameters: 'uint32',
  pCredentialParameters: koffi.pointer(WEBAUTHN_COSE_CREDENTIAL_PARAMETER),
});

const WEBAUTHN_CREDENTIAL = koffi.struct('WEBAUTHN_CREDENTIAL_W', {
  dwVersion: 'uint32',
  cbId: 'uint32',
  pbId: 'void *',
  pwszCredentialType: 'str16',
});

const WEBAUTHN_CREDENTIALS = koffi.struct('WEBAUTHN_CREDENTIALS_W', {
  cCredentials: 'uint32',
  pCredentials: koffi.pointer(WEBAUTHN_CREDENTIAL),
});

const WEBAUTHN_CREDENTIAL_EX = koffi.struct('WEBAUTHN_CREDENTIAL_EX_W', {
  dwVersion: 'uint32',
  cbId: 'uint32',
  pbId: 'void *',
  pwszCredentialType: 'str16',
  dwTransports: 'uint32',
});

const WEBAUTHN_CREDENTIAL_LIST = koffi.struct('WEBAUTHN_CREDENTIAL_LIST_W', {
  cCredentials: 'uint32',
  ppCredentials: 'void *',
});

const WEBAUTHN_EXTENSION = koffi.struct('WEBAUTHN_EXTENSION_W', {
  pwszExtensionIdentifier: 'str16',
  cbExtension: 'uint32',
  pvExtension: 'void *',
});

const WEBAUTHN_EXTENSIONS = koffi.struct('WEBAUTHN_EXTENSIONS_W', {
  cExtensions: 'uint32',
  pExtensions: koffi.pointer(WEBAUTHN_EXTENSION),
});

const WEBAUTHN_HMAC_SECRET_SALT = koffi.struct('WEBAUTHN_HMAC_SECRET_SALT_W', {
  cbFirst: 'uint32',
  pbFirst: 'void *',
  cbSecond: 'uint32',
  pbSecond: 'void *',
});

const WEBAUTHN_HMAC_SECRET_SALT_VALUES = koffi.struct('WEBAUTHN_HMAC_SECRET_SALT_VALUES_W', {
  pGlobalHmacSalt: koffi.pointer(WEBAUTHN_HMAC_SECRET_SALT),
  cCredWithHmacSecretSaltList: 'uint32',
  pCredWithHmacSecretSaltList: 'void *',
});

const WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS = koffi.struct('WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS_W', {
  dwVersion: 'uint32',
  dwTimeoutMilliseconds: 'uint32',
  CredentialList: WEBAUTHN_CREDENTIALS,
  Extensions: WEBAUTHN_EXTENSIONS,
  dwAuthenticatorAttachment: 'uint32',
  bRequireResidentKey: 'int32',
  dwUserVerificationRequirement: 'uint32',
  dwAttestationConveyancePreference: 'uint32',
  dwFlags: 'uint32',
  pCancellationId: koffi.pointer(GUID),
  pExcludeCredentialList: 'void *',
  dwEnterpriseAttestation: 'uint32',
  dwLargeBlobSupport: 'uint32',
  bPreferResidentKey: 'int32',
  bBrowserInPrivateMode: 'int32',
  bEnablePrf: 'int32',
});

const WEBAUTHN_CREDENTIAL_ATTESTATION = koffi.struct('WEBAUTHN_CREDENTIAL_ATTESTATION_W', {
  dwVersion: 'uint32',
  pwszFormatType: 'str16',
  cbAuthenticatorData: 'uint32',
  pbAuthenticatorData: 'void *',
  cbAttestation: 'uint32',
  pbAttestation: 'void *',
  dwAttestationDecodeType: 'uint32',
  pvAttestationDecode: 'void *',
  cbAttestationObject: 'uint32',
  pbAttestationObject: 'void *',
  cbCredentialId: 'uint32',
  pbCredentialId: 'void *',
  Extensions: WEBAUTHN_EXTENSIONS,
  dwUsedTransport: 'uint32',
  bEpAtt: 'int32',
  bLargeBlobSupported: 'int32',
  bResidentKey: 'int32',
  bPrfEnabled: 'int32',
});

const WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS = koffi.struct('WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_W', {
  dwVersion: 'uint32',
  dwTimeoutMilliseconds: 'uint32',
  CredentialList: WEBAUTHN_CREDENTIALS,
  Extensions: WEBAUTHN_EXTENSIONS,
  dwAuthenticatorAttachment: 'uint32',
  dwUserVerificationRequirement: 'uint32',
  dwFlags: 'uint32',
  pwszU2fAppId: 'str16',
  pbU2fAppId: 'void *',
  pCancellationId: koffi.pointer(GUID),
  pAllowCredentialList: koffi.pointer(WEBAUTHN_CREDENTIAL_LIST),
  dwCredLargeBlobOperation: 'uint32',
  cbCredLargeBlob: 'uint32',
  pbCredLargeBlob: 'void *',
  pHmacSecretSaltValues: koffi.pointer(WEBAUTHN_HMAC_SECRET_SALT_VALUES),
  bBrowserInPrivateMode: 'int32',
});

const WEBAUTHN_ASSERTION = koffi.struct('WEBAUTHN_ASSERTION_W', {
  dwVersion: 'uint32',
  cbAuthenticatorData: 'uint32',
  pbAuthenticatorData: 'void *',
  cbSignature: 'uint32',
  pbSignature: 'void *',
  Credential: WEBAUTHN_CREDENTIAL,
  cbUserId: 'uint32',
  pbUserId: 'void *',
  Extensions: WEBAUTHN_EXTENSIONS,
  cbCredLargeBlob: 'uint32',
  pbCredLargeBlob: 'void *',
  dwCredLargeBlobStatus: 'uint32',
  pHmacSecret: koffi.pointer(WEBAUTHN_HMAC_SECRET_SALT),
  dwUsedTransport: 'uint32',
});

const fnMakeCredential = webauthn.func(
  'int32 __stdcall WebAuthNAuthenticatorMakeCredential(void *hWnd, const WEBAUTHN_RP_ENTITY_INFORMATION_W *pRpInfo, const WEBAUTHN_USER_ENTITY_INFORMATION_W *pUserInfo, const WEBAUTHN_COSE_CREDENTIAL_PARAMETERS_W *pPubKeyCredParams, const WEBAUTHN_CLIENT_DATA_W *pWebAuthNClientData, const WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS_W *pOptions, _Out_ void **ppWebAuthNCredentialAttestation)'
);
const fnGetAssertion = webauthn.func(
  'int32 __stdcall WebAuthNAuthenticatorGetAssertion(void *hWnd, str16 pwszRpId, const WEBAUTHN_CLIENT_DATA_W *pWebAuthNClientData, const WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_W *pOptions, _Out_ void **ppWebAuthNAssertion)'
);
const fnFreeAttestation = webauthn.func('void __stdcall WebAuthNFreeCredentialAttestation(void *pWebAuthNCredentialAttestation)');
const fnFreeAssertion = webauthn.func('void __stdcall WebAuthNFreeAssertion(void *pWebAuthNAssertion)');
const fnGetErrorName = webauthn.func('str16 __stdcall WebAuthNGetErrorName(int32 hr)');
const fnGetForegroundWindow = koffi.load(path.join(system32Dir, 'user32.dll')).func('void* __stdcall GetForegroundWindow()');

function run() {
  const hWnd = fnGetForegroundWindow();
  if (workerData.op === 'makeCredential') {
    const userIdBuf = Buffer.from(workerData.userIdBase64, 'base64');
    const clientDataBuf = Buffer.from(workerData.clientDataBase64, 'base64');
    const rpInfo = {
      dwVersion: 1,
      pwszId: workerData.rpId,
      pwszName: workerData.rpName,
      pwszIcon: null,
    };
    const userInfo = {
      dwVersion: 1,
      cbId: userIdBuf.byteLength,
      pbId: userIdBuf,
      pwszName: workerData.userName,
      pwszIcon: null,
      pwszDisplayName: workerData.userDisplayName,
    };
    const coseParams = [
      { dwVersion: 1, pwszCredentialType: 'public-key', lAlg: -7 },   // ES256
      { dwVersion: 1, pwszCredentialType: 'public-key', lAlg: -257 }, // RS256
    ];
    const pubKeyCredParams = {
      cCredentialParameters: coseParams.length,
      pCredentialParameters: coseParams,
    };
    const clientData = {
      dwVersion: 1,
      cbClientDataJSON: clientDataBuf.byteLength,
      pbClientDataJSON: clientDataBuf,
      pwszHashAlgId: 'SHA-256',
    };
    const hmacExtBool = Buffer.alloc(4);
    hmacExtBool.writeInt32LE(1, 0);
    const extensions = [
      {
        pwszExtensionIdentifier: 'hmac-secret',
        cbExtension: 4,
        pvExtension: hmacExtBool,
      },
    ];
    const options = {
      dwVersion: 6,
      dwTimeoutMilliseconds: workerData.timeoutMs || 90000,
      CredentialList: { cCredentials: 0, pCredentials: null },
      Extensions: { cExtensions: extensions.length, pExtensions: extensions },
      dwAuthenticatorAttachment: 0, // Any (allows cross-platform / iPhone hybrid QR & platform)
      bRequireResidentKey: 0,
      dwUserVerificationRequirement: 1, // WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED
      dwAttestationConveyancePreference: 1, // NONE
      dwFlags: 0,
      pCancellationId: workerData.cancelGuid,
      pExcludeCredentialList: null,
      dwEnterpriseAttestation: 0,
      dwLargeBlobSupport: 0,
      bPreferResidentKey: 1,
      bBrowserInPrivateMode: 0,
      bEnablePrf: 1,
    };

    const outPtr = [null];
    const hr = fnMakeCredential(hWnd, rpInfo, userInfo, pubKeyCredParams, clientData, options, outPtr);
    if (hr !== 0 || !outPtr[0]) {
      const errName = fnGetErrorName(hr);
      parentPort.postMessage({ ok: false, hr, errorName: errName });
      return;
    }
    try {
      const att = koffi.decode(outPtr[0], WEBAUTHN_CREDENTIAL_ATTESTATION);
      const credIdBytes = Buffer.from(koffi.decode(att.pbCredentialId, koffi.array('uint8', att.cbCredentialId)));
      const authDataBytes = Buffer.from(koffi.decode(att.pbAuthenticatorData, koffi.array('uint8', att.cbAuthenticatorData)));
      const signCount = authDataBytes.byteLength >= 37 ? authDataBytes.readUInt32BE(33) : 0;
      parentPort.postMessage({
        ok: true,
        credentialIdBase64: credIdBytes.toString('base64'),
        cosePublicKeyBase64: authDataBytes.toString('base64'),
        prfSupported: Boolean(att.bPrfEnabled),
        signCount,
        transports: ['hybrid', 'internal'],
      });
    } finally {
      fnFreeAttestation(outPtr[0]);
    }
  } else if (workerData.op === 'getAssertion') {
    const clientDataBuf = Buffer.from(workerData.clientDataBase64, 'base64');
    const prfSaltBuf = Buffer.from(workerData.prfSaltBase64, 'base64');
    const clientData = {
      dwVersion: 1,
      cbClientDataJSON: clientDataBuf.byteLength,
      pbClientDataJSON: clientDataBuf,
      pwszHashAlgId: 'SHA-256',
    };

    const credStructs = (workerData.allowCredentialIds || []).map((idB64) => {
      const idBuf = Buffer.from(idB64, 'base64');
      const raw = koffi.alloc(WEBAUTHN_CREDENTIAL_EX, 1);
      koffi.encode(raw, WEBAUTHN_CREDENTIAL_EX, {
        dwVersion: 1,
        cbId: idBuf.byteLength,
        pbId: idBuf,
        pwszCredentialType: 'public-key',
        dwTransports: 0,
      });
      return raw;
    });

    let allowListPtr = null;
    if (credStructs.length > 0) {
      const ptrArray = koffi.alloc('void *', credStructs.length);
      koffi.encode(ptrArray, koffi.array('void *', credStructs.length), credStructs);
      allowListPtr = {
        cCredentials: credStructs.length,
        ppCredentials: ptrArray,
      };
    }

    const globalSalt = {
      cbFirst: prfSaltBuf.byteLength,
      pbFirst: prfSaltBuf,
      cbSecond: 0,
      pbSecond: null,
    };
    const hmacSaltValues = {
      pGlobalHmacSalt: globalSalt,
      cCredWithHmacSecretSaltList: 0,
      pCredWithHmacSecretSaltList: null,
    };

    const options = {
      dwVersion: 6,
      dwTimeoutMilliseconds: workerData.timeoutMs || 90000,
      CredentialList: { cCredentials: 0, pCredentials: null },
      Extensions: { cExtensions: 0, pExtensions: null },
      dwAuthenticatorAttachment: 0,
      dwUserVerificationRequirement: 1, // REQUIRED
      dwFlags: 0x00100000, // WEBAUTHN_AUTHENTICATOR_HMAC_SECRET_VALUES_FLAG (0x00100000)
      pwszU2fAppId: null,
      pbU2fAppId: null,
      pCancellationId: workerData.cancelGuid,
      pAllowCredentialList: allowListPtr,
      dwCredLargeBlobOperation: 0,
      cbCredLargeBlob: 0,
      pbCredLargeBlob: null,
      pHmacSecretSaltValues: hmacSaltValues,
      bBrowserInPrivateMode: 0,
    };

    const outPtr = [null];
    const hr = fnGetAssertion(hWnd, workerData.rpId, clientData, options, outPtr);
    if (hr !== 0 || !outPtr[0]) {
      const errName = fnGetErrorName(hr);
      parentPort.postMessage({ ok: false, hr, errorName: errName });
      return;
    }
    try {
      const assertion = koffi.decode(outPtr[0], WEBAUTHN_ASSERTION);
      const authDataBytes = Buffer.from(koffi.decode(assertion.pbAuthenticatorData, koffi.array('uint8', assertion.cbAuthenticatorData)));
      const sigBytes = Buffer.from(koffi.decode(assertion.pbSignature, koffi.array('uint8', assertion.cbSignature)));
      const credIdBytes = Buffer.from(koffi.decode(assertion.Credential.pbId, koffi.array('uint8', assertion.Credential.cbId)));

      let prfBase64 = '';
      if (assertion.pHmacSecret) {
        const secretStruct = koffi.decode(assertion.pHmacSecret, WEBAUTHN_HMAC_SECRET_SALT);
        if (secretStruct.cbFirst === 32 && secretStruct.pbFirst) {
          const prfBytes = Buffer.from(koffi.decode(secretStruct.pbFirst, koffi.array('uint8', 32)));
          prfBase64 = prfBytes.toString('base64');
          prfBytes.fill(0);
        }
      }

      parentPort.postMessage({
        ok: true,
        credentialIdBase64: credIdBytes.toString('base64'),
        authenticatorDataBase64: authDataBytes.toString('base64'),
        signatureBase64: sigBytes.toString('base64'),
        prfOutputBase64: prfBase64,
      });
    } finally {
      fnFreeAssertion(outPtr[0]);
    }
  }
}

try {
  run();
} catch (err) {
  parentPort.postMessage({ ok: false, hr: -1, errorName: err && err.message ? err.message : 'WorkerError' });
}
`;

export class Win32NativePasskeyAdapter implements CardVaultPasskeyAdapter {
  private koffiLoaded = false;
  private fnGetApiVersionNumber: (() => number) | null = null;
  private fnIsUvpaa: ((out: number[]) => number) | null = null;
  private fnGetCancellationId: ((out: WinGuidStruct) => number) | null = null;
  private fnCancelCurrentOperation: ((guid: WinGuidStruct) => number) | null = null;
  private cachedReport: PasskeyCapabilityReport | null = null;

  private ensureBindings(): boolean {
    if (this.koffiLoaded) {
      return this.fnGetApiVersionNumber !== null;
    }
    this.koffiLoaded = true;
    if (process.platform !== 'win32') {
      return false;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const koffi = require('koffi');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pathMod = require('node:path');
      const dllPath = pathMod.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'webauthn.dll');
      const lib = koffi.load(dllPath);
      const guidTypeName = `WEBAUTHN_GUID_MAIN_${crypto.randomBytes(8).toString('hex')}`;
      const GUID = koffi.struct(guidTypeName, {
        Data1: 'uint32',
        Data2: 'uint16',
        Data3: 'uint16',
        Data4: koffi.array('uint8', 8),
      });
      this.fnGetApiVersionNumber = lib.func('uint32 __stdcall WebAuthNGetApiVersionNumber()');
      this.fnIsUvpaa = lib.func('int32 __stdcall WebAuthNIsUserVerifyingPlatformAuthenticatorAvailable(_Out_ int32 *pbAvailable)');
      this.fnGetCancellationId = lib.func(`int32 __stdcall WebAuthNGetCancellationId(_Out_ ${guidTypeName} *pCancellationId)`);
      this.fnCancelCurrentOperation = lib.func(`int32 __stdcall WebAuthNCancelCurrentOperation(const ${guidTypeName} *pCancellationId)`);
      return true;
    } catch {
      this.fnGetApiVersionNumber = null;
      return false;
    }
  }

  public getCapabilityReport(): PasskeyCapabilityReport {
    if (this.cachedReport) {
      return this.cachedReport;
    }
    const osRelease = os.release();
    if (!this.ensureBindings() || !this.fnGetApiVersionNumber || !this.fnIsUvpaa) {
      this.cachedReport = {
        available: false,
        apiVersion: 0,
        uvpaaAvailable: false,
        prfSupported: false,
        osRelease,
        hybridTransportSupported: false,
        detailMessage: 'Không tìm thấy thư viện Windows WebAuthn (webauthn.dll) trên hệ điều hành này.',
      };
      return this.cachedReport;
    }

    try {
      const apiVersion = Number(this.fnGetApiVersionNumber());
      const availOut = [0];
      const hr = this.fnIsUvpaa(availOut);
      const uvpaaAvailable = hr === 0 && Boolean(availOut[0]);
      // API v6 adds MakeCredential options v6 (bEnablePrf) and hybrid transport.
      const prfSupported = apiVersion >= 6;
      const hybridTransportSupported = apiVersion >= 6;

      this.cachedReport = {
        available: prfSupported,
        apiVersion,
        uvpaaAvailable,
        prfSupported,
        osRelease,
        hybridTransportSupported,
        detailMessage: prfSupported
          ? `Windows WebAuthn API v${apiVersion} sẵn sàng (hỗ trợ Passkey QR / iPhone Face ID + PRF hmac-secret).`
          : `Phiên bản Windows WebAuthn API v${apiVersion} quá cũ (cần API >= v6 để đăng ký Passkey PRF và dùng kết nối hybrid).`,
      };
      return this.cachedReport;
    } catch {
      this.cachedReport = {
        available: false,
        apiVersion: 0,
        uvpaaAvailable: false,
        prfSupported: false,
        osRelease,
        hybridTransportSupported: false,
        detailMessage: 'Lỗi khi kiểm tra phiên bản Windows WebAuthn.',
      };
      return this.cachedReport;
    }
  }

  public allocateCancellationId(): string {
    if (this.ensureBindings() && this.fnGetCancellationId) {
      try {
        const g: WinGuidStruct = { Data1: 0, Data2: 0, Data3: 0, Data4: [0, 0, 0, 0, 0, 0, 0, 0] };
        const hr = this.fnGetCancellationId(g);
        if (hr === 0) {
          return formatWinGuid(g);
        }
      } catch {
        // Fallback to random UUID
      }
    }
    return crypto.randomUUID();
  }

  public cancelOperation(cancellationId: string | null | undefined): void {
    if (!cancellationId || !this.ensureBindings() || !this.fnCancelCurrentOperation) {
      return;
    }
    const parsed = parseWinGuid(cancellationId);
    if (!parsed) return;
    try {
      this.fnCancelCurrentOperation(parsed);
    } catch {
      // Ignore cancellation error if ceremony already completed
    }
  }

  public async makeCredential(
    params: PasskeyMakeCredentialParams,
    cancellationId?: string
  ): Promise<PasskeyMakeCredentialOutput> {
    const cap = this.getCapabilityReport();
    if (!cap.available || !cap.prfSupported) {
      throw new VaultCryptoDomainError('PASSKEY_NOT_SUPPORTED', cap.detailMessage);
    }
    const cancelId = cancellationId || this.allocateCancellationId();
    const cancelGuid = parseWinGuid(cancelId);
    if (!cancelGuid) {
      throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid WebAuthn cancellation GUID.');
    }

    const rpId = params.rpId ?? DEFAULT_RP_ID;
    const rpName = params.rpName ?? DEFAULT_RP_NAME;
    const clientDataBuf = buildWebAuthnClientDataJson({
      type: 'webauthn.create',
      challengeBytes: params.challengeBytes,
    });

    const workerResult = await new Promise<{
      ok: boolean;
      hr?: number;
      errorName?: string;
      credentialIdBase64?: string;
      cosePublicKeyBase64?: string;
      prfSupported?: boolean;
      signCount?: number;
      transports?: string[];
    }>((resolve, reject) => {
      const worker = new Worker(WEBAUTHN_WORKER_SCRIPT, {
        eval: true,
        workerData: {
          op: 'makeCredential',
          rpId,
          rpName,
          userIdBase64: params.userId.toString('base64'),
          userName: params.userName,
          userDisplayName: params.userDisplayName,
          clientDataBase64: clientDataBuf.toString('base64'),
          timeoutMs: params.timeoutMs ?? 90000,
          cancelGuid,
        },
      });
      worker.once('message', (msg) => resolve(msg));
      worker.once('error', (err) => reject(err));
    });

    if (!workerResult.ok || !workerResult.credentialIdBase64) {
      throw mapWebAuthnErrorToDomainError(workerResult.errorName ?? '', workerResult.hr ?? -1);
    }

    const rawAuthOrCoseBuf = Buffer.from(workerResult.cosePublicKeyBase64 ?? '', 'base64');
    const extractedCoseBuf =
      rawAuthOrCoseBuf.byteLength > 55 && (rawAuthOrCoseBuf[32] & 0x40) !== 0
        ? extractCosePublicKeyFromAuthenticatorData(rawAuthOrCoseBuf)
        : rawAuthOrCoseBuf;

    return {
      credentialIdBase64: workerResult.credentialIdBase64,
      cosePublicKeyBase64: extractedCoseBuf.toString('base64'),
      prfSupported: Boolean(workerResult.prfSupported),
      signCount: Number(workerResult.signCount ?? 0),
      transports: workerResult.transports ?? ['hybrid'],
      cancellationId: cancelId,
    };
  }

  public async getAssertion(
    params: PasskeyGetAssertionParams,
    cancellationId?: string
  ): Promise<PasskeyGetAssertionOutput> {
    const cap = this.getCapabilityReport();
    if (!cap.available || !cap.prfSupported) {
      throw new VaultCryptoDomainError('PASSKEY_NOT_SUPPORTED', cap.detailMessage);
    }
    if (!Buffer.isBuffer(params.prfSalt32) || params.prfSalt32.byteLength !== 32) {
      throw new VaultCryptoDomainError('VALIDATION_ERROR', 'PRF salt must be 32 bytes.');
    }

    const cancelId = cancellationId || this.allocateCancellationId();
    const cancelGuid = parseWinGuid(cancelId);
    if (!cancelGuid) {
      throw new VaultCryptoDomainError('VALIDATION_ERROR', 'Invalid WebAuthn cancellation GUID.');
    }

    const rpId = params.rpId ?? DEFAULT_RP_ID;
    const clientDataBuf = buildWebAuthnClientDataJson({
      type: 'webauthn.get',
      challengeBytes: params.challengeBytes,
    });

    const workerResult = await new Promise<{
      ok: boolean;
      hr?: number;
      errorName?: string;
      credentialIdBase64?: string;
      authenticatorDataBase64?: string;
      signatureBase64?: string;
      prfOutputBase64?: string;
    }>((resolve, reject) => {
      const worker = new Worker(WEBAUTHN_WORKER_SCRIPT, {
        eval: true,
        workerData: {
          op: 'getAssertion',
          rpId,
          clientDataBase64: clientDataBuf.toString('base64'),
          prfSaltBase64: params.prfSalt32.toString('base64'),
          allowCredentialIds: params.allowCredentialIds,
          timeoutMs: params.timeoutMs ?? 90000,
          cancelGuid,
        },
      });
      worker.once('message', (msg) => resolve(msg));
      worker.once('error', (err) => reject(err));
    });

    if (!workerResult.ok || !workerResult.credentialIdBase64 || !workerResult.authenticatorDataBase64) {
      throw mapWebAuthnErrorToDomainError(workerResult.errorName ?? '', workerResult.hr ?? -1);
    }

    if (!workerResult.prfOutputBase64) {
      throw new VaultCryptoDomainError(
        'PASSKEY_PRF_UNAVAILABLE',
        'Passkey trên thiết bị không trả về bí mật mật mã PRF / hmac-secret 32 byte. Kho thẻ giữ nguyên chế độ bảo vệ hiện tại (Fail-Closed).'
      );
    }

    const prfOutput32 = Buffer.from(workerResult.prfOutputBase64, 'base64');
    if (prfOutput32.byteLength !== 32) {
      zeroizeBuffer(prfOutput32);
      throw new VaultCryptoDomainError(
        'PASSKEY_PRF_UNAVAILABLE',
        'Độ dài đầu ra PRF từ Passkey không hợp lệ (cần đúng 32 byte).'
      );
    }

    const authenticatorData = Buffer.from(workerResult.authenticatorDataBase64, 'base64');
    const signature = Buffer.from(workerResult.signatureBase64 ?? '', 'base64');
    const verifiedAuthData = parseAndVerifyAuthenticatorData({
      authenticatorData,
      expectedRpId: rpId,
      requireUserVerification: true,
    });

    return {
      credentialIdBase64: workerResult.credentialIdBase64,
      authenticatorData,
      signature,
      prfOutput32,
      signCount: verifiedAuthData.signCount,
      flags: verifiedAuthData.flags,
      userPresent: verifiedAuthData.userPresent,
      userVerified: verifiedAuthData.userVerified,
      cancellationId: cancelId,
    };
  }
}

export { CardVaultErrorCode };
