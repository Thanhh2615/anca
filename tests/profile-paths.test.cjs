const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { resolveAppDataRoot } = require('../.test-build/main/profile-paths.js');

const HOME = 'C:\\Users\\tester';
const ROAMING = path.join(HOME, 'AppData', 'Roaming');

test('keeps an absolute APPDATA value', () => {
  assert.equal(resolveAppDataRoot({ APPDATA: 'C:\\Users\\tester\\AppData\\Roaming' }, HOME), 'C:\\Users\\tester\\AppData\\Roaming');
});

test('falls back to the home roaming folder when APPDATA is missing', () => {
  assert.equal(resolveAppDataRoot({}, HOME), ROAMING);
});

test('rejects relative or corrupted APPDATA values so data never lands in the working directory', () => {
  for (const value of ['.', 'Anca', '', '\u2a38\u8604\u01e6']) {
    const resolved = resolveAppDataRoot({ APPDATA: value }, HOME);
    assert.ok(path.isAbsolute(resolved), `expected absolute path for ${JSON.stringify(value)}`);
    assert.equal(resolved, ROAMING);
  }
});
