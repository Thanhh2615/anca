const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getOmniRouteOutputSpeed } = require('../.test-build/shared/omniroute-output-speed.js');
const { parseCallLogFile } = require('../.test-build/main/omniroute-monitor.js');

const timing = {
  version: 1,
  source: 'gateway_sse_output',
  boundary: 'first_to_last_output',
  generationMs: 1000,
  outputEvents: 2,
  complete: true,
  usageSource: 'reported',
  tokenScope: 'observed_output',
};

test('preserves exact gateway output timing speed and fails closed for unusable metadata', () => {
  assert.deepEqual(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, output_timing: timing, request_duration_ms: 2000 }), { value: 100, kind: 'gateway-output' });
  assert.deepEqual(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, request_duration_ms: 2000, usage_provenance: 'log-derived' }), { value: 50, kind: 'request-average' });
  assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, request_duration_ms: 2000, usage_provenance: 'log-derived', output_timing: { ...timing, complete: false } }), null, 'invalid timing must not downgrade into less precise request-average');
  assert.deepEqual(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, output_timing: timing, request_duration_ms: 2000, usage_provenance: 'reported' }), { value: 100, kind: 'gateway-output' }, 'strict gateway timing remains highest-confidence source');
  assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, request_duration_ms: 2000 }), null, 'unknown provenance cannot drive request-average fallback');
  assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, duration_ms: 2000 }), null, 'generic durations are not trusted for fallback');
  assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, output_generation_ms: 1000 }), null);
  for (const request_duration_ms of [undefined, 0, -1, Infinity, NaN, '2000']) {
    assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, request_duration_ms, usage_provenance: 'log-derived' }), null, `rejects request duration ${request_duration_ms}`);
  }
  for (const usage_provenance of ['estimated', 'absent']) {
    assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, duration_ms: 2000, usage_provenance }), null, `rejects ${usage_provenance} usage`);
  }
  for (const status of ['201x', '300', '400', '500', undefined]) {
    assert.equal(getOmniRouteOutputSpeed({ status, output_tokens: 100, output_timing: timing }), null, `rejects status ${status}`);
  }
  for (const output_tokens of [0, -1, 1.5, '100', Infinity]) {
    assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens, output_timing: timing }), null, `rejects output_tokens ${output_tokens}`);
  }
  for (const output_timing of [
    { ...timing, version: 2 },
    { ...timing, source: 'request_duration' },
    { ...timing, generationMs: 0 },
    { ...timing, outputEvents: 1 },
    { ...timing, complete: false },
    { ...timing, usageSource: 'estimated' },
    { ...timing, tokenScope: 'total' },
    { ...timing, extra: true },
    null,
    '1000',
  ]) {
    assert.equal(getOmniRouteOutputSpeed({ status: '200', output_tokens: 100, output_timing }), null);
  }
});

test('renders speed metric with explicit timing-kind labels and caveat', () => {
  const component = fs.readFileSync(path.join(__dirname, '../src/renderer/components/OmniRouteRequestSpeed.tsx'), 'utf8');
  assert.doesNotMatch(component, /font-mono/);
  assert.match(component, /className="whitespace-nowrap text-slate-400"/);
  assert.doesNotMatch(component, /text-amber|request tok\/s/);
  assert.match(component, /≈ /);
  assert.match(component, /token đầu tiên đến token cuối cùng/);
  assert.match(component, /Tốc độ trung bình: token đầu ra \/ tổng thời gian yêu cầu, gồm thời gian chờ; không phải tốc độ sinh token thuần\./);
  assert.match(component, /— tok\/s/);

  const dashboard = fs.readFileSync(path.join(__dirname, '../src/renderer/tabs/DashboardTab.tsx'), 'utf8');
  const omniRoute = fs.readFileSync(path.join(__dirname, '../src/renderer/tabs/OmniRouteTab.tsx'), 'utf8');
  assert.match(dashboard, /<OmniRouteRequestSpeed log=\{log\} \/>/);
  assert.match(omniRoute, /<OmniRouteRequestSpeed log=\{log\} \/>/);
  assert.ok(omniRoute.indexOf('<OmniRouteRequestSpeed log={log} />') > omniRoute.indexOf('log.tokens.toLocaleString()'));
});
test('parses log-derived output count and request duration without claiming upstream provenance', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-output-speed-'));
  const filename = path.join(root, 'call.json');
  const parse = (summary, extra = {}) => {
    fs.writeFileSync(filename, JSON.stringify({ summary, ...extra }));
    return parseCallLogFile(filename);
  };
  try {
    assert.equal(parse({ tokens: { out: 100 }, duration: 2000 }).output_tokens, undefined, 'missing status must not imply success');
    assert.equal(parse({ tokens: { out: 100 }, duration: 2000 }).request_duration_ms, undefined, 'missing status must not produce request speed');
    const request = parse({ status: 200, tokens: { out: 100 }, duration: 2000 });
    assert.equal(request.output_tokens, 100);
    assert.equal(request.request_duration_ms, 2000);
    assert.deepEqual(getOmniRouteOutputSpeed(request), { value: 50, kind: 'request-average' });
    for (const status of [500, 429]) {
      assert.equal(parse({ status, tokens: { out: 100 }, duration: 2000 }).output_tokens, undefined);
    }
    assert.equal(parse({ status: 200, tokens: { out: 0 }, duration: 2000 }).output_tokens, undefined);
    assert.equal(parse({ status: 200, tokens: { out: 100 }, duration: 0 }).request_duration_ms, undefined);
    assert.equal(parse({ status: 200, tokens: { out: 100 }, duration: -1 }).request_duration_ms, undefined);
    assert.equal(parse({ status: 200, tokens: { out: 100 }, duration: 2000, usage: { estimated: true } }).usage_provenance, 'estimated');
    assert.equal(parse({ status: 200, tokens: { out: 100 }, duration: 2000, usage: { estimated: true } }).output_tokens, undefined);
    assert.equal(parse({ status: 200, tokens: { out: 100 }, duration: 2000 }, { responseBody: { _omniroute: { usageEstimated: true } } }).usage_provenance, 'estimated');
    const strictTiming = parse({ status: 200, tokens: { out: 100 }, duration: 2000, outputTiming: timing });
    assert.deepEqual(strictTiming.output_timing, timing);
    assert.deepEqual(getOmniRouteOutputSpeed(strictTiming), { value: 100, kind: 'gateway-output' });
    assert.equal(parse({ status: 200, tokens: { out: 100 }, duration: 2000, outputTiming: { ...timing, complete: false } }).output_timing, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
