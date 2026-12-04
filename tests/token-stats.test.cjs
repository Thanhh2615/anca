const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('token statistics include committed WAL rows and count nullable token fields at local day boundaries', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const { calculateTokenUsageStats } = require('../.test-build/main/token-stats-calculation.js');
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'anca-token-wal-'));
  const directory = path.join(root, '.omniroute');
  fs.mkdirSync(directory);
  const database = new DatabaseSync(path.join(directory, 'storage.sqlite'));
  try {
    database.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE call_logs (model TEXT, requested_model TEXT, timestamp TEXT, tokens_in INTEGER, tokens_out INTEGER)');
    database.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const now = new Date(2026, 9, 26, 12);
    const insert = database.prepare('INSERT INTO call_logs VALUES (?, ?, ?, ?, ?)');
    insert.run('model', 'model', new Date(2026, 9, 26, 0).toISOString(), 20, 10);
    insert.run('model', 'model', new Date(2026, 9, 26, 23, 59, 59, 999).toISOString(), null, 7);
    insert.run('model', 'model', new Date(2026, 9, 25, 23, 59, 59, 999).toISOString(), 100, 100);
    insert.run('model', 'model', new Date(2026, 9, 27, 0).toISOString(), 200, 200);
    insert.run('connection-test', 'model', now.toISOString(), 500, 500);
    const result = await calculateTokenUsageStats(root, now);
    assert.equal(result.today.totalTokens, 37);
    assert.equal(result.today.inputTokens, 20);
    assert.equal(result.today.outputTokens, 17);
    assert.equal(result.today.callsCount, 2);
    assert.deepEqual(Object.keys(result), ['today']);
  } finally {
    database.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('token statistics coalesce concurrent refreshes and never read the database on the caller thread', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-token-stats-'));
  const originalHome = os.homedir;
  const originalRead = fs.readFileSync;
  const databasePath = path.join(root, '.omniroute', 'storage.sqlite');
  const reads = [];
  try {
    const SQL = await require('sql.js')();
    const database = new SQL.Database();
    database.run('CREATE TABLE call_logs (model TEXT, requested_model TEXT, timestamp TEXT, tokens_in INTEGER, tokens_out INTEGER)');
    database.run('INSERT INTO call_logs VALUES (?, ?, ?, ?, ?)', ['model', 'model', new Date().toISOString(), 20, 10]);
    database.run('INSERT INTO call_logs VALUES (?, ?, ?, ?, ?)', ['connection-test', 'model', new Date().toISOString(), 500, 500]);
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    fs.writeFileSync(databasePath, database.export());
    database.close();
    os.homedir = () => root;
    fs.readFileSync = function(file, ...args) {
      if (file === databasePath) reads.push(file);
      return originalRead.call(this, file, ...args);
    };
    const { getTokenUsageStats, invalidateTokenStatsCache } = require('../.test-build/main/token-stats.js');
    const first = getTokenUsageStats();
    const second = getTokenUsageStats();
    assert.equal(first, second, 'Concurrent IPC requests must share one calculation, including while SQL initializes');
    const result = await first;
    assert.equal(result.today.totalTokens, 30);
    assert.equal(result.today.callsCount, 1);
    assert.deepEqual(reads, [], 'Database I/O must run outside the Electron main thread');
    for (const _entry of Array.from({ length: 20 })) invalidateTokenStatsCache();
    assert.deepEqual(await getTokenUsageStats(), result, 'A burst of log events must reuse the short-lived cache');
  } finally {
    os.homedir = originalHome;
    fs.readFileSync = originalRead;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
