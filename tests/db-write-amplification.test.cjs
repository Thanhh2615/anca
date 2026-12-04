const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');

async function createTempDatabase(context, omniRouteOverride) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-db-perf-test-'));
  const filePath = path.join(directory, 'account.sqlite');
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(filePath, omniRouteOverride, credentialStorage);
  await database.init();
  return { database, filePath, directory };
}

function createDbWriteCounter(context, filePath) {
  const state = { count: 0 };
  const originalWriteFileSync = fs.writeFileSync;
  fs.writeFileSync = function patchedWriteFileSync(targetPath, data, ...rest) {
    if (typeof targetPath === 'string' && targetPath.startsWith(filePath)) {
      state.count += 1;
    }
    return originalWriteFileSync.call(this, targetPath, data, ...rest);
  };
  context.after(() => {
    fs.writeFileSync = originalWriteFileSync;
  });
  return {
    get count() {
      return state.count;
    },
    reset() {
      state.count = 0;
    },
  };
}

test('unchanged commandcode syncCookie does not write DB or insert UPDATE_QUOTA logs', async (context) => {
  const { database, filePath } = await createTempDatabase(context);
  const { CommandCodeSessionService } = require('../.test-build/main/commandcode-session.js');

  const accountId = database.createQuotaAccount({
    provider: 'commandcode',
    name: 'user@example.com',
    cookie: '__Secure-commandcode_prod_.session_token=stable-cookie',
  });
  database.clearActivityLogs();

  const clock = { nowMs: 1_700_000_000_000 };
  const writes = createDbWriteCounter(context, filePath);
  const bindingStore = { items: [] };

  const service = new CommandCodeSessionService({
    getAccount: (id) => database.getQuotaAccountById(id),
    saveCookie: (id, cookie, workspaceId) => {
      database.updateQuotaAccount(id, { cookie, workspaceId });
    },
    saveQuota: (id, snapshot) => {
      database.updateQuotaResult(id, snapshot.status, JSON.stringify(snapshot));
    },
    verifySession: async () => ({ id: 'u1', email: 'user@example.com' }),
    checkQuota: async () => ({ checkedAt: clock.nowMs, status: 'OK' }),
    loadBindings: () => bindingStore.items,
    saveBindings: (bindings) => {
      bindingStore.items = structuredClone(bindings);
    },
    onUpdated: () => {},
    now: () => clock.nowMs,
  });

  const origin = `chrome-extension://${'a'.repeat(32)}`;
  const pairing = service.createPairing(accountId, 'user@example.com');
  const paired = await service.exchangePairing(pairing.code, origin, 'stable-cookie', 'commandcode');

  writes.reset();
  database.clearActivityLogs();

  // Subsequent syncs with same cookie (even > 60s later) must not call updateQuotaAccount or insert UPDATE_QUOTA
  clock.nowMs += 65_000;
  await service.syncCookie(paired.token, origin, 'stable-cookie', 'commandcode');

  const updateLogs = database.getActivityLogs(50).filter((l) => l.action_type === 'UPDATE_QUOTA');
  assert.equal(updateLogs.length, 0, 'unchanged commandcode sync must not insert UPDATE_QUOTA rows');

  // Immediate heartbeat sync (< 60s, no quota recheck) must perform 0 DB writes
  writes.reset();
  clock.nowMs += 10_000;
  await service.syncCookie(paired.token, origin, 'stable-cookie', 'commandcode');
  assert.equal(writes.count, 0, 'unchanged heartbeat syncCookie must perform 0 DB writes');
});

