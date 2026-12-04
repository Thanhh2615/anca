const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function createDeterministicPasskeyMock() {
  const credentials = new Map();
  let nextCounter = 1;
  let forceZeroPrf = false;
  let cancelHook = null;
  let getAssertionDelayMs = 0;
  let lastCancellationId = null;

  const computePrf32 = (credSecret, prfSalt32) => {
    if (forceZeroPrf) {
      return Buffer.alloc(32, 0);
    }
    return crypto.createHmac('sha256', credSecret).update(prfSalt32).digest();
  };

  const adapter = {
    getCapabilityReport: () => ({
      available: true,
      apiVersion: 9,
      uvpaaAvailable: true,
      prfSupported: true,
      osRelease: os.release(),
      hybridTransportSupported: true,
      detailMessage: 'Mock Windows WebAuthn API v9 ready.',
    }),
    allocateCancellationId: () => {
      lastCancellationId = crypto.randomUUID();
      return lastCancellationId;
    },
    cancelOperation: (cancellationId) => {
      if (cancelHook) {
        cancelHook(cancellationId);
      }
    },
    makeCredential: async (params, cancellationId) => {
      const credIdBuf = crypto.randomBytes(24);
      const credIdBase64 = credIdBuf.toString('base64');
      const credSecret = crypto.randomBytes(32);
      const keyPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      credentials.set(credIdBase64, {
        privateKey: keyPair.privateKey,
        credSecret,
        rpId: params.rpId,
        userName: params.userName,
        signCount: nextCounter++,
      });
      return {
        credentialIdBase64: credIdBase64,
        cosePublicKeyBase64: keyPair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        prfSupported: true,
        signCount: 1,
        transports: ['hybrid', 'internal'],
        cancellationId: cancellationId || crypto.randomUUID(),
      };
    },
    getAssertion: async (params, cancellationId) => {
      if (getAssertionDelayMs > 0) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, getAssertionDelayMs);
          cancelHook = (cid) => {
            if (!cancellationId || cid === cancellationId) {
              clearTimeout(timer);
              const { VaultCryptoDomainError } = require('../.test-build/main/card-vault-crypto.js');
              reject(new VaultCryptoDomainError('PASSKEY_CANCELED', 'Canceled by native lifecycle hook.'));
            }
          };
        });
      }
      const targetId = (params.allowCredentialIds && params.allowCredentialIds[0]) || Array.from(credentials.keys())[0];
      const record = credentials.get(targetId);
      if (!record) {
        const { VaultCryptoDomainError } = require('../.test-build/main/card-vault-crypto.js');
        throw new VaultCryptoDomainError('INVALID_PROOF', 'Unknown mock passkey credential.');
      }
      record.signCount += 1;
      const rpIdHash = crypto.createHash('sha256').update(params.rpId || 'anca.local', 'utf8').digest();
      const flagsBuf = Buffer.from([0x05]);
      const counterBuf = Buffer.alloc(4);
      counterBuf.writeUInt32BE(record.signCount, 0);
      const authenticatorData = Buffer.concat([rpIdHash, flagsBuf, counterBuf]);
      const { buildWebAuthnClientDataJson } = require('../.test-build/main/card-vault-passkey.js');
      const clientHash = crypto.createHash('sha256').update(buildWebAuthnClientDataJson({ type: 'webauthn.get', challengeBytes: params.challengeBytes })).digest();
      const signature = crypto.sign('sha256', Buffer.concat([authenticatorData, clientHash]), record.privateKey);
      return {
        credentialIdBase64: targetId,
        authenticatorData: Buffer.concat([rpIdHash, flagsBuf, counterBuf]),
        signature,
        prfOutput32: computePrf32(record.credSecret, params.prfSalt32),
        signCount: record.signCount,
        flags: 0x05,
        userPresent: true,
        userVerified: true,
        cancellationId: cancellationId || crypto.randomUUID(),
      };
    },
  };

  return {
    adapter,
    credentials,
    setForceZeroPrf: (val) => { forceZeroPrf = val; },
    setGetAssertionDelayMs: (ms) => { getAssertionDelayMs = ms; },
    getLastCancellationId: () => lastCancellationId,
  };
}

async function createTestPasskeyVaultEnv(context) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-vault-passkey-v2-'));
  const dbPath = path.join(dir, 'account.sqlite');
  const vaultDir = path.join(dir, 'vault');
  const recoveryDir = path.join(dir, 'recovery');
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { AppDatabase } = require('../.test-build/main/database.js');
  const { CardVaultDeviceKeyStore } = require('../.test-build/main/card-vault-device.js');
  const { CardVaultService } = require('../.test-build/main/card-vault.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');

  const db = new AppDatabase(dbPath, undefined, credentialStorage);
  await db.init();

  let currentTimeMs = 1_765_000_000_000;
  const clipboardWrites = [];
  let clipboardClearedCount = 0;

  const mockClipboardAdapter = {
    writeProtectedPan: (pan, ttlSeconds) => {
      clipboardWrites.push({ pan, ttlSeconds, at: currentTimeMs });
      return {
        clearsAt: new Date(currentTimeMs + ttlSeconds * 1000).toISOString(),
        ttlSeconds,
        requestId: `req-${clipboardWrites.length}`,
      };
    },
    clearOwnedContent: () => {
      clipboardClearedCount++;
    },
    dispose: () => {},
  };

  const passkeyMock = createDeterministicPasskeyMock();
  const deviceKeyStore = new CardVaultDeviceKeyStore(vaultDir, credentialStorage);
  const service = new CardVaultService(db, deviceKeyStore, mockClipboardAdapter, {
    nowMs: () => currentTimeMs,
    kdfProfile: { memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: 32 },
    passkeyAdapter: passkeyMock.adapter,
    recoveryBaseDir: recoveryDir,
  });

  return {
    dir,
    dbPath,
    vaultDir,
    recoveryDir,
    db,
    deviceKeyStore,
    service,
    passkeyMock,
    credentialStorage,
    getClock: () => currentTimeMs,
    advanceSteps: (steps) => { currentTimeMs += steps * 30_000; },
    clipboardWrites,
    getClipboardClearedCount: () => clipboardClearedCount,
  };
}


module.exports = { createTestPasskeyVaultEnv };

async function enrollReadyVault(context) {
  const env = await createTestPasskeyVaultEnv(context);
  const enrolled = await env.service.enrollPasskeyCredential({ label: 'Primary iPhone' });
  assert.equal(enrolled.success, true, JSON.stringify(enrolled));
  env.credentialId = enrolled.data.credential.credentialId;
  env.recoveryPassphrase = 'PortableRecoveryPassphrase#2026';
  const backup = await env.service.createPortableRecoveryContainerFile({ recoveryPassphrase: env.recoveryPassphrase });
  assert.equal(backup.success, true, JSON.stringify(backup));
  env.backup = backup.data;
  const verified = await env.service.verifyPortableRecoveryContainerFromDisk({ filePath: env.backup.filePath, recoveryPassphrase: env.recoveryPassphrase, recoveryKeyDisplay: env.backup.recoveryKeyDisplay });
  assert.equal(verified.success, true, JSON.stringify(verified));
  return env;
}
module.exports.enrollReadyVault = enrollReadyVault;
