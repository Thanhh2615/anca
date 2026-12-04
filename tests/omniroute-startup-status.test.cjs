const { test } = require('node:test');
const assert = require('node:assert/strict');

const status = require('../.test-build/main/omniroute-startup-status.js');
const { ensureOmniRouteServer } = require('../.test-build/main/omniroute-service.js');

const fastOptions = (prepareUpdate) => ({
  sleep: async () => {},
  prepareUpdate,
  allowSpawn: true,
  prestartAttempts: 6,
});

test('a cold launch reports checking, launching and a launched-ready result', async () => {
  status.resetOmniRouteStartupStatus();
  const phases = [];
  const unsubscribe = status.subscribeOmniRouteStartup(snapshot => phases.push(snapshot.phase));
  let launched = false;
  const result = await ensureOmniRouteServer(
    async () => { if (!launched) throw new Error('connection refused'); return new Response('ready'); },
    () => { launched = true; return true; },
    async () => false,
    fastOptions(async () => ({ status: 'up-to-date' })),
  );
  unsubscribe();

  assert.deepEqual(result, { success: true });
  assert.ok(phases.includes('checking-service'), `snapshot must start by checking the service (${phases})`);
  assert.ok(phases.includes('checking-update'), 'cold launch must show the update check before spawning');
  assert.ok(phases.indexOf('launching') > phases.indexOf('checking-update'), 'launching must come after the update check');
  assert.ok(phases.includes('waiting-ready'), 'waiting for readiness must stay visible');
  const final = status.getOmniRouteStartupSnapshot();
  assert.equal(final.phase, 'ready');
  assert.equal(final.finished, true);
  assert.equal(final.launched, true);
  assert.equal(final.reused, false);
  assert.match(final.message, /đã khởi chạy và sẵn sàng/);
});

test('an already running OmniRoute is reported as reused and never as launched', async () => {
  status.resetOmniRouteStartupStatus();
  const phases = [];
  const unsubscribe = status.subscribeOmniRouteStartup(snapshot => phases.push(snapshot.phase));
  let launches = 0;
  const result = await ensureOmniRouteServer(
    async () => new Response('ready'),
    () => { launches += 1; return true; },
    async () => true,
    fastOptions(async () => ({ status: 'up-to-date' })),
  );
  unsubscribe();

  assert.deepEqual(result, { success: true });
  assert.equal(launches, 0);
  assert.equal(phases.includes('launching'), false, 'a reused server must not claim a launch');
  const final = status.getOmniRouteStartupSnapshot();
  assert.equal(final.phase, 'ready');
  assert.equal(final.reused, true);
  assert.equal(final.launched, false);
  assert.doesNotMatch(final.message, /khởi chạy/);
});

test('reports a failed launch with the bounded reason and marks it finished', async () => {
  status.resetOmniRouteStartupStatus();
  const result = await ensureOmniRouteServer(
    async () => { throw new Error('connection refused'); },
    async () => { throw new Error('Node executable not found'); },
    async () => false,
    fastOptions(async () => ({ status: 'up-to-date' })),
  );

  assert.deepEqual(result, { success: false, error: 'Node executable not found' });
  const final = status.getOmniRouteStartupSnapshot();
  assert.equal(final.phase, 'failed');
  assert.equal(final.finished, true);
  assert.equal(final.launched, false, 'a failed spawn must not claim a created process');
  assert.match(final.message, /Node executable not found/);
});

test('the last snapshot is cached so a renderer that loads late still sees the outcome', async () => {
  status.resetOmniRouteStartupStatus();
  let launched = false;
  await ensureOmniRouteServer(
    async () => { if (!launched) throw new Error('connection refused'); return new Response('ready'); },
    () => { launched = true; return true; },
    async () => false,
    fastOptions(async () => ({ status: 'up-to-date' })),
  );
  // No subscriber existed while the launch ran: the renderer must still get the result.
  const replayed = status.getOmniRouteStartupSnapshot();
  assert.equal(replayed.phase, 'ready');
  assert.equal(replayed.launched, true);
  assert.ok(replayed.updatedAt > 0);
});
