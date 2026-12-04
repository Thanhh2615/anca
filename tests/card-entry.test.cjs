const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCardExpiry } = require('../.test-build/shared/card-expiry.js');
const { parseIpcArguments, validateIpcArguments } = require('../.test-build/main/ipc-validation.js');
const { IPC_CHANNELS } = require('../.test-build/shared/ipc-events.js');
const { parseCardText } = require('../.test-build/shared/bin-lookup.js');

test('Smart Paste keeps the full expiry year and separates a formatted card from its date', () => {
  for (const input of ['4111111111111111|10/2031', '4111 1111 1111 1111 10/31']) {
    const card = parseCardText(input);
    assert.equal(card.success, true);
    assert.equal(card.bin_6, '411111');
    assert.equal(card.card_last4, '1111');
    assert.equal(card.expiry_month_year, '10/31');
  }
});

test('card expiry normalizes compact and separated dates without extracting digits from a PAN', () => {
  for (const value of ['1031', '10/31', '10/2031', '102031', ' 10 / 31 ', '10-31']) {
    assert.equal(normalizeCardExpiry(value), '10/31');
  }
  assert.equal(normalizeCardExpiry(''), '');
  for (const value of ['1331', '0031', '103', '4111111111111111', '10/20310', 'x1031']) {
    assert.equal(normalizeCardExpiry(value), null);
  }
});

test('card create, protected create and edit normalize expiry at the IPC boundary', () => {
  const card = { alias: 'Expiry fixture', bin_6: '411111', card_last4: '1111', expiry_month_year: '1031' };
  for (const channel of [IPC_CHANNELS.CREATE_CARD, IPC_CHANNELS.CARD_VAULT_CREATE_WITH_SECRET]) {
    const [parsed] = parseIpcArguments(channel, [card]);
    assert.equal(parsed.expiry_month_year, '10/31');
  }
  assert.equal(parseIpcArguments(IPC_CHANNELS.UPDATE_CARD, [1, { expiry_month_year: '1031' }])[1].expiry_month_year, '10/31');
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.UPDATE_CARD, [1, { expiry_month_year: '1331' }]));
});

test('card IPC accepts only supported funding types for both create paths and edits', () => {
  for (const funding_type of ['CREDIT', 'DEBIT', 'HYBRID']) {
    const card = { alias: 'Funding fixture', bin_6: '411111', card_last4: '1111', funding_type };
    for (const channel of [IPC_CHANNELS.CREATE_CARD, IPC_CHANNELS.CARD_VAULT_CREATE_WITH_SECRET]) {
      assert.equal(parseIpcArguments(channel, [card])[0].funding_type, funding_type);
    }
    assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.UPDATE_CARD, [1, { funding_type }]));
  }
  assert.doesNotThrow(() => validateIpcArguments(IPC_CHANNELS.UPDATE_CARD, [1, { funding_type: null }]));
  assert.throws(() => validateIpcArguments(IPC_CHANNELS.UPDATE_CARD, [1, { funding_type: 'VISA' }]));
});
