const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const waitFor = async (predicate, timeoutMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for cockpit display publisher.');
};

const createSnapshot = name => ({
  totalAccounts: 1,
  accounts: [{ id: 1, name, provider: 'codex', status: 'OK', checkedAt: 123, limits: [] }],
  recentCalls: [],
  checking: false,
  cockpitRefreshing: false,
  checkResult: null,
  cockpit: null,
});

const createPoolAccount = (index, overrides = {}) => ({
  id: `pool-${index}`,
  email: `pool-${index}@example.com`,
  accountId: `PRIVATE_ACCOUNT_ID_${index}`,
  organizationId: `PRIVATE_ORG_ID_${index}`,
  accountName: `PRIVATE_ACCOUNT_NAME_${index}`,
  plan: 'plus',
  subscriptionEndsAt: 1_800_000_000_000,
  subscriptionCheckedAt: 1_700_000_000_000,
  subscriptionQueryFailed: false,
  quotaUpdatedAt: 1_699_999_999_000,
  primary: { remainingPercent: 80, resetAt: 1_700_010_000_000, windowMinutes: 300 },
  secondary: { remainingPercent: 60, resetAt: 1_700_500_000_000, windowMinutes: 10080 },
  resetCredits: 12,
  requiresReauth: false,
  quotaError: false,
  stale: false,
  inPool: true,
  paused: false,
  isOAuthRepresentative: index === 0,
  detailAvailable: true,
  ...overrides,
});

