const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readCockpitAccounts } = require(path.resolve(__dirname, process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build', 'main/cockpit-client.js'));

test('Cockpit subscription dates use the local calendar and invalid dates do not remove inventory', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-expiry-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'accounts.json'), '{"accounts":[]}');
  const instant = Date.parse('2026-11-15T23:30:00Z');
  const local = new Date(instant);
  const expected = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
  const values = ['2026-11-15T23:30:00Z', instant / 1000, instant, String(instant / 1000), '2026-12-01', null, 'bad-date', '2026-02-30', {}, 0];
  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({ accounts: values.map((value, index) => ({
    id: `account-${index}`, email: `person${index}@example.com`, subscription_active_until: value,
  })) }));
  const result = await readCockpitAccounts(root);
  assert.equal(result.accounts.length, values.length);
  assert.deepEqual(result.accounts.map(account => account.subscriptionEndDate ?? null),
    [expected, expected, expected, expected, '2026-12-01', null, null, null, null, null]);
});

test('Cockpit metadata imports both indexes and strips private fields', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'accounts.json'), JSON.stringify({ accounts: [
    { id: 'agy-1', email: ' Person@Example.com ', token: 'private-do-not-return' },
  ] }));
  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({ accounts: [
    { id: 'codex-1', email: 'Person@Example.com', plan_type: ' plus ', tokens: 'private-do-not-return' },
  ] }));
  const result = await readCockpitAccounts(root);
  assert.deepEqual(result, { accounts: [
    { provider: 'antigravity', id: 'agy-1', email: 'person@example.com', plan: null },
    { provider: 'codex', id: 'codex-1', email: 'person@example.com', plan: 'plus' },
  ], warnings: [], codexReadable: true, inventoryComplete: true });
  assert.equal(JSON.stringify(result).includes('private-do-not-return'), false);
});

test('Cockpit keeps distinct IDs sharing an email and warns about conflicting plans', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'accounts.json'), '{"accounts":[]}');
  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({ accounts: [
    { id: 'workspace-1', email: 'person@example.com', plan_type: 'plus' },
    { id: 'workspace-2', email: 'PERSON@example.com', plan_type: 'team' },
    { id: 'workspace-1', email: 'person@example.com', plan_type: 'plus' },
  ] }));
  const result = await readCockpitAccounts(root);
  assert.equal(result.accounts.length, 2);
  assert.deepEqual(result.accounts.map((account) => account.id), ['workspace-1', 'workspace-2']);
  assert.deepEqual(result.accounts.map((account) => account.plan), [null, null]);
  assert.equal(result.warnings.length, 2);
});

test('Cockpit skips malformed rows and survives one corrupt index without leaking content', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'accounts.json'), '{secret-invalid-json');
  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({ accounts: [
    { id: '../../unsafe', email: 'person@example.com' },
    { id: 'bad-email', email: 'secret-invalid-email' },
    { id: 'valid', email: 'valid@example.com' },
  ] }));
  const result = await readCockpitAccounts(root);
  assert.equal(result.accounts.length, 1);
  assert.equal(result.accounts[0].id, 'valid');
  assert.equal(result.warnings.length, 3);
  assert.equal(JSON.stringify(result).includes('secret-invalid'), false);
});

test('Cockpit bounds bytes and row count and returns sanitized error when neither index is readable', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'accounts.json'), ' '.repeat(2 * 1024 * 1024 + 1));
  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({ accounts: Array(1001).fill({}) }));
  await assert.rejects(readCockpitAccounts(root), { message: 'Không đọc được danh sách tài khoản Cockpit.' });
});

test('Cockpit distinguishes an unreadable Codex index from an empty Codex inventory', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-codex-error-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'accounts.json'), '{"accounts":[]}');
  await fs.writeFile(path.join(root, 'codex_accounts.json'), 'invalid-json');
  const failed = await readCockpitAccounts(root);
  assert.equal(failed.codexReadable, false);
  await fs.writeFile(path.join(root, 'codex_accounts.json'), '{"accounts":[]}');
  assert.equal((await readCockpitAccounts(root)).codexReadable, true);
});

