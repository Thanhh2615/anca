const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { watchCockpitChanges } = require(path.resolve(__dirname, process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build', 'main/cockpit-watch.js'));
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

test('Cockpit changes invalidate snapshots without reacting to logs or continuing after disposal', { timeout: 12000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-watch-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'codex_accounts'));
  await fs.mkdir(path.join(root, 'accounts'));
  const state = { notifications: 0 };
  const dispose = watchCockpitChanges(() => state.notifications++, root);
  t.after(dispose);
  await fs.writeFile(path.join(root, 'unrelated.log'), 'ignored');
  await delay(700);
  assert.equal(state.notifications, 0);
  await fs.writeFile(path.join(root, 'codex_accounts', 'account-1.json'), '{}');
  await fs.writeFile(path.join(root, 'codex_local_access.json'), '{}');
  // The production watcher batches bursts for 2500 ms.
  await delay(3100);
  assert.equal(state.notifications, 1);
  await fs.writeFile(path.join(root, 'accounts.json'), '{}');
  await fs.writeFile(path.join(root, 'accounts', 'agy-1.json'), '{}');
  await delay(3100);
  assert.equal(state.notifications, 2);
  dispose();
  await fs.writeFile(path.join(root, 'codex_local_access.json'), '{"changed":true}');
  await delay(700);
  assert.equal(state.notifications, 2);
});
