const { test } = require('node:test');
const assert = require('node:assert/strict');

const meter = (used, limit, resetsAt = '2026-10-17T07:47:33.000Z') => ({ usedMicroCents: used, limitMicroCents: limit, resetsAt });
const goStatus = () => ({ subscriberUserId: 'user-test', access: { meters: {
  fiveHour: meter('1851721', '1200000000'),
  week: meter('206344051', '3000000000', '2026-10-19T00:00:00.000Z'),
  month: meter('4040484778', '6000000000', '2026-10-29T02:42:14.000Z'),
} } });

test('OpenCode Go maps string MicroCents and ISO resets to three USD quota windows', async () => {
  const { parseOpenCodeGoQuota } = require('../.test-build/main/opencode-quota.js');
  const result = parseOpenCodeGoQuota(goStatus());
  assert.equal(result.status, 'OK');
  assert.equal(result.fiveHour.used, 0.01851721);
  assert.equal(result.fiveHour.cap, 12);
  assert.equal(result.weekly.used, 2.06344051);
  assert.equal(result.weekly.cap, 30);
  assert.equal(result.monthly.used, 40.40484778);
  assert.equal(result.monthly.cap, 60);
  assert.equal(result.monthly.resetAt, Date.parse('2026-10-29T02:42:14.000Z'));
  assert.equal(result.credits, undefined);
});

test('month exhaustion, null reset, absent subscription and malformed money are handled explicitly', () => {
  const { parseOpenCodeGoQuota } = require('../.test-build/main/opencode-quota.js');
  const exceeded = goStatus();
  exceeded.access.meters.month = meter('6000000000', '6000000000', null);
  const full = parseOpenCodeGoQuota(exceeded);
  assert.equal(full.status, 'EXHAUSTED');
  assert.equal(full.monthly.resetAt, null);
  assert.equal(parseOpenCodeGoQuota({ access: null }).status, 'UNKNOWN');
  for (const invalid of ['-1', 'abc', '9007199254740993', 'Infinity']) {
    const payload = goStatus();
    payload.access.meters.week.usedMicroCents = invalid;
    assert.equal(parseOpenCodeGoQuota(payload).status, 'ERROR');
  }
});

test('OpenCode checks send only to the official host with selected workspace and detect real auth expiry', async () => {
  const { checkOpenCodeGoQuota } = require('../.test-build/main/opencode-quota.js');
  const account = { id: 2, provider: 'opencode', name: 'Open', workspaceId: 'wrk_test', cookie: '__Host-console_session=test', createdAt: 0, updatedAt: 0 };
  const calls = [];
  const request = async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200, json: async () => goStatus() }; };
  const quota = await checkOpenCodeGoQuota(account, request);
  assert.equal(quota.status, 'OK');
  assert.equal(calls[0].options.headers['x-org-id'], 'wrk_test');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].url, 'https://opencode.ai/console/api/go/status');
  const blocked = await checkOpenCodeGoQuota({ ...account, endpoint: 'https://evil.example/console/api/go/status' }, request);
  assert.equal(blocked.status, 'ERROR');
  assert.equal(calls.length, 1);
  const expired = await checkOpenCodeGoQuota(account, async () => ({ ok: false, status: 401 }));
  assert.equal(expired.authRequired, true);
  const denied = await checkOpenCodeGoQuota(account, async () => ({ ok: false, status: 403 }));
  assert.equal(denied.authRequired, undefined);
});
