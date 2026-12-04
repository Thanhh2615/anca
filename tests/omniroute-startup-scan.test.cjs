const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRecentCallLogs } = require('../.test-build/main/omniroute-monitor.js');

test('loadRecentCallLogs scans newest date subdirectories first and stops early at 50 calls', () => {
  const fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-call-scan-'));
  const originalHomedir = os.homedir;
  const logsDir = path.join(fixtureHome, '.omniroute', 'call_logs');
  const originalStatSync = fs.statSync;
  const statCounter = { jsonFiles: 0 };

  try {
    os.homedir = () => fixtureHome;
    for (const day of [1, 2, 3, 4, 5]) {
      const oldDir = path.join(logsDir, `2026-10-0${day}`);
      fs.mkdirSync(oldDir, { recursive: true });
      for (const index of Array.from({ length: 40 }, (_, i) => i)) {
        fs.writeFileSync(
          path.join(oldDir, `old-${day}-${index}.json`),
          JSON.stringify({ summary: { id: `old-${day}-${index}`, model: 'deepseek-v4', status: 200, timestamp: `2026-10-0${day}T00:00:00.000Z` } })
        );
      }
    }

    const newestDir = path.join(logsDir, '2026-11-16');
    fs.mkdirSync(newestDir, { recursive: true });
    for (const index of Array.from({ length: 55 }, (_, i) => i)) {
      const fp = path.join(newestDir, `new-${index}.json`);
      fs.writeFileSync(
        fp,
        JSON.stringify({ summary: { id: `new-${index}`, model: 'gpt-6-luna', status: 200, timestamp: new Date(1_794_800_000_000 + index * 1000).toISOString() } })
      );
      const t = new Date(1_794_800_000_000 + index * 1000);
      fs.utimesSync(fp, t, t);
    }

    fs.statSync = function (p, ...rest) {
      if (typeof p === 'string' && p.endsWith('.json') && p.startsWith(logsDir)) {
        statCounter.jsonFiles += 1;
      }
      return originalStatSync.call(this, p, ...rest);
    };

    const calls = loadRecentCallLogs();
    assert.equal(calls.length, 50);
    assert.equal(calls[0].id, 'new-54');
    assert.ok(calls.every((c) => String(c.id).startsWith('new-')), 'all 50 returned calls must come from newest day folder');
    assert.ok(statCounter.jsonFiles <= 110, `must not stat historical 200 files once newest day satisfies 50 calls (statSync count=${statCounter.jsonFiles})`);
  } finally {
    fs.statSync = originalStatSync;
    os.homedir = originalHomedir;
    fs.rmSync(fixtureHome, { recursive: true, force: true });
  }
});

test('loadRecentCallLogs traverses earlier date subdirectories when newest day has fewer than 50 valid calls', () => {
  const fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-call-spill-'));
  const originalHomedir = os.homedir;
  const logsDir = path.join(fixtureHome, '.omniroute', 'call_logs');

  try {
    os.homedir = () => fixtureHome;
    const yesterday = path.join(logsDir, '2026-11-15');
    const today = path.join(logsDir, '2026-11-16');
    fs.mkdirSync(yesterday, { recursive: true });
    fs.mkdirSync(today, { recursive: true });

    for (const index of Array.from({ length: 45 }, (_, i) => i)) {
      fs.writeFileSync(
        path.join(yesterday, `y-${index}.json`),
        JSON.stringify({ summary: { id: `y-${index}`, model: 'gpt-6-luna', status: 200 } })
      );
    }
    for (const index of Array.from({ length: 10 }, (_, i) => i)) {
      fs.writeFileSync(
        path.join(today, `t-${index}.json`),
        JSON.stringify({ summary: { id: `t-${index}`, model: 'gpt-6-luna', status: 200 } })
      );
    }

    const calls = loadRecentCallLogs();
    assert.equal(calls.length, 50);
    assert.equal(calls.filter((c) => String(c.id).startsWith('t-')).length, 10);
    assert.equal(calls.filter((c) => String(c.id).startsWith('y-')).length, 40);
  } finally {
    os.homedir = originalHomedir;
    fs.rmSync(fixtureHome, { recursive: true, force: true });
  }
});
