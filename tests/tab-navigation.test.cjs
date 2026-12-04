const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('native Back and Forward navigate the actual application tabs without reloading', () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'tab-navigation.fixture.cjs')], {
    env, encoding: 'utf8', timeout: 25000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('Windows mouse Back and Forward commands navigate application tabs', { skip: process.platform !== 'win32' }, () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [path.join(__dirname, 'tab-navigation.fixture.cjs'), '--mouse-buttons'], {
    env, encoding: 'utf8', timeout: 70000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
