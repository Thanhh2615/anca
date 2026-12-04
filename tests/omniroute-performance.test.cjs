const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('OmniRoute retains hidden activity without rendering and batches visible logs', { timeout: 25000 }, () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-performance-'));
  const env = { ...process.env, ANCA_PERFORMANCE_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'omniroute-performance.fixture.cjs')], {
      env, encoding: 'utf8', timeout: 22000, windowsHide: true,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    console.log(result.stdout.trim());
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