const writeCommandAtomic = (dir, payload) => {
  const commandPath = path.join(dir, 'cockpit-command.json');
  const tmpPath = `${commandPath}.tmp`;
  fs.writeFileSync(tmpPath, typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  fs.renameSync(tmpPath, commandPath);
  return commandPath;
};

test('cockpit display projection copies only the shared contract and excludes credentials', () => {
  const { createCockpitDisplaySnapshot } = require('../.test-build/main/cockpit-display.js');
  const longRoutingStrategy = 'least_used_'.repeat(10);
  const longEmail = `${'a'.repeat(260)}@example.com`;
  const snapshot = {
    totalAccounts: 2,
    accounts: [{
      id: 7, name: 'Work account', provider: 'codex', status: 'OK', checkedAt: 123,
      apiKey: 'PRIVATE_KEY', cookie: 'PRIVATE_COOKIE',
      limits: [
        { label: '5 giờ', remaining: 0, cap: 20, remainingPercent: 0, unit: 'usd', resetAt: 456, raw: 'PRIVATE_LIMIT' },
        { label: 'Tuần', remaining: 30, cap: 100, remainingPercent: 30, unit: 'percent', resetAt: null },
        { label: 'Unknown window', remaining: 1, cap: 1, remainingPercent: 100, unit: 'percent', resetAt: null },
      ],
    }],
    recentCalls: [{
      id: 'call-1', model: 'model-x', route: 'route-a', package: 'Package A', account: 'work@example.com',
      timestamp: '2026-11-04T01:00:00Z', status: '200', tokens: 999, durationMs: 2000,
      output_tokens: 50, request_duration_ms: 2000, usage_provenance: 'reported',
      output_timing: {
        version: 1, source: 'gateway_sse_output', boundary: 'first_to_last_output',
        generationMs: 1000, outputEvents: 3, complete: true,
        usageSource: 'reported', tokenScope: 'observed_output',
      },
      authorization: 'Bearer PRIVATE_TOKEN', rawResponse: 'PRIVATE_RESPONSE',
    }],
    checking: true,
    cockpitRefreshing: true,
    checkResult: null,
    cockpit: {
      observedAt: 1,
      total: 32,
      offset: 0,
      limit: 50,
      accounts: [
        createPoolAccount(0, { email: longEmail }),
        { email: 'PRIVATE_EMAIL' },
        ...Array.from({ length: 31 }, (_, idx) => createPoolAccount(idx + 1, { paused: idx === 1 })),
      ],
      pool: {
        configured: true, enabled: true, endpoint: 'http://private-endpoint', accessScope: 'PRIVATE_SCOPE',
        routingStrategy: longRoutingStrategy, memberCount: 3, pausedCount: 1,
        oauthRepresentativeId: 'PRIVATE_ID', oauthRepresentativeEmail: 'PRIVATE_EMAIL',
        connection: 'ONLINE', warnings: ['PRIVATE_WARNING'],
        quota: {
          accountCount: 3, availableAccountCount: 2,
          abnormalAccountCount: 1, cooldownAccountCount: 2, missingAccountCount: 77,
          fiveHourRemainingPercent: 0, fiveHourCapacityPercent: 300,
          weeklyRemainingPercent: 250, weeklyCapacityPercent: 300,
          updatedAt: 1_699_999_999_500, stale: false,
        },
      },
      capabilities: { requestRefresh: true, editPool: false, bindOAuth: false },
      warnings: ['PRIVATE_WARNING'],
    },
  };

  const display = createCockpitDisplaySnapshot(snapshot, 1_700_000_000_000);

  assert.equal(display.version, 1);
  assert.equal(display.updatedAt, 1_700_000_000_000);
  assert.equal(display.totalAccounts, 2);
  assert.equal(display.checking, true);
  assert.equal(display.cockpitRefreshing, true);
  assert.deepEqual(display.accounts[0].limits.map(limit => limit.kind), ['fiveHour', 'weekly']);
  assert.equal(display.accounts[0].limits[0].remaining, 0);
  assert.deepEqual(display.recentCalls[0].speed, { value: 50, kind: 'gateway-output' });
  assert.equal(display.recentCalls[0].tokens, 999);
  assert.equal(display.cockpit.connection, 'ONLINE');
  assert.equal(display.cockpit.routingStrategy, longRoutingStrategy.slice(0, 64));
  assert.equal(display.cockpit.memberCount, 3);
  assert.equal(display.cockpit.pausedCount, 1);
  assert.deepEqual(display.cockpit.quota, {
    accountCount: 3, availableAccountCount: 2,
    abnormalAccountCount: 1, cooldownAccountCount: 2, missingAccountCount: 77,
    fiveHourRemainingPercent: 0, fiveHourCapacityPercent: 300,
    weeklyRemainingPercent: 250, weeklyCapacityPercent: 300,
    updatedAt: 1_699_999_999_500, stale: false,
  });
  assert.equal(display.cockpit.accounts.length, 30, 'pool accounts must be capped at 30');
  assert.deepEqual(display.cockpit.accounts[0], {
    id: 'pool-0',
    email: longEmail.slice(0, 256),
    plan: 'plus',
    subscriptionEndsAt: 1_800_000_000_000,
    quotaUpdatedAt: 1_699_999_999_000,
    fiveHour: { remainingPercent: 80, resetAt: 1_700_010_000_000 },
    weekly: { remainingPercent: 60, resetAt: 1_700_500_000_000 },
    requiresReauth: false,
    quotaError: false,
    stale: false,
    inPool: true,
    paused: false,
    isOAuthRepresentative: true,
  });
  assert.doesNotMatch(
    JSON.stringify(display),
    /PRIVATE_|accountId|organizationId|accountName|resetCredits|windowMinutes|apiKey|cookie|authorization|rawResponse|endpoint|accessScope|warnings/,
  );
});

test('cockpit display ages cached pool quota even when exports keep updating', () => {
  const { createCockpitDisplaySnapshot } = require('../.test-build/main/cockpit-display.js');
  const observedAt = 1_700_000_000_000;
  const source = createSnapshot('Cached account');
  source.cockpit = { pool: { enabled: true, connection: 'ONLINE', quota: {
    accountCount: 2, availableAccountCount: 1,
    fiveHourRemainingPercent: 100, fiveHourCapacityPercent: 200,
    weeklyRemainingPercent: 100, weeklyCapacityPercent: 200,
    updatedAt: observedAt - 900_000, stale: false,
  } } };
  assert.equal(createCockpitDisplaySnapshot(source, observedAt).cockpit.quota.stale, false);
  assert.equal(createCockpitDisplaySnapshot(source, observedAt + 1).cockpit.quota.stale, true);
  assert.equal(source.cockpit.pool.quota.stale, false, 'projection must not mutate the cached source');
  source.cockpit.pool.quota.updatedAt = null;
  assert.equal(createCockpitDisplaySnapshot(source, observedAt).cockpit.quota.stale, true);
  source.cockpit.pool.quota.updatedAt = observedAt + 1;
  assert.equal(createCockpitDisplaySnapshot(source, observedAt).cockpit.quota.stale, true);
});

test('cockpit display publisher writes atomically, updates while hidden and stops after disposal', async (context) => {
  const { startCockpitDisplayPublisher } = require('../.test-build/main/cockpit-display.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-display-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const displayPath = path.join(directory, 'integrations', 'cockpit-display.json');
  const sourceState = { current: createSnapshot('Initial'), reads: 0 };
  const warnings = [];
  const publisher = startCockpitDisplayPublisher({
    displayPath,
    intervalMs: 20,
    now: () => 1_700_000_000_000,
    readSnapshot: () => { sourceState.reads++; return sourceState.current; },
    onError: error => warnings.push(error),
  });

  await waitFor(() => fs.existsSync(displayPath));
  assert.equal(JSON.parse(fs.readFileSync(displayPath, 'utf8')).accounts[0].name, 'Initial');
  sourceState.current = createSnapshot('Timer update');
  await waitFor(() => JSON.parse(fs.readFileSync(displayPath, 'utf8')).accounts[0].name === 'Timer update');

  assert.deepEqual(fs.readdirSync(path.dirname(displayPath)), ['cockpit-display.json']);
  assert.deepEqual(warnings, []);
  await publisher.dispose();
  await publisher.dispose();
  const readsAfterDispose = sourceState.reads;
  const finalContent = fs.readFileSync(displayPath, 'utf8');
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(sourceState.reads, readsAfterDispose, 'disposed publisher must not invoke its snapshot callback again');
  assert.equal(fs.readFileSync(displayPath, 'utf8'), finalContent, 'disposed publisher must not rewrite the display file');
});

test('cockpit display trims cockpit.accounts and recentCalls before failing on the 128 KiB byte limit', async (context) => {
  const {
    createCockpitDisplaySnapshot,
    serializeCockpitDisplaySnapshot,
    startCockpitDisplayPublisher,
    MAX_DISPLAY_BYTES,
  } = require('../.test-build/main/cockpit-display.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-trim-'));
  const displayPath = path.join(directory, 'cockpit-display.json');
  const longText = '\u0000'.repeat(256);
  const snapshot = createSnapshot(longText);
  snapshot.accounts = Array.from({ length: 50 }, (_, index) => ({ ...snapshot.accounts[0], id: index + 1 }));
  snapshot.recentCalls = Array.from({ length: 10 }, (_, index) => ({
    id: String(index), model: longText, route: longText, package: longText, account: longText,
    timestamp: '2026-11-04T01:00:00Z', status: '200',
  }));
  snapshot.cockpit = {
    observedAt: 1_700_000_000_000,
    total: 30,
    offset: 0,
    limit: 50,
    accounts: Array.from({ length: 30 }, (_, index) => createPoolAccount(index, { email: longText })),
    pool: {
      configured: true,
      enabled: true,
      endpoint: null,
      accessScope: null,
      routingStrategy: 'round_robin',
      memberCount: 30,
      pausedCount: 0,
      oauthRepresentativeId: null,
      oauthRepresentativeEmail: null,
      connection: 'ONLINE',
      quota: {
        accountCount: 30,
        availableAccountCount: 30,
        abnormalAccountCount: 0,
        cooldownAccountCount: 0,
        missingAccountCount: 0,
        fiveHourRemainingPercent: 3000,
        fiveHourCapacityPercent: 3000,
        weeklyRemainingPercent: 3000,
        weeklyCapacityPercent: 3000,
        updatedAt: 1_700_000_000_000,
        stale: false,
      },
    },
    capabilities: { requestRefresh: false, editPool: false, bindOAuth: false },
    warnings: [],
  };

  const fullBytes = Buffer.byteLength(JSON.stringify(createCockpitDisplaySnapshot(snapshot, 1_700_000_000_000)), 'utf8');
  assert.ok(fullBytes > MAX_DISPLAY_BYTES, 'fixture must exceed 128 KiB before trimming');

  const warnings = [];
  const publisher = startCockpitDisplayPublisher({
    displayPath,
    now: () => 1_700_000_000_000,
    readSnapshot: () => snapshot,
    onError: error => warnings.push(error),
  });
  context.after(async () => {
    await publisher.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  await waitFor(() => fs.existsSync(displayPath));
  await publisher.dispose();
  assert.deepEqual(warnings, [], 'recoverable oversized payload should trim rather than fail');
  const raw = fs.readFileSync(displayPath, 'utf8');
  assert.ok(Buffer.byteLength(raw, 'utf8') <= MAX_DISPLAY_BYTES, 'published display must stay <= 128 KiB');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.accounts.length, 50);
  assert.ok(parsed.cockpit.accounts.length < 30 || parsed.recentCalls.length < 10);

  const untrimmable = createCockpitDisplaySnapshot(snapshot, 1_700_000_000_000);
  assert.throws(
    () => serializeCockpitDisplaySnapshot(untrimmable, 2048),
    /128 KiB/,
    'serializer must still throw when core payload exceeds byte limit after trimming secondary arrays',
  );
});

test('cockpit display consumes open-app and refresh-all commands with cooldown, replay, expiry and dispose guards', async (context) => {
  const { startCockpitDisplayPublisher } = require('../.test-build/main/cockpit-display.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-cmd-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const integrationDir = path.join(directory, 'integrations');
  const displayPath = path.join(integrationDir, 'cockpit-display.json');

  let currentNow = 1_700_000_000_000;
  let openCalls = 0;
  let currentSnapshot = null;
  const warnings = [];

  const publisher = startCockpitDisplayPublisher({
    displayPath,
    intervalMs: 30,
    now: () => currentNow,
    readSnapshot: () => currentSnapshot,
    onOpenApp: () => { openCalls++; },
    onError: error => warnings.push(error),
  });
  context.after(() => publisher.dispose());

  // Missing parent directory + null snapshot initially must not error; once snapshot appears, directory & watcher activate.
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.deepEqual(warnings, []);
  assert.equal(fs.existsSync(integrationDir), false);

  currentSnapshot = createSnapshot('Ready');
  await waitFor(() => fs.existsSync(displayPath));
  writeCommandAtomic(integrationDir, {
    version: 1,
    requestId: 'open-app-0001',
    action: 'open-app',
    requestedAt: currentNow,
  });
  await waitFor(() => openCalls === 1);
  assert.deepEqual(warnings, []);
  await publisher.dispose();

  const watcherDir = path.join(directory, 'watched');
  fs.mkdirSync(watcherDir, { recursive: true });
  let watchNow = 1_700_000_000_000;
  let watchOpen = 0;
  let watchRefresh = 0;
  let watchRefreshCockpit = 0;
  let watchOpenCockpitTools = 0;
  const watchNavigations = [];
  const watchCheckAccounts = [];
  let watchResolve = null;
  let watchCockpitResolve = null;
  let watchSnapshot = createSnapshot('Initial');
  const watchWarnings = [];
  const watchedDisplayPath = path.join(watcherDir, 'cockpit-display.json');
  const watched = startCockpitDisplayPublisher({
    displayPath: watchedDisplayPath,
    intervalMs: 60_000,
    now: () => watchNow,
    readSnapshot: () => watchSnapshot,
    onOpenApp: () => { watchOpen++; },
    onOpenCockpitTools: () => { watchOpenCockpitTools++; },
    onNavigateTab: (tab, subSource) => { watchNavigations.push([tab, subSource]); },
    onCheckAccount: (accountId) => { watchCheckAccounts.push(accountId); },
    onRefreshAll: () => {
      watchRefresh++;
      watchSnapshot = { ...createSnapshot('Sweeping'), checking: true, cockpitRefreshing: true };
      return new Promise(resolve => { watchResolve = resolve; });
    },
    onRefreshCockpit: () => {
      watchRefreshCockpit++;
      watchSnapshot = { ...createSnapshot('Cockpit Sweeping'), checking: false, cockpitRefreshing: true };
      return new Promise(resolve => { watchCockpitResolve = resolve; });
    },
    onError: error => watchWarnings.push(error),
  });
  context.after(() => watched.dispose());

  await waitFor(() => fs.existsSync(watchedDisplayPath));
  await new Promise(resolve => setTimeout(resolve, 30));

  // 1) open-app via fs.watch
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'open-watch-0001',
    action: 'open-app',
    requestedAt: watchNow,
  });
  await waitFor(() => watchOpen === 1);
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));

  // 2) Replay protection (same requestId ignored)
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'open-watch-0001',
    action: 'open-app',
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  assert.equal(watchOpen, 1);

  // 3) Ring buffer size 32: after 32 new unique IDs, the original ID is evicted and accepted again
  for (let i = 1; i <= 32; i++) {
    writeCommandAtomic(watcherDir, {
      version: 1,
      requestId: `ring-fill-${String(i).padStart(4, '0')}`,
      action: 'open-app',
      requestedAt: watchNow,
    });
    await waitFor(() => watchOpen === 1 + i);
  }
  // Last of the 32 is still blocked
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'ring-fill-0032',
    action: 'open-app',
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  assert.equal(watchOpen, 33);
  // Original evicted ID now succeeds
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'open-watch-0001',
    action: 'open-app',
    requestedAt: watchNow,
  });
  await waitFor(() => watchOpen === 34);

  // 4) Expired (> 30s), invalid schema, and oversized (> 1024 bytes) commands are deleted & ignored
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'expired-old-0001',
    action: 'open-app',
    requestedAt: watchNow - 30_001,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'expired-future-1',
    action: 'open-app',
    requestedAt: watchNow + 30_001,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'short',
    action: 'open-app',
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'extra-param-0001',
    action: 'open-app',
    requestedAt: watchNow,
    extra: 'forbidden',
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  writeCommandAtomic(watcherDir, '{invalid-json');
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  writeCommandAtomic(watcherDir, JSON.stringify({
    version: 1,
    requestId: 'x'.repeat(1025),
    action: 'open-app',
    requestedAt: watchNow,
  }));
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  assert.equal(watchOpen, 34);

  // 5) refresh-all publishes immediately with checking:true, allows concurrent open-app, applies 10s cooldown, and publishes again in finally
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'refresh-req-0001',
    action: 'refresh-all',
    requestedAt: watchNow,
  });
  await waitFor(() => watchRefresh === 1 && JSON.parse(fs.readFileSync(watchedDisplayPath, 'utf8')).checking === true);
  assert.equal(JSON.parse(fs.readFileSync(watchedDisplayPath, 'utf8')).cockpitRefreshing, true);

  // open-app remains responsive while refresh-all is still running
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'open-during-ref-1',
    action: 'open-app',
    requestedAt: watchNow,
  });
  await waitFor(() => watchOpen === 35);

  watchSnapshot = { ...createSnapshot('Refreshed'), checking: false, cockpitRefreshing: false };
  watchResolve();
  await waitFor(() => JSON.parse(fs.readFileSync(watchedDisplayPath, 'utf8')).accounts[0].name === 'Refreshed');
  assert.equal(JSON.parse(fs.readFileSync(watchedDisplayPath, 'utf8')).checking, false);

  // Within 10s cooldown -> ignored
  watchNow += 5_000;
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'refresh-req-0002',
    action: 'refresh-all',
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  assert.equal(watchRefresh, 1);

  // At +10s -> executes again
  watchNow += 5_000;
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'refresh-req-0003',
    action: 'refresh-all',
    requestedAt: watchNow,
  });
  await waitFor(() => watchRefresh === 2);
  watchSnapshot = { ...createSnapshot('Refreshed 2'), checking: false, cockpitRefreshing: false };
  watchResolve();
  await waitFor(() => JSON.parse(fs.readFileSync(watchedDisplayPath, 'utf8')).accounts[0].name === 'Refreshed 2');

  // 5b) refresh-cockpit enforces 10s cooldown & publishes start + finally
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'cockpit-ref-0001',
    action: 'refresh-cockpit',
    requestedAt: watchNow,
  });
  await waitFor(() => watchRefreshCockpit === 1 && JSON.parse(fs.readFileSync(watchedDisplayPath, 'utf8')).cockpitRefreshing === true);
  watchSnapshot = { ...createSnapshot('Cockpit Refreshed'), checking: false, cockpitRefreshing: false };
  watchCockpitResolve();
  await waitFor(() => JSON.parse(fs.readFileSync(watchedDisplayPath, 'utf8')).accounts[0].name === 'Cockpit Refreshed');

  watchNow += 5_000;
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'cockpit-ref-0002',
    action: 'refresh-cockpit',
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  assert.equal(watchRefreshCockpit, 1);

  watchNow += 5_000;
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'cockpit-ref-0003',
    action: 'refresh-cockpit',
    requestedAt: watchNow,
  });
  await waitFor(() => watchRefreshCockpit === 2);
  watchCockpitResolve();

  // 5c) check-account validates positive integer accountId and applies 3s per-accountId cooldown
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'chk-missing-id-01',
    action: 'check-account',
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'chk-invalid-id-01',
    action: 'check-account',
    accountId: 0,
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  assert.deepEqual(watchCheckAccounts, []);

  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'chk-acc-42-run-1',
    action: 'check-account',
    accountId: 42,
    requestedAt: watchNow,
  });
  await waitFor(() => watchCheckAccounts.length === 1);

  // Account 42 blocked within 3s, but account 99 runs immediately (per-account cooldown)
  watchNow += 1_500;
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'chk-acc-42-run-2',
    action: 'check-account',
    accountId: 42,
    requestedAt: watchNow,
  });
  await waitFor(() => !fs.existsSync(path.join(watcherDir, 'cockpit-command.json')));
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'chk-acc-99-run-1',
    action: 'check-account',
    accountId: 99,
    requestedAt: watchNow,
  });
  await waitFor(() => watchCheckAccounts.length === 2);

  // After 3s from run-1, account 42 allowed again
  watchNow += 1_500;
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'chk-acc-42-run-3',
    action: 'check-account',
    accountId: 42,
    requestedAt: watchNow,
  });
  await waitFor(() => watchCheckAccounts.length === 3);
  assert.deepEqual(watchCheckAccounts, [42, 99, 42]);

  // 5d) open-* navigation actions execute immediately with zero cooldown
  writeCommandAtomic(watcherDir, { version: 1, requestId: 'nav-quota-00001', action: 'open-quota', requestedAt: watchNow });
  await waitFor(() => watchNavigations.length === 1);
  writeCommandAtomic(watcherDir, { version: 1, requestId: 'nav-cockpit-001', action: 'open-cockpit', requestedAt: watchNow });
  await waitFor(() => watchNavigations.length === 2);
  writeCommandAtomic(watcherDir, { version: 1, requestId: 'nav-omni-000001', action: 'open-omniroute', requestedAt: watchNow });
  await waitFor(() => watchNavigations.length === 3);
  writeCommandAtomic(watcherDir, { version: 1, requestId: 'nav-tools-00001', action: 'open-cockpit-tools', requestedAt: watchNow });
  await waitFor(() => watchOpenCockpitTools === 1);
  assert.deepEqual(watchNavigations, [
    ['quota', 'existing'],
    ['quota', 'cockpit'],
    ['omniroute', 'existing'],
  ]);

  // 6) Disposal closes watcher cleanly so later commands are ignored
  await watched.dispose();
  writeCommandAtomic(watcherDir, {
    version: 1,
    requestId: 'after-dispose-001',
    action: 'open-app',
    requestedAt: watchNow,
  });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(watchOpen, 35);
  assert.equal(fs.existsSync(path.join(watcherDir, 'cockpit-command.json')), true);
  // Only the >1024-byte command error should appear in watchWarnings
  assert.equal(watchWarnings.length, 1);
  assert.match(watchWarnings[0].message, /1024 bytes/);
});

