const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Quota tab switches to Cockpit, receives native changes and retains data on a failed read', { timeout: 30000 }, () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-tab-'));
  try {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'cockpit-quota-tab.fixture.cjs')], {
      encoding: 'utf8', timeout: 25000, windowsHide: true,
      env: { ...process.env, ANCA_COCKPIT_TAB_PROFILE: profile },
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
