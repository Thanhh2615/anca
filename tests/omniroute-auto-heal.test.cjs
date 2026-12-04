const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const buildDirectory = process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build';
const { OmniRouteClient } = require(path.resolve(__dirname, buildDirectory, 'main/omniroute-client.js'));
const {
  healOmniRouteCooldowns,
  createOmniRouteAutoHealer,
} = require(path.resolve(__dirname, buildDirectory, 'main/omniroute-auto-heal.js'));

test('OmniRouteClient reads and clears excessive connection and model cooldowns', async () => {
  const calls = [];
  const client = new OmniRouteClient(
    async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : undefined });
      if (url.endsWith('/api/resilience/cooldowns') && (!options.method || options.method === 'GET')) {
        return new Response(JSON.stringify({
          connections: [
            {
              id: '67b5a848-b866-4bc9-8f7f-5f7ee408231d',
              provider: 'openai-compatible-chat-156fe891-27d8-49d1-9139-9c09989f0885',
              name: 'main',
              authType: 'apikey',
              priority: 1,
              isActive: true,
              status: 'model_locked',
              testStatus: 'active',
              rateLimitedUntil: null,
              cooldownRemainingMs: 0,
              backoffLevel: 0,
              errorCode: '429',
              lastErrorType: 'rate_limited',
              lastErrorAt: '2026-11-04T02:09:21.010Z',
              lockouts: [
                { model: 'deepseek-v4.1-flash-free', reason: 'rate_limited', remainingMs: 80381000 },
              ],
            },
          ],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, cleared: 1, lockoutsCleared: 1 }), { status: 200 });
    },
    () => ({ Accept: 'application/json', 'x-omniroute-cli-token': 'test-token' }),
  );

  const cooldowns = await client.getCooldowns();
  assert.equal(cooldowns.length, 1);
  assert.equal(cooldowns[0].id, '67b5a848-b866-4bc9-8f7f-5f7ee408231d');
  assert.equal(cooldowns[0].lockouts[0].model, 'deepseek-v4.1-flash-free');
  assert.equal(cooldowns[0].lockouts[0].remainingMs, 80381000);

  await client.clearCooldowns(['67b5a848-b866-4bc9-8f7f-5f7ee408231d']);
  await client.ensureFastRecoverySettings();

  assert.equal(calls.length, 4);
  assert.deepEqual(calls[1], {
    url: 'http://127.0.0.1:20130/api/resilience/cooldowns',
    method: 'POST',
    body: { connectionIds: ['67b5a848-b866-4bc9-8f7f-5f7ee408231d'] },
  });
  assert.equal(calls[2].url, 'http://127.0.0.1:20130/api/settings');
  assert.equal(calls[2].method, 'PATCH');
  assert.equal(calls[2].body.modelLockout.maxCooldownMs, 15000);
  assert.equal(calls[3].url, 'http://127.0.0.1:20130/api/resilience');
  assert.equal(calls[3].method, 'PATCH');
  assert.equal(calls[3].body.connectionCooldown.apikey.useUpstreamRetryHints, false);
});

test('healOmniRouteCooldowns clears multi-hour retry-after lockouts and recovers after grace window while skipping terminal or permanent 404 locks', async () => {
  const clearedIds = [];
  const clearedModels = [];
  const nowMs = Date.parse('2026-11-04T02:09:40.000Z');
  const fakeClient = {
    getCooldowns: async () => [
      {
        id: 'o2a-main',
        provider: 'openai-compatible-chat-156fe891-27d8-49d1-9139-9c09989f0885',
        name: 'main',
        authType: 'apikey',
        priority: 1,
        isActive: true,
        status: 'model_locked',
        testStatus: 'active',
        rateLimitedUntil: null,
        cooldownRemainingMs: 0,
        backoffLevel: 0,
        errorCode: '429',
        lastErrorType: 'rate_limited',
        lastErrorAt: '2026-11-04T02:09:21.010Z',
        lockouts: [
          { model: 'deepseek-v4.1-flash-free', reason: 'rate_limited', remainingMs: 80362000 },
        ],
      },
      {
        id: 'fresh-cooldown',
        provider: 'codex',
        name: 'codex-1',
        authType: 'oauth',
        priority: 1,
        isActive: true,
        status: 'cooling_down',
        testStatus: 'unavailable',
        rateLimitedUntil: '2026-11-04T02:09:45.000Z',
        cooldownRemainingMs: 5000,
        backoffLevel: 1,
        errorCode: '429',
        lastErrorType: 'rate_limited',
        lastErrorAt: '2026-11-04T02:09:38.000Z',
        lockouts: [],
      },
      {
        id: 'terminal-conn',
        provider: 'codex',
        name: 'banned-acc',
        authType: 'oauth',
        priority: 2,
        isActive: true,
        status: 'terminal',
        testStatus: 'banned',
        rateLimitedUntil: null,
        cooldownRemainingMs: 999999,
        backoffLevel: 5,
        errorCode: '403',
        lastErrorType: 'banned',
        lastErrorAt: '2026-11-04T02:00:00.000Z',
        lockouts: [
          { model: 'gpt-5', reason: 'not_found', remainingMs: 86400000 },
        ],
      },
    ],
    clearCooldowns: async (ids) => { clearedIds.push(...ids); },
    clearModelCooldown: async (provider, model) => { clearedModels.push({ provider, model }); },
  };

  const result = await healOmniRouteCooldowns(fakeClient, { nowMs, maxCooldownMs: 15000, minGraceMs: 10000 });
  assert.deepEqual(result.clearedConnectionIds, ['o2a-main']);
  assert.deepEqual(clearedIds, ['o2a-main']);
  assert.deepEqual(clearedModels, [
    {
      provider: 'openai-compatible-chat-156fe891-27d8-49d1-9139-9c09989f0885',
      model: 'deepseek-v4.1-flash-free',
    },
  ]);
});

test('createOmniRouteAutoHealer enforces fast recovery settings once and re-applies after OmniRoute restart or update', async () => {
  const counters = { settingsCalls: 0, healCalls: 0, failSettingsOnce: true, failCooldownsOnce: false };
  const fakeClient = {
    ensureFastRecoverySettings: async () => {
      counters.settingsCalls += 1;
      if (counters.failSettingsOnce) {
        counters.failSettingsOnce = false;
        throw new Error('HTTP 503 OmniRoute booting');
      }
    },
    getCooldowns: async () => {
      counters.healCalls += 1;
      if (counters.failCooldownsOnce) {
        counters.failCooldownsOnce = false;
        throw new Error('ECONNREFUSED during omniroute update restart');
      }
      return [];
    },
    clearCooldowns: async () => {},
    clearModelCooldown: async () => {},
  };

  const healer = createOmniRouteAutoHealer(fakeClient, { intervalMs: 60000 });
  // 1st run: settings fails (503 booting), so settingsApplied stays false
  await healer.runNow();
  assert.equal(counters.settingsCalls, 1);
  // 2nd run: settings succeeds (200), settingsApplied becomes true
  await healer.runNow();
  assert.equal(counters.settingsCalls, 2);
  // 3rd run: settings is NOT called again while OmniRoute stays up
  await healer.runNow();
  assert.equal(counters.settingsCalls, 2);
  // 4th run: OmniRoute restarts/updates (getCooldowns throws), resetting settingsApplied = false
  counters.failCooldownsOnce = true;
  await healer.runNow();
  // 5th run: OmniRoute is back after update -> settings are automatically re-applied!
  await healer.runNow();
  healer.stop();

  assert.equal(counters.settingsCalls, 3);
  assert.equal(counters.healCalls, 5);
});
