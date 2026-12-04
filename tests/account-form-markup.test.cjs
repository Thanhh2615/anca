const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('account modal markup keeps label/control contract through FormField', () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'account-form-markup.fixture.cjs')], {
    env, encoding: 'utf8', timeout: 90000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
