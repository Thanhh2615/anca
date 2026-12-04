const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
test('native enrollment reaches Windows WebAuthn without a worker type or ABI error', { skip: process.platform !== 'win32', timeout: 10000 }, async () => {
  const { Win32NativePasskeyAdapter } = require('../.test-build/main/card-vault-passkey.js');
  const adapter = new Win32NativePasskeyAdapter();
  const cancellationId = adapter.allocateCancellationId();
  const cancelTimer = setInterval(() => adapter.cancelOperation(cancellationId), 100);
  try {
    await adapter.makeCredential({ rpId: 'anca.local', rpName: 'Anca native test', userId: crypto.randomBytes(16), userName: 'native-test', userDisplayName: 'Native regression test', challengeBytes: crypto.randomBytes(32), timeoutMs: 1000 }, cancellationId);
    assert.fail('Unattended enrollment must not create a credential');
  } catch (error) {
    assert.ok(['PASSKEY_CANCELED', 'PASSKEY_NOT_SUPPORTED'].includes(error.code), error.stack);
  } finally {
    clearInterval(cancelTimer);
  }
});

test('native assertion reaches Windows with a credential list and PRF salt', { skip: process.platform !== 'win32', timeout: 10000 }, async () => {
  const { Win32NativePasskeyAdapter } = require('../.test-build/main/card-vault-passkey.js');
  const adapter = new Win32NativePasskeyAdapter();
  const cancellationId = adapter.allocateCancellationId();
  const cancelTimer = setInterval(() => adapter.cancelOperation(cancellationId), 100);
  try {
    await adapter.getAssertion({ rpId: 'anca.local', challengeBytes: crypto.randomBytes(32), allowCredentialIds: [crypto.randomBytes(32).toString('base64')], prfSalt32: crypto.randomBytes(32), timeoutMs: 1000 }, cancellationId);
    assert.fail('Unknown credential must not authenticate');
  } catch (error) {
    assert.ok(['PASSKEY_CANCELED', 'PASSKEY_NOT_SUPPORTED'].includes(error.code), error.stack);
  } finally { clearInterval(cancelTimer); }
});