test('cockpit display rejects symlink command files and Windows junction parent directories', async (context) => {
  const { startCockpitDisplayPublisher } = require('../.test-build/main/cockpit-display.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-cockpit-sym-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const currentNow = 1_700_000_000_000;
  const targetCommand = path.join(root, 'target-command.json');
  fs.writeFileSync(targetCommand, JSON.stringify({
    version: 1,
    requestId: 'symlink-attack-01',
    action: 'open-app',
    requestedAt: currentNow,
  }), 'utf8');

  // Case 1: Command file is a symlink inside a real directory
  const realDir = path.join(root, 'real-dir');
  fs.mkdirSync(realDir);
  const symCommandPath = path.join(realDir, 'cockpit-command.json');
  let symlinkCreated = false;
  try {
    fs.symlinkSync(targetCommand, symCommandPath, 'file');
    symlinkCreated = true;
  } catch {
    symlinkCreated = false;
  }

  if (symlinkCreated) {
    let openCalls = 0;
    const warnings = [];
    const pub = startCockpitDisplayPublisher({
      displayPath: path.join(realDir, 'cockpit-display.json'),
      intervalMs: 25,
      now: () => currentNow,
      readSnapshot: () => createSnapshot('Safe'),
      onOpenApp: () => { openCalls++; },
      onError: error => warnings.push(error),
    });
    await waitFor(() => warnings.length > 0);
    await pub.dispose();
    assert.equal(openCalls, 0, 'symlinked command file must never execute');
    assert.match(warnings[0].message, /symlink|reparse/i);
    assert.equal(fs.existsSync(targetCommand), true, 'target of symlink must remain untouched');
  }

  // Case 2: Parent directory is a junction / symlink
  const targetDir = path.join(root, 'target-dir');
  fs.mkdirSync(targetDir);
  fs.writeFileSync(path.join(targetDir, 'cockpit-command.json'), JSON.stringify({
    version: 1,
    requestId: 'junction-attack-01',
    action: 'open-app',
    requestedAt: currentNow,
  }), 'utf8');
  const junctionDir = path.join(root, 'junction-dir');
  fs.symlinkSync(targetDir, junctionDir, process.platform === 'win32' ? 'junction' : 'dir');

  let junctionOpenCalls = 0;
  const junctionWarnings = [];
  const junctionPub = startCockpitDisplayPublisher({
    displayPath: path.join(junctionDir, 'cockpit-display.json'),
    intervalMs: 25,
    now: () => currentNow,
    readSnapshot: () => createSnapshot('Safe'),
    onOpenApp: () => { junctionOpenCalls++; },
    onError: error => junctionWarnings.push(error),
  });
  await waitFor(() => junctionWarnings.length > 0);
  await junctionPub.dispose();
  assert.equal(junctionOpenCalls, 0, 'command inside junction/symlink parent dir must never execute');
  assert.equal(fs.existsSync(path.join(targetDir, 'cockpit-display.json')), false, 'must not write display through junction dir');
  assert.match(junctionWarnings[0].message, /symlink|reparse/i);
});

test('cockpit display preserves up to 50 recentCalls when payload stays within 128 KiB', () => {
  const { createCockpitDisplaySnapshot } = require('../.test-build/main/cockpit-display.js');
  const snapshot = createSnapshot('Calls 50');
  snapshot.recentCalls = Array.from({ length: 25 }, (_, index) => ({
    id: `recent-${index + 1}`,
    model: 'gpt-5',
    route: 'main',
    package: 'default',
    account: 'user@example.com',
    timestamp: `2026-11-18T00:00:${String(index).padStart(2, '0')}Z`,
    status: '200',
    tokens: 500,
    durationMs: 1200,
  }));
  const display = createCockpitDisplaySnapshot(snapshot, 1_700_000_000_000);
  assert.equal(display.recentCalls.length, 25);
  assert.equal(display.recentCalls[24].id, 'recent-25');
});