test('no-op updateQuotaAccount skips persistence, real updates persist once, and failed batches still flush prior valid mutations', async (context) => {
  const { database, filePath } = await createTempDatabase(context);
  const id = database.createQuotaAccount({
    provider: 'claude',
    name: 'claude@example.com',
    cookie: 'sessionKey=sk-ant-sid01-abcdef1234567890',
    note: 'Gói: max (Claude2API)',
  });
  database.clearActivityLogs();

  const writes = createDbWriteCounter(context, filePath);

  assert.equal(database.updateQuotaAccount(id, {
    name: 'claude@example.com',
    cookie: 'sessionKey=sk-ant-sid01-abcdef1234567890',
    note: 'Gói: max (Claude2API)',
    workspaceId: undefined,
  }), true);
  assert.equal(writes.count, 0, 'no-op updateQuotaAccount must not export/write database');
  assert.equal(database.getActivityLogs(20).length, 0, 'no-op updateQuotaAccount must not insert activity_logs');

  assert.equal(database.updateQuotaAccount(id, { note: 'Edited note' }), true);
  assert.equal(writes.count, 1, 'meaningful updateQuotaAccount must persist at most once (not twice)');

  // Earlier valid RAM mutations inside a batch must still flush to disk if the callback later throws
  writes.reset();
  assert.throws(() => {
    database.runInSaveBatch(() => {
      database.updateQuotaAccount(id, { note: 'Persisted before throw' });
      throw new Error('simulated batch callback failure');
    });
  }, /simulated batch callback failure/);
  assert.equal(writes.count, 1, 'runInSaveBatch finally block must flush pending valid mutations on error');

  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const reloaded = new AppDatabase(filePath, undefined, credentialStorage);
  await reloaded.init();
  assert.equal(reloaded.getQuotaAccountById(id).note, 'Persisted before throw');
});

test('batch sweeps coalesce DB writes to 1 and cache OmniRoute connections per sweep', async (context) => {
  const omniState = { getConnectionsCalls: 0 };
  const mockOmni = {
    getConnections: async () => {
      omniState.getConnectionsCalls += 1;
      return [
        { id: 'conn-1', provider: 'codex', email: 'c1@example.com', name: null, display_name: null, test_status: 'active', provider_specific_data: null, active: true },
        { id: 'conn-2', provider: 'codex', email: 'c2@example.com', name: null, display_name: null, test_status: 'active', provider_specific_data: null, active: true },
        { id: 'conn-3', provider: 'codex', email: 'c3@example.com', name: null, display_name: null, test_status: 'active', provider_specific_data: null, active: true },
      ];
    },
    getUsage: async () => ({
      httpStatus: 200,
      fetchedAt: new Date().toISOString(),
      body: { plan: 'plus', quotas: { session: { used: 10, total: 100, windowSeconds: 18000 }, weekly: { used: 20, total: 100, windowSeconds: 604800 } } },
    }),
  };
  const { database, filePath } = await createTempDatabase(context, mockOmni);

  for (const index of [1, 2, 3, 4]) {
    database.createQuotaAccount({ provider: 'claude', name: `claude${index}@example.com`, cookie: `sessionKey=sk-ant-sid01-token${index}000000000000` });
  }
  for (const index of [1, 2, 3]) {
    database.createQuotaAccount({ provider: 'codex', name: `c${index}@example.com` });
  }
  database.createChatGPTAccountsBulk([
    { original_email: 'c1@example.com', trial_end_date: '2099-01-01' },
    { original_email: 'c2@example.com', trial_end_date: '2099-01-01' },
  ]);
  database.createAntigravityAccount({ google_email: 'c1@example.com' });
  database.createAntigravityAccount({ google_email: 'c2@example.com' });
  database.clearActivityLogs();

  const writes = createDbWriteCounter(context, filePath);

  // 1) syncAllClaude2ApiAccountsToDatabase
  const { syncAllClaude2ApiAccountsToDatabase } = require('../.test-build/main/claude-login-window.js');
  const origFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = origFetch; });
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/accounts')) {
      return new Response(JSON.stringify([1, 2, 3, 4].map((index) => ({
        email: `claude${index}@example.com`,
        session_key: `sk-ant-sid01-token${index}000000000000`,
        subscription_plan: 'claude_max',
        status: 'active',
        usage: { windows: { '5h': { utilization: 0.1, resets_at: 1_800_000_000, status: 'ok' } } },
      }))), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  writes.reset();
  const claudeSync = await syncAllClaude2ApiAccountsToDatabase(database);
  assert.equal(claudeSync.success, true);
  assert.equal(claudeSync.count, 4);
  assert.ok(writes.count <= 1, `syncAllClaude2ApiAccountsToDatabase must persist at most once, got ${writes.count}`);
  const claudeUpdateLogs = database.getActivityLogs(50).filter((l) => l.action_type === 'UPDATE_QUOTA');
  assert.equal(claudeUpdateLogs.length, 0, 'automated claude sync must not flood UPDATE_QUOTA logs');

  // 2) checkAllStoredQuotaAccounts (codex sweep)
  const { checkAllStoredQuotaAccounts } = require('../.test-build/main/quota-account-check.js');
  writes.reset();
  omniState.getConnectionsCalls = 0;
  await checkAllStoredQuotaAccounts(database, () => {}, 'codex', false);
  assert.ok(writes.count <= 1, `checkAllStoredQuotaAccounts must persist at most once per batch, got ${writes.count}`);
  assert.equal(omniState.getConnectionsCalls, 1, `codex sweep must reuse getConnections() once, got ${omniState.getConnectionsCalls}`);

  // 3) checkAllViaOmni
  writes.reset();
  await database.checkAllViaOmni('all', undefined, false);
  assert.ok(writes.count <= 1, `checkAllViaOmni must persist at most once per sweep, got ${writes.count}`);
});

