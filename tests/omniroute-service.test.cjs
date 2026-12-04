const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ensureOmniRouteServer: startService, isPm2ManagedOmniRoute } = require('../.test-build/main/omniroute-service.js');
const fastStandaloneOptions = (extra = {}) => ({
  sleep: async () => {},
  prepareUpdate: async () => ({ status: 'up-to-date' }),
  allowSpawn: true,
  prestartAttempts: 6,
  ...extra,
});
const ensureOmniRouteServer = (request, launch, portIsListening = async () => false, options = fastStandaloneOptions()) => startService(request, launch, portIsListening, options);

test('reuses a listening OmniRoute despite initial HTTP timeouts and 503 responses', async () => {
  let checks = 0;
  let launches = 0;
  const request = async () => {
    checks += 1;
    if (checks < 5) throw new Error('HTTP readiness timed out');
    if (checks < 9) return new Response('starting', { status: 503 });
    return new Response('ready');
  };
  const result = await ensureOmniRouteServer(request, () => { launches += 1; return true; }, async () => true);
  assert.deepEqual(result, { success: true });
  assert.deepEqual(await ensureOmniRouteServer(request, () => { launches += 1; return true; }), { success: true });
  assert.equal(launches, 0, 'A listening service must never trigger another CLI launch');
});

test('does not start another process when the port status cannot be determined', async () => {
  let launches = 0;
  const result = await ensureOmniRouteServer(
    async () => { throw new Error('HTTP timeout'); },
    () => { launches += 1; return true; },
    async () => { throw new Error('Port inspection failed'); },
  );
  assert.deepEqual(result, { success: false, error: 'Port inspection failed' });
  assert.equal(launches, 0);
});

test('simultaneous tab and retry requests share one OmniRoute launch', async () => {
  let launches = 0;
  let ready = false;
  const request = async () => {
    if (!ready) throw new Error('connection refused');
    return new Response('ready', { status: 200 });
  };
  const launch = () => { launches += 1; ready = true; return true; };
  assert.deepEqual(await Promise.all([
    ensureOmniRouteServer(request, launch),
    ensureOmniRouteServer(request, launch),
  ]), [{ success: true }, { success: true }]);
  assert.equal(launches, 1);
});

test('does not launch a second OmniRoute process when the service is already running', async () => {
  let launches = 0;
  const request = async () => new Response('ready', { status: 200 });

  const ready = await ensureOmniRouteServer(request, () => { launches += 1; return true; });

  assert.equal(ready.success, true);
  assert.equal(launches, 0);
});

test('returns the launch failure reason and allows a later retry', async () => {
  const offline = async () => { throw new Error('connection refused'); };
  const failure = await ensureOmniRouteServer(
    offline,
    async () => { throw new Error('Node executable not found'); },
    async () => false,
    fastStandaloneOptions({ prepareUpdate: async () => ({ status: 'up-to-date' }) }),
  );
  assert.deepEqual(failure, { success: false, error: 'Node executable not found' });
  assert.deepEqual(await ensureOmniRouteServer(async () => new Response('ready')), { success: true });
});

test('waits for the Windows startup process before launching another OmniRoute instance', async () => {
  let checks = 0;
  let launches = 0;
  const request = async () => {
    checks += 1;
    if (checks < 3) throw new Error('connection refused');
    return new Response('ready', { status: 200 });
  };

  const ready = await ensureOmniRouteServer(request, () => { launches += 1; return true; });

  assert.equal(ready.success, true);
  assert.equal(launches, 0);
  assert.equal(checks, 3);
});

test('launches OmniRoute and waits for its local endpoint to become ready', async () => {
  let checks = 0;
  let launches = 0;
  let launched = false;
  const request = async () => {
    checks += 1;
    if (!launched) throw new Error('connection refused');
    return new Response('ready', { status: 200 });
  };

  const ready = await ensureOmniRouteServer(
    request,
    () => { launches += 1; launched = true; return true; },
    async () => false,
    fastStandaloneOptions({ prepareUpdate: async () => ({ status: 'up-to-date' }) }),
  );

  assert.equal(ready.success, true);
  assert.equal(launches, 1);
  assert.equal(checks, 8);
});

