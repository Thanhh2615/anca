const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('the shell paints without waiting for data and OmniRoute startup messages stay truthful', { timeout: 45000 }, () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-startup-experience-'));
  const env = { ...process.env, ANCA_STARTUP_EXPERIENCE_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'startup-experience.fixture.cjs')], {
      env, encoding: 'utf8', timeout: 40000, windowsHide: true,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