test('startup migration prunes excess UPDATE_QUOTA logs with backup and compacts database size', async (context) => {
  const { database, filePath } = await createTempDatabase(context);
  database.addLog('CREATE_CARD', 'CARD', 1, 'Keep card audit log');
  database.addLog('SYNC_OMNIROUTE', 'SYSTEM', null, 'Keep sync log');

  // Seed 3,000 UPDATE_QUOTA bloat rows directly on the SQLite file via public sql.js API
  const SQL = await initSqlJs();
  const legacyDb = new SQL.Database(fs.readFileSync(filePath));
  try {
    legacyDb.run('BEGIN TRANSACTION');
    for (const offset of Array.from({ length: 3000 }, (_, idx) => idx + 1)) {
      legacyDb.run(
        `INSERT INTO activity_logs (action_type, entity_type, entity_id, description, details_json, created_at)
         VALUES ('UPDATE_QUOTA', 'SYSTEM', 1, ?, NULL, ?)`,
        [`Cập nhật tài khoản quota #1 - padding-${'x'.repeat(160)}-${offset}`, new Date(1_700_000_000_000 + offset * 1000).toISOString()]
      );
    }
    legacyDb.run("DELETE FROM application_migrations WHERE id = 'prune_excess_update_quota_logs_v1'");
    legacyDb.run('COMMIT');
    fs.writeFileSync(filePath, Buffer.from(legacyDb.export()));
  } finally {
    legacyDb.close();
  }
  const bloatedSize = fs.statSync(filePath).size;

  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const restarted = new AppDatabase(filePath, undefined, credentialStorage);
  await restarted.init();

  const compactedSize = fs.statSync(filePath).size;
  const remainingLogs = restarted.getActivityLogs(500).map((row) => row.action_type);
  const remainingQuotaLogs = remainingLogs.filter((action) => action === 'UPDATE_QUOTA');
  const backupFiles = fs.readdirSync(path.dirname(filePath)).filter((f) => f.includes('bak-quota-prune'));

  assert.equal(backupFiles.length, 1, 'one safety backup must be created before pruning bloated logs');
  assert.ok(remainingLogs.includes('CREATE_CARD') && remainingLogs.includes('SYNC_OMNIROUTE'), 'non-UPDATE_QUOTA logs must be preserved');
  assert.ok(remainingQuotaLogs.length <= 200, `excess UPDATE_QUOTA logs must be pruned to <=200, got ${remainingQuotaLogs.length}`);
  assert.ok(compactedSize < bloatedSize * 0.5, `compacted size (${compactedSize}) must be <50% of bloated size (${bloatedSize})`);

  // Idempotent on second startup (no extra backup)
  const restartedAgain = new AppDatabase(filePath, undefined, credentialStorage);
  await restartedAgain.init();
  const backupFilesAfter = fs.readdirSync(path.dirname(filePath)).filter((f) => f.includes('bak-quota-prune'));
  assert.equal(backupFilesAfter.length, 1, 'subsequent startups must not re-run pruning or create duplicate backups');
});

