const { test } = require('node:test');
const assert = require('node:assert/strict');
const { IPC_CHANNELS } = require('../.test-build/shared/ipc-events.js');
const { validateIpcArguments } = require('../.test-build/main/ipc-validation.js');

test('IPC schemas accept valid account edits and explicit field clearing', () => {
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.UPDATE_CHATGPT, [12, {
    password: null,
    two_factor_secret: null,
    trial_end_date: null,
    notes: null,
    status: 'ACTIVE',
  }]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.CREATE_CHATGPT_BULK, [[{
    original_email: 'codex@example.com',
  }]]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.CREATE_ANTIGRAVITY, [{
    google_email: 'agy@example.com',
    two_factor_secret: 'JBSWY3DPEHPK3PXP',
    verification_status: 'VERIFIED',
    quota_plan: 'FREE',
    trial_end_date: null,
  }]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.UPDATE_ANTIGRAVITY, [1, {
    two_factor_secret: null,
    trial_end_date: null,
  }]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.UPDATE_CARD, [4, {
    expiry_month_year: null,
    notes: null,
  }]));
});

test('IPC schemas reject invalid identifiers, unexpected fields and oversized bulk input', () => {
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.DELETE_CHATGPT, [0]));
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.UPDATE_CHATGPT, [1, { password: 'x', admin: true }]));
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.CREATE_ANTIGRAVITY_BULK, [Array(1001).fill({
    google_email: 'valid@example.com',
    verification_status: 'VERIFIED',
    quota_plan: 'FREE',
  })]));
});

test('every registered invoke channel has an argument contract', () => {
  assert.throws(() => validateIpcArguments('unknown:channel', []), /No IPC input schema/);
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.RECOMMEND_CARD, [1]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.RECOMMEND_CARD, []));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.CLEAR_ACTIVITY_LOGS, []));
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.CLEAR_ACTIVITY_LOGS, ['unexpected']));
});

test('AI probe accepts the current selection and rejects credentials or invalid efforts', () => {
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.ANCA_AI_PROBE, []));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.ANCA_AI_PROBE, [undefined]));
  const selection = { source: 'omniroute', model: 'cx/gpt-6.1-sol', thinking: 'low' };
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.ANCA_AI_PROBE, [selection]));
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.ANCA_AI_PROBE, [{ ...selection, apiKey: 'unexpected' }]));
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.ANCA_AI_PROBE, [{ ...selection, thinking: 'invalid' }]));
});

test('automatic quota intervals accept only the supported numeric durations', () => {
  for (const seconds of [0, 30, 60, 120, 300]) {
    assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.QUOTA_SET_AUTO_REFRESH, [seconds]));
  }
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.QUOTA_GET_AUTO_REFRESH, [undefined]));
  for (const invalid of [-1, 1, 301, '300', null]) {
    assert.throws(() => validateIpcArguments(IPC_CHANNELS.QUOTA_SET_AUTO_REFRESH, [invalid]));
  }
});

test('Card Vault IPC accepts secret payloads and rejects removed passkey, password, OTP and cutover routes', () => {
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.CARD_VAULT_STORE_NUMBER, [{ cardId: 5, cardUid: 'uid-123', fullPan: '4222222222222' }]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.CARD_VAULT_CREATE_WITH_SECRET, [{ alias: 'Visa', bin_6: '422222', card_last4: '2222', fullPan: '4222222222222' }]));
  for (const channel of [IPC_CHANNELS.CARD_VAULT_REVEAL_NUMBER, IPC_CHANNELS.CARD_VAULT_COPY_NUMBER, IPC_CHANNELS.CARD_VAULT_DELETE_PROTECTED_CARD]) {
    assert.doesNotThrow(() => validateIpcArguments(channel, [{ cardId: 5, cardUid: 'uid-123' }]));
    assert.throws(() => validateIpcArguments(channel, [{ cardId: 5, cardUid: 'uid-123', masterPassword: 'unused-password', otpToken: '123456' }]));
  }
  for (const route of ['begin-setup', 'confirm-setup', 'cancel-setup', 'begin-recovery', 'confirm-recovery', 'cancel-recovery', 'change-password', 'cutover-v2', 'enroll-passkey', 'cancel-passkey', 'revoke-passkey', 'reset-vault']) {
    assert.throws(() => validateIpcArguments(`card-vault:${route}`, []), /No IPC input schema/);
    assert.equal(Object.values(IPC_CHANNELS).includes(`card-vault:${route}`), false);
  }
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.CARD_VAULT_RESTORE_FROM_CONTAINER, [{ recoveryPassphrase: 'long-passphrase-here', recoveryKeyDisplay: 'ABCD-EFGH-JKLM-NPQR', fallbackMasterPassword: 'unused' }]));
});

test('Claude quota and login IPC channels validate provider and sessionKey payloads', () => {
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.QUOTA_GET_ACCOUNTS, ['claude']));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.QUOTA_CREATE_ACCOUNT, [{
    provider: 'claude',
    name: 'claude@example.com',
    cookie: 'sessionKey=sk-ant-sid02-1234567890abcdef',
  }]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.QUOTA_SYNC_CLAUDE2API, []));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.QUOTA_LOGIN_CLAUDE, [{ emailHint: 'claude@example.com', accountId: 5 }]));
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.QUOTA_IMPORT_CLAUDE_SESSION, ['sk-ant-sid02-1234567890abcdef', { emailHint: 'claude@example.com' }]));
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.QUOTA_IMPORT_CLAUDE_SESSION, ['']));
});
