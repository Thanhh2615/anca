const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

test('Pi UI preserves unsaved config, refreshes live tools and stops polling on unmount', () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-ui-test-'));
  const env = { ...process.env, ANCA_UI_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'pi-workers-ui.fixture.cjs')], {
    env, encoding: 'utf8', timeout: 35000, windowsHide: true,
  });
  fs.rmSync(profile, { recursive: true, force: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