test('checkAllViaOmni falls back to OmniRoute on full or partial Cockpit read error and preserves verified status when both fail', async (context) => {
  const apiState = { failOmni: false };
  const mockOmni = {
    getConnections: async () => {
      if (apiState.failOmni) throw new Error('OmniRoute offline');
      return [
        { id: 'conn-c', provider: 'codex', email: 'pilot@example.com', name: null, display_name: null, test_status: 'active', provider_specific_data: null, active: true },
        { id: 'conn-a', provider: 'antigravity', email: 'pilot@example.com', name: null, display_name: null, test_status: 'active', provider_specific_data: null, active: true },
      ];
    },
    getUsage: async () => ({
      httpStatus: 200,
      fetchedAt: new Date().toISOString(),
      body: { plan: 'pro', quotas: { session: { used: 1, total: 100, windowSeconds: 18000 } } },
    }),
  };
  const { database, directory } = await createTempDatabase(context, mockOmni);
  database.createChatGPTAccountsBulk([{ original_email: 'pilot@example.com', trial_end_date: '2099-01-01' }]);
  database.createAntigravityAccount({ google_email: 'pilot@example.com' });

  // 1) Partial Cockpit failure: accounts.json is readable, but codex_accounts.json is unreadable -> codex falls back to OmniRoute
  const partialCockpit = path.join(directory, 'partial-cockpit-root');
  fs.mkdirSync(partialCockpit, { recursive: true });
  fs.writeFileSync(
    path.join(partialCockpit, 'accounts.json'),
    JSON.stringify({ accounts: [{ id: 'agy1', email: 'pilot@example.com', plan_type: 'pro' }] })
  );
  const partialResult = await database.checkAllViaOmni('all', undefined, false, partialCockpit);
  assert.equal(partialResult.success, true);
  assert.equal(database.getChatGPTAccounts()[0].check_status, 'ALIVE', 'Codex must fall back to OmniRoute when codex_accounts.json is unreadable');

  // 2) Full Cockpit failure: directory unreadable -> both providers fall back to OmniRoute
  const missingCockpit = path.join(directory, 'missing-cockpit-root');
  const fallbackResult = await database.checkAllViaOmni('all', undefined, false, missingCockpit);
  assert.equal(fallbackResult.success, true, 'must fall back cleanly to OmniRoute when Cockpit directory is unreadable');
  assert.equal(database.getChatGPTAccounts()[0].check_status, 'ALIVE');
  assert.equal(database.getAntigravityAccounts()[0].check_status, 'ALIVE');

  // 3) Both Cockpit and OmniRoute fail -> preserve previously verified ALIVE statuses
  apiState.failOmni = true;
  const bothFailedResult = await database.checkAllViaOmni('all', undefined, false, missingCockpit);
  assert.equal(bothFailedResult.success, false);
  assert.equal(database.getChatGPTAccounts()[0].check_status, 'ALIVE', 'must preserve last verified ALIVE state when both local sources are unreachable');
  assert.equal(database.getAntigravityAccounts()[0].check_status, 'ALIVE', 'must preserve last verified ALIVE state for Antigravity');
});
