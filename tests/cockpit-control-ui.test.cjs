const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Cockpit panel preserves quota meaning, account identities and explicit native actions', { timeout: 30000 }, () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-ui-'));
  try {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'cockpit-control-ui.fixture.cjs')], {
      encoding: 'utf8', timeout: 25000, windowsHide: true,
      env: { ...process.env, ANCA_COCKPIT_UI_PROFILE: profile },
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
