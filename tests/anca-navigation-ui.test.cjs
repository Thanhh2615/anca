const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

test('Pi Workers route is absent and legacy hash falls back to dashboard', () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-navigation-test-'));
  const env = { ...process.env, ANCA_NAVIGATION_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'anca-navigation-ui.fixture.cjs')], {
      env, encoding: 'utf8', timeout: 30000, windowsHide: true,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const app = fs.readFileSync(path.join(__dirname, '../src/renderer/App.tsx'), 'utf8');
    assert.doesNotMatch(app, /PiWorkersTab|pi-workers/);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
