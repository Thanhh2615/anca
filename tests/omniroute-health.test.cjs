const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyOmniUsage, selectOmniConnections } = require('../.test-build/main/omniroute-health.js');
const quota = (used = 25, windowSeconds = 18000) => ({ used, total: 100, resetAt: '2026-10-18T00:00:00Z', windowSeconds });
const response = (body, httpStatus = 200) => ({ body, httpStatus, fetchedAt: new Date().toISOString() });

test('fresh quota confirms a usable session while exhausted quota still means ALIVE', () => {
  const alive = classifyOmniUsage('codex', response({ plan: 'plus', quotas: { session: quota(), weekly: quota(40, 604800) } }));
  assert.equal(alive.status, 'ALIVE');
  assert.equal(alive.quota.fiveHour.unit, 'percent');
  assert.equal(alive.quota.weekly.used, 40);
  const full = classifyOmniUsage('codex', response({ limitReached: true, quotas: { session: quota(100) } }));
  assert.equal(full.status, 'ALIVE');
  assert.equal(full.health, 'QUOTA_LIMITED');
});

test('expired credentials, WAF, transient failures, stale data and local estimates do not prove DIE or ALIVE', () => {
  for (const payload of [
    response({ message: 'Codex token expired or access denied. Please re-authenticate the connection.' }),
    response({ error: 'Forbidden' }, 403), response({ error: 'rate limit exceeded' }, 429),
    response({ message: 'fetch failed' }, 503),
    response({ _stale: true, quotas: { session: quota() } }),
    response({ quotas: { session: { ...quota(), quotaSource: 'localUsageHistory' } } }),
    response({ quotas: { model: { ...quota(), fractionReported: false } } }),
  ]) assert.equal(classifyOmniUsage('codex', payload).status, 'UNKNOWN');
  assert.equal(classifyOmniUsage('codex', response({ error: { code: 'account_deactivated' } }, 403)).status, 'DIE');
});

test('OpenAI API keys and display labels cannot match a ChatGPT Codex account', () => {
  const rows = [
    { id: 'api-key', provider: 'openai', email: 'test@example.com' },
    { id: 'wrong-user', provider: 'codex', email: 'other@example.com', display_name: 'test@example.com' },
    { id: 'correct', provider: 'codex', email: 'test@example.com' },
  ];
  assert.deepEqual(selectOmniConnections(rows, 'codex', 'test@example.com').map((row) => row.id), ['correct']);
});

test('a supplementary Codex model quota cannot mark the main Codex allowance exhausted', () => {
  const result = classifyOmniUsage('codex', response({ quotas: { session: quota(10), weekly: quota(20, 604800), spark_session: quota(100) } }));
  assert.equal(result.health, 'VERIFIED');
  assert.equal(result.quota.fiveHour.used, 10);
});
