const { test } = require('node:test');
const assert = require('node:assert/strict');

test('tray overview normalizes quota amounts and excludes credentials and raw logs', () => {
  const { createTrayPanelSnapshot } = require('../.test-build/main/tray-panel-snapshot.js');
  const snapshot = createTrayPanelSnapshot([{
    id: 1, provider: 'opencode', name: 'Work', apiKey: 'PRIVATE_KEY', cookie: 'PRIVATE_COOKIE',
    lastStatus: 'OK', lastCheckedAt: 123, createdAt: 0, updatedAt: 0,
    quotaData: JSON.stringify({ fiveHour: { used: ' 25 ', cap: '100', resetAt: 500 }, rawResponse: 'PRIVATE_RESPONSE' }),
  }], [
    { id: 'probe', model: 'connection-test', timestamp: '2026-10-18T00:00:00Z' },
    { id: 'call', model: 'model-x', status: '200', output_tokens: 100, request_duration_ms: 2000, usage_provenance: 'log-derived', timestamp: '2026-10-18T01:00:00Z', raw: { key: 'PRIVATE_LOG' } },
  ], 8);
  assert.equal(snapshot.totalAccounts, 8);
  assert.equal(snapshot.accounts[0].limits[0].remainingPercent, 75);
  assert.equal(snapshot.accounts[0].limits[0].remaining, 75);
  assert.equal(snapshot.accounts[0].limits[0].unit, 'percent');
  assert.equal(snapshot.accounts[0].checkedAt, 123);
  assert.deepEqual(snapshot.recentCalls.map(call => call.id), ['call']);
  assert.equal(snapshot.recentCalls[0].package, 'Gói chuẩn');
  const { getOmniRouteOutputSpeed } = require('../.test-build/shared/omniroute-output-speed.js');
  assert.deepEqual(getOmniRouteOutputSpeed(snapshot.recentCalls[0]), { value: 50, kind: 'request-average' });
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_|apiKey|cookie|rawResponse/);
});

test('tray overview retains up to 50 recent OmniRoute calls without truncating at 10', () => {
  const { createTrayPanelSnapshot } = require('../.test-build/main/tray-panel-snapshot.js');
  const calls = Array.from({ length: 25 }, (_, index) => ({
    id: `call-${index + 1}`,
    model: 'gpt-5',
    status: '200',
    output_tokens: 100,
    request_duration_ms: 1000,
    timestamp: new Date(1_700_000_000_000 + index * 1000).toISOString(),
  }));
  const snapshot = createTrayPanelSnapshot([], calls, 0);
  assert.equal(snapshot.recentCalls.length, 25);
  assert.equal(snapshot.recentCalls[0].id, 'call-25');
  assert.equal(snapshot.recentCalls[24].id, 'call-1');
});
