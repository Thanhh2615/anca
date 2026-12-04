const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('custom tray menu delivers real renderer clicks through preload and reports scan results', { timeout: 30000 }, () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'tray-menu.fixture.cjs')], {
    env, encoding: 'utf8', timeout: 25000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