test('Cockpit launch uses an installed executable without shell and sanitizes child failure', async (t) => {
  const { EventEmitter } = require('node:events');
  const childProcess = require('node:child_process');
  const { openCockpitTools } = require(path.resolve(__dirname, process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build', 'main/cockpit-client.js'));
  const statCalls = [];
  const spawnCalls = [];
  t.mock.method(fs, 'stat', async (filePath) => {
    statCalls.push(filePath);
    return { isFile: () => true };
  });
  t.mock.method(childProcess, 'spawn', (...args) => {
    spawnCalls.push(args);
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit('spawn'));
    return child;
  });
  assert.deepEqual(await openCockpitTools(), { success: true });
  assert.equal(spawnCalls.length, 1);
  assert.equal(spawnCalls[0][0], path.join(process.env.ProgramFiles, 'Cockpit Tools', 'cockpit-tools.exe'));
  assert.deepEqual(spawnCalls[0][1], []);
  assert.deepEqual(spawnCalls[0][2], { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
  assert.ok(statCalls.every((filePath) => filePath.endsWith(path.join('Cockpit Tools', 'cockpit-tools.exe'))));
  t.mock.method(childProcess, 'spawn', () => {
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('error', new Error('secret-error-detail')));
    return child;
  });
  assert.deepEqual(await openCockpitTools(), { success: false, error: 'Không mở được Cockpit Tools.' });
});

test('Cockpit health probe classifies Codex and Antigravity detail files including AES-GCM envelopes', async (t) => {
  const crypto = require('node:crypto');
  const { probeCockpitAccount } = require(path.resolve(__dirname, process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build', 'main/cockpit-client.js'));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-probe-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'codex_accounts'));
  await fs.mkdir(path.join(root, 'accounts'));

  const key = crypto.randomBytes(32);
  await fs.writeFile(path.join(root, 'secure-account-storage.key'), key.toString('base64'));
  const encrypt = (kind, payload) => {
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()]);
    return JSON.stringify({ version: 1, kind, algorithm: 'AES-256-GCM', nonce: nonce.toString('base64'), ciphertext: ciphertext.toString('base64') });
  };

  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({ accounts: [
    { id: 'codex-alive', email: 'alive@example.com', plan_type: 'plus' },
    { id: 'codex-exhausted', email: 'exhausted@example.com', plan_type: 'pro' },
    { id: 'codex-reauth', email: 'reauth@example.com', plan_type: 'team' },
    { id: 'codex-dead', email: 'dead@example.com', plan_type: 'plus' },
    { id: 'codex-dup-1', email: 'dup@example.com', plan_type: 'plus' },
    { id: 'codex-dup-2', email: 'dup@example.com', plan_type: 'team' },
  ] }));
  await fs.writeFile(path.join(root, 'codex_accounts', 'codex-alive.json'), encrypt('codex', {
    id: 'codex-alive', email: 'alive@example.com', plan_type: 'plus', usage_updated_at: 1793763000,
    quota: { hourly_percentage: 80, weekly_percentage: 60 },
  }));
  await fs.writeFile(path.join(root, 'codex_accounts', 'codex-exhausted.json'), JSON.stringify({
    id: 'codex-exhausted', email: 'exhausted@example.com', plan_type: 'pro', usage_updated_at: 1793763100,
    quota: { hourly_percentage: 0, weekly_percentage: 40 },
  }));
  await fs.writeFile(path.join(root, 'codex_accounts', 'codex-reauth.json'), JSON.stringify({
    id: 'codex-reauth', email: 'reauth@example.com', plan_type: 'team', requires_reauth: true, usage_updated_at: 1793763200,
  }));
  await fs.writeFile(path.join(root, 'codex_accounts', 'codex-dead.json'), JSON.stringify({
    id: 'codex-dead', email: 'dead@example.com', plan_type: 'plus', quota_error: { code: 'account_deactivated', message: 'Account deactivated' },
  }));

  await fs.writeFile(path.join(root, 'accounts.json'), JSON.stringify({ accounts: [
    { id: 'agy-pro', email: 'agy-pro@example.com' },
    { id: 'agy-dead', email: 'agy-dead@example.com' },
    { id: 'agy-disabled', email: 'agy-disabled@example.com' },
  ] }));
  await fs.writeFile(path.join(root, 'accounts', 'agy-pro.json'), encrypt('antigravity', {
    id: 'agy-pro', email: 'agy-pro@example.com', usage_updated_at: 1793763300,
    quota: { subscription_tier: 'g1-pro-tier', is_forbidden: false, last_updated: 1793763300, models: [{ name: 'gemini-3.8-flash', percentage: 99 }] },
  }));
  await fs.writeFile(path.join(root, 'accounts', 'agy-dead.json'), encrypt('antigravity', {
    id: 'agy-dead', email: 'agy-dead@example.com', usage_updated_at: 1793763400,
    quota: { subscription_tier: 'g1-pro-tier', is_forbidden: true },
  }));
  await fs.writeFile(path.join(root, 'accounts', 'agy-disabled.json'), JSON.stringify({
    id: 'agy-disabled', email: 'agy-disabled@example.com', disabled: true,
  }));

  const codexAlive = await probeCockpitAccount('codex', 'alive@example.com', root);
  assert.equal(codexAlive.status, 'ALIVE');
  assert.equal(codexAlive.health, 'VERIFIED');
  assert.equal(codexAlive.plan, 'Plus');
  assert.equal(codexAlive.checkedAt, new Date(1793763000 * 1000).toISOString());

  const codexExhausted = await probeCockpitAccount('codex', 'exhausted@example.com', root);
  assert.equal(codexExhausted.status, 'ALIVE');
  assert.equal(codexExhausted.health, 'QUOTA_LIMITED');
  assert.equal(codexExhausted.plan, 'Pro');

  const codexReauth = await probeCockpitAccount('codex', 'reauth@example.com', root);
  assert.equal(codexReauth.status, 'UNKNOWN');
  assert.equal(codexReauth.health, 'AUTH_REQUIRED');
  assert.equal(codexReauth.plan, 'Team');

  const codexDead = await probeCockpitAccount('codex', 'dead@example.com', root);
  assert.equal(codexDead.status, 'DIE');
  assert.equal(codexDead.health, 'BLOCKED');

  const codexDup = await probeCockpitAccount('codex', 'dup@example.com', root);
  assert.equal(codexDup.status, 'UNKNOWN');
  assert.equal(codexDup.health, 'AMBIGUOUS');

  const codexMissing = await probeCockpitAccount('codex', 'missing@example.com', root);
  assert.equal(codexMissing.status, 'UNKNOWN');
  assert.equal(codexMissing.health, 'MISSING');

  const agyPro = await probeCockpitAccount('antigravity', 'agy-pro@example.com', root);
  assert.equal(agyPro.status, 'ALIVE');
  assert.equal(agyPro.health, 'VERIFIED');
  assert.equal(agyPro.plan, 'PRO');
  assert.equal(agyPro.checkedAt, new Date(1793763300 * 1000).toISOString());

  const agyDead = await probeCockpitAccount('antigravity', 'agy-dead@example.com', root);
  assert.equal(agyDead.status, 'DIE');
  assert.equal(agyDead.health, 'BLOCKED');
  assert.equal(agyDead.plan, 'PRO');

  const agyDisabled = await probeCockpitAccount('antigravity', 'agy-disabled@example.com', root);
  assert.equal(agyDisabled.status, 'UNKNOWN');
  assert.equal(agyDisabled.health, 'DISABLED');
});
