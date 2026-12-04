const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('Codex expiry action updates the existing column and Antigravity has no duplicate inventory sync button', { timeout: 25000 }, () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'codex-expiry-ui.fixture.cjs')], {
    env, encoding: 'utf8', timeout: 22000, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