const fastOptions = (prepareUpdate, extra = {}) => ({
  sleep: async () => {},
  prepareUpdate,
  allowSpawn: true,
  prestartAttempts: 6,
  ...extra,
});

test('checks and applies an OmniRoute update before launching a cold server', async () => {
  const events = [];
  let launched = false;
  const request = async () => {
    if (!launched) throw new Error('connection refused');
    return new Response('ready');
  };
  const result = await startService(request, () => { events.push('launch'); launched = true; return true; }, async () => false,
    fastOptions(async (serverRunning) => { events.push(`update:${serverRunning}`); return { status: 'updated' }; }));

  assert.deepEqual(result, { success: true });
  assert.deepEqual(events, ['update:false', 'launch'], 'the update must finish before the server is spawned');
});

test('still launches the installed build when the update check cannot reach the registry', async () => {
  let launched = false;
  const request = async () => {
    if (!launched) throw new Error('connection refused');
    return new Response('ready');
  };
  const result = await startService(request, () => { launched = true; return true; }, async () => false,
    fastOptions(async () => ({ status: 'unavailable', error: 'registry offline' })));

  assert.deepEqual(result, { success: true }, 'a healthy local server must not be reported as failed because an update check failed');
});

test('never launches or mutates anything while an OmniRoute port is already serving', async () => {
  let launches = 0;
  let updateServerRunning = null;
  const result = await startService(
    async () => { throw new Error('HTTP timeout'); },
    () => { launches += 1; return true; },
    async () => true,
    fastOptions(async (serverRunning) => {
      updateServerRunning = serverRunning;
      return { status: 'pending', reason: 'server-running' };
    }),
  );

  assert.equal(result.success, false, 'a listening but unresponsive port is reported to the user, not relaunched');
  assert.equal(launches, 0);
  assert.equal(updateServerRunning, true, 'the update policy must see that the server is running');
});

test('waits through a cold boot far longer than the legacy 30s budget', async () => {
  let checks = 0;
  let launched = false;
  const request = async () => {
    checks += 1;
    if (!launched || checks < 100) throw new Error('connection refused');
    return new Response('ready');
  };
  const result = await startService(request, () => { launched = true; return true; }, async () => false,
    fastOptions(async () => ({ status: 'up-to-date' })));

  assert.deepEqual(result, { success: true }, `slow cold boot must not be a false failure (checks=${checks})`);
  assert.ok(checks >= 100);
});

test('checks updates without mutation when the server is already HTTP ready', async () => {
  let checked = false;
  const result = await startService(async () => new Response('ready'), () => { throw new Error('must not launch'); }, async () => true,
    fastOptions(async (running) => { assert.equal(running, true); checked = true; return { status: 'pending', reason: 'server-running' }; }));
  assert.deepEqual(result, { success: true });
  assert.equal(checked, true);
});

test('does not launch from an installation that may still be changing after a failed update', async () => {
  let launches = 0;
  const result = await startService(async () => { throw new Error('offline'); },
    () => { launches += 1; return true; }, async () => false,
    fastOptions(async () => ({ status: 'failed', error: 'installation incomplete' })));
  assert.deepEqual(result, { success: false, error: 'installation incomplete' });
  assert.equal(launches, 0);
});

test('simultaneous callers share one update and one launch', async () => {
  let launches = 0;
  let updates = 0;
  let launched = false;
  const request = async () => {
    if (!launched) throw new Error('connection refused');
    return new Response('ready');
  };
  const launch = () => { launches += 1; launched = true; return true; };
  const prepareUpdate = async () => {
    updates += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { status: 'updated' };
  };
  const [first, second] = await Promise.all([
    startService(request, launch, async () => false, fastOptions(prepareUpdate)),
    startService(request, launch, async () => false, fastOptions(prepareUpdate)),
  ]);

  assert.deepEqual([first, second], [{ success: true }, { success: true }]);
  assert.equal(updates, 1);
  assert.equal(launches, 1);
});

