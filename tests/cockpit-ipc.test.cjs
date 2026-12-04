const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseIpcArguments } = require(path.resolve(__dirname, process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build', 'main/ipc-validation.js'));

test('Cockpit snapshot IPC applies bounded defaults and rejects command or filesystem injection', () => {
  assert.deepEqual(parseIpcArguments('cockpit:get-control-snapshot', []), [{ offset: 0, limit: 20, search: '' }]);
  assert.deepEqual(parseIpcArguments('cockpit:get-control-snapshot', [{ offset: 20, limit: 50, search: ' work ' }]), [{ offset: 20, limit: 50, search: 'work' }]);
  for (const input of [{ limit: 51 }, { offset: -1 }, { search: 'x'.repeat(255) }, { root: 'C:/private' }, { command: 'setPoolMembers' }]) {
    assert.throws(() => parseIpcArguments('cockpit:get-control-snapshot', [input]));
  }
});

test('Cockpit refresh IPC accepts no parameters', () => {
  assert.deepEqual(parseIpcArguments('cockpit:request-refresh', []), []);
  assert.throws(() => parseIpcArguments('cockpit:request-refresh', [{ port: 1234, token: 'untrusted' }]));
});

test('Codex expiry sync IPC accepts no filesystem or provider parameters', () => {
  assert.deepEqual(parseIpcArguments('cockpit:sync-expiry', []), []);
  assert.throws(() => parseIpcArguments('cockpit:sync-expiry', [{ root: 'C:/private', token: 'untrusted' }]));
});
