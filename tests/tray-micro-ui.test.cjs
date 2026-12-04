const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Micro keeps quota, request metadata and controls visible throughout resizing', { timeout: 40000 }, () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-tray-micro-'));
  const env = { ...process.env, ANCA_TRAY_MICRO_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'tray-micro-ui.fixture.cjs')], {
      env, encoding: 'utf8', timeout: 35000, windowsHide: true,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