test('when PM2 manages omniroute-local, waits past 3s cold boot and reuses without spawning or cold updating', async (context) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-pm2-cfg-'));
  context.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const pm2ConfigPath = path.join(tempDir, 'runtime-services.config.cjs');
  fs.writeFileSync(pm2ConfigPath, "module.exports = { apps: [{ name: 'omniroute-local' }] };\n", 'utf8');

  let checks = 0;
  let launches = 0;
  const updateCalls = [];
  const request = async () => {
    checks += 1;
    if (checks < 100) throw new Error('connection refused');
    return new Response('ready', { status: 200 });
  };

  const result = await startService(
    request,
    () => { launches += 1; return true; },
    async () => false,
    {
      sleep: async () => {},
      pm2ConfigPath,
      prepareUpdate: async (serverRunning) => {
        updateCalls.push(serverRunning);
        return { status: 'up-to-date' };
      },
    },
  );

  assert.deepEqual(result, { success: true });
  assert.equal(launches, 0, 'PM2-managed OmniRoute must never trigger a second Anca spawn');
  assert.equal(checks, 100);
  assert.deepEqual(updateCalls, [true], 'must treat PM2-adopted service as running during update check');
});

test('when PM2 manages omniroute-local and port never opens, refuses to spawn a competing instance', async (context) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-pm2-down-'));
  context.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const pm2ConfigPath = path.join(tempDir, 'runtime-services.config.cjs');
  fs.writeFileSync(pm2ConfigPath, "module.exports = { apps: [{ name: 'omniroute-local' }] };\n", 'utf8');

  let checks = 0;
  let launches = 0;
  let updates = 0;
  const result = await startService(
    async () => { checks += 1; throw new Error('connection refused'); },
    () => { launches += 1; return true; },
    async () => false,
    {
      sleep: async () => {},
      pm2ConfigPath,
      prepareUpdate: async () => { updates += 1; return { status: 'up-to-date' }; },
    },
  );

  assert.equal(result.success, false);
  assert.match(result.error, /PM2|omniroute-local/);
  assert.equal(launches, 0);
  assert.equal(updates, 0);
  assert.ok(checks > 100, `must wait full PM2 cold-boot window before failing (checks=${checks})`);
});

test('even without PM2 config, prestart waits well beyond legacy 3s before fallback launch', async (context) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const missingPm2Config = path.join(os.tmpdir(), `nonexistent-${Date.now()}.cjs`);

  let checks = 0;
  let launches = 0;
  const result = await startService(
    async () => {
      checks += 1;
      if (checks < 25) throw new Error('connection refused');
      return new Response('ready', { status: 200 });
    },
    () => { launches += 1; return true; },
    async () => false,
    {
      sleep: async () => {},
      pm2ConfigPath: missingPm2Config,
      prepareUpdate: async () => ({ status: 'up-to-date' }),
    },
  );

  assert.deepEqual(result, { success: true });
  assert.equal(launches, 0, 'slow startup arriving after 3s (25 checks) must still be reused');
  assert.equal(checks, 25);
});

test('isPm2ManagedOmniRoute ignores commented-out entries and missing files', (context) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-pm2-comment-'));
  context.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const missingPath = path.join(tempDir, 'missing.cjs');
  assert.equal(isPm2ManagedOmniRoute(missingPath), false);

  const commentedPath = path.join(tempDir, 'commented.cjs');
  fs.writeFileSync(commentedPath, "module.exports = { apps: [/* { name: 'omniroute-local' } */] };\n", 'utf8');
  assert.equal(isPm2ManagedOmniRoute(commentedPath), false);

  const lineCommentedPath = path.join(tempDir, 'line-commented.cjs');
  fs.writeFileSync(lineCommentedPath, "// name: 'omniroute-local'\nmodule.exports = { apps: [] };\n", 'utf8');
  assert.equal(isPm2ManagedOmniRoute(lineCommentedPath), false);
});
