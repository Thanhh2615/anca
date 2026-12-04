const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const load = () => {
  const file = path.join(__dirname, '..', 'src/renderer/tabs/dashboard/selectors.ts');
  const source = fs.readFileSync(file, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: file,
  });
  const module = { exports: {} };
  // Only repository-local TypeScript is transpiled here; no user or network input reaches the function body.
  new Function('exports', 'require', 'module', outputText)(module.exports, require, module);
  return module.exports;
};

const selectors = load();

test('parseQuotaWindow keeps valid windows and derives exceeded', () => {
  assert.equal(selectors.parseQuotaWindow(null), undefined);
  assert.equal(selectors.parseQuotaWindow({ used: 1 }), undefined);
  assert.equal(selectors.parseQuotaWindow({ used: Number.NaN, cap: 10 }), undefined);
  assert.equal(selectors.parseQuotaWindow({ used: 1, cap: 10, unit: 'credits' }), undefined);

  const window = selectors.parseQuotaWindow({ used: 12, cap: 10, unit: 'usd', resetAt: 123 });
  assert.deepEqual(window, { used: 12, cap: 10, unit: 'usd', resetAt: 123, exceeded: true });
});

test('getQuotaSnapshot parses credits and rejects malformed payloads', () => {
  assert.equal(selectors.getQuotaSnapshot({ quotaData: '{bad' }), null);
  assert.equal(selectors.getQuotaSnapshot({ quotaData: '[]' }), null);

  const snapshot = selectors.getQuotaSnapshot({
    quotaData: JSON.stringify({
      fiveHour: { used: 2, cap: 5 },
      weekly: { used: 4, cap: 10, unit: 'percent' },
      credits: { monthlyCredits: 7, monthlyCreditsGranted: 20 },
    }),
  });
  assert.equal(snapshot.fiveHour.used, 2);
  assert.equal(snapshot.weekly.unit, 'percent');
  assert.deepEqual(snapshot.credits, { monthlyCredits: 7, monthlyCreditsGranted: 20 });
});

test('getMonthlyQuotaWindow prefers monthly data then credits fallback', () => {
  assert.equal(selectors.getMonthlyQuotaWindow(null), undefined);

  const monthly = selectors.getMonthlyQuotaWindow({
    monthly: { used: 1, cap: 4, unit: 'usd' },
    credits: { monthlyCredits: 7, monthlyCreditsGranted: 20 },
  });
  assert.equal(monthly.cap, 4);

  const fallback = selectors.getMonthlyQuotaWindow({
    credits: { monthlyCredits: 5, monthlyCreditsGranted: 20 },
  });
  assert.deepEqual(fallback, { used: 15, cap: 20, unit: 'usd', exceeded: false });

  const exhausted = selectors.getMonthlyQuotaWindow({ credits: { monthlyCredits: 0, monthlyCreditsGranted: 20 } });
  assert.equal(exhausted.exceeded, true);
});

test('formatResetCountdown reports minutes, hours, days and reset', () => {
  const now = 1_700_000_000_000;
  assert.equal(selectors.formatResetCountdown(null, now), null);
  assert.equal(selectors.formatResetCountdown(now - 1, now), 'Đã reset');
  assert.equal(selectors.formatResetCountdown(now + 30 * 60_000, now), 'còn 30m');
  assert.equal(selectors.formatResetCountdown(now + (2 * 60 + 5) * 60_000, now), 'còn 2h 5m');
  assert.equal(selectors.formatResetCountdown(now + (26 * 60 + 30) * 60_000, now), 'còn 1d 2h');
});

test('getDashboardCounts mirrors dashboard summary and quota counters', () => {
  const summary = {
    chatgptTotal: 5,
    antigravityTotal: 3,
    accountsAlive: 4,
    accountsDie: 2,
    chatgptSynced: 1,
    antigravitySynced: 2,
    chatgptManual: 4,
    antigravityManual: 1,
  };
  const accounts = [
    { lastStatus: 'OK', lastCheckedAt: 100 },
    { lastStatus: 'EXHAUSTED', lastCheckedAt: 300 },
    { lastStatus: 'ERROR', lastCheckedAt: 0 },
    { lastStatus: 'UNKNOWN' },
    { lastCheckedAt: 200 },
  ];

  assert.deepEqual(selectors.getDashboardCounts(summary, accounts), {
    accountCount: 8,
    aliveAccountCount: 4,
    deadAccountCount: 2,
    uncheckedAccountCount: 2,
    quotaOkCount: 1,
    quotaExhaustedCount: 1,
    quotaNeedsCheckCount: 3,
    checkedQuotaAccounts: 3,
    latestQuotaCheck: 300,
    syncedAccountCount: 3,
    manuallyAddedAccountCount: 5,
  });
});
