const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('only a main-frame load failure marks the OmniRoute tab as offline', { timeout: 40000 }, () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'anca-omniroute-failure-'));
  const env = { ...process.env, ANCA_OMNIROUTE_FAILURE_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'omniroute-failure-overlay.fixture.cjs')], {
      env, encoding: 'utf8', timeout: 35000, windowsHide: true,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
