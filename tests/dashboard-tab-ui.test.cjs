const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('dashboard renders metrics, quota rows and grouped navigation', () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'dashboard-tab-ui.fixture.cjs')], {
    env, encoding: 'utf8', timeout: 90000, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
