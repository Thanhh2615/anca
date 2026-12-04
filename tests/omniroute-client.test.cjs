const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const buildDirectory = process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build';
const { OmniRouteClient } = require(path.resolve(__dirname, buildDirectory, 'main/omniroute-client.js'));

function runAuthenticationScenario(scenario) {
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { createHmac } = require('node:crypto');
    const Module = require('node:module');
    const originalLoad = Module._load;
    const state = { lookups: 0, syncLookups: 0, reads: 0, failures: 0, salt: 'a'.repeat(64) };
    delete process.env.OMNIROUTE_CLI_SALT;
    const readSalt = () => { state.reads++; return JSON.stringify({ salt: state.salt }); };
    Module._load = function(name, ...args) {
      if (name === 'node-machine-id') return {
        machineId: async original => {
          assert.equal(original, true);
          state.lookups++;
          await new Promise(resolve => setImmediate(resolve));
          if (state.failures-- > 0) throw new Error('synthetic identity failure');
          return 'synthetic-machine';
        },
        machineIdSync: () => { state.syncLookups++; return 'synthetic-machine'; },
      };
      const loaded = originalLoad.call(this, name, ...args);
      if (name === 'fs') return { ...loaded, readFileSync: readSalt };
      if (name === 'fs/promises' || name === 'node:fs/promises') return { ...loaded, readFile: async () => readSalt() };
      return loaded;
    };
    const { OmniRouteClient } = require(${JSON.stringify(path.resolve(__dirname, buildDirectory, 'main/omniroute-client.js'))});
    const headers = [];
    const request = async (url, options) => {
      headers.push(options.headers);
      return new Response(JSON.stringify(url.endsWith('/providers') ? { connections: [] } : url.endsWith('/models') ? { models: [] } : {}));
    };
    (${scenario.toString()})().catch(error => { console.error(error); process.exitCode = 1; });
  `], { encoding: 'utf8', timeout: 10000, windowsHide: true });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
}

test('concurrent requests share asynchronous machine identity across clients without blocking the event loop', () => {
  runAuthenticationScenario(async () => {
    const loopState = { ticked: false };
    setImmediate(() => { loopState.ticked = true; });
    const first = new OmniRouteClient(request);
    const second = new OmniRouteClient(request);
    await Promise.all([first.getConnections(), second.getModelCatalog(), first.getUsage('fixture')]);
    assert.equal(state.syncLookups, 0);
    assert.equal(state.lookups, 1);
    assert.equal(state.reads, 3);
    assert.equal(loopState.ticked, true);
    assert.equal(headers.length, 3);
  });
});

test('authentication retries failed identity lookups and picks up salt rotation without exposing credentials', () => {
  runAuthenticationScenario(async () => {
    state.failures = 1;
    const client = new OmniRouteClient(request);
    await assert.rejects(client.getConnections(), /synthetic identity failure/);
    assert.equal(headers.length, 0);
    await client.getConnections();
    const original = headers.at(-1)['x-omniroute-cli-token'];
    state.salt = 'b'.repeat(64);
    await new OmniRouteClient(request).getModelCatalog();
    assert.equal(state.lookups, 2);
    assert.notEqual(headers.at(-1)['x-omniroute-cli-token'], original);
    assert.equal(headers.at(-1)['x-omniroute-cli-token'], createHmac('sha256', 'synthetic-machine').update(state.salt).digest('hex'));
  });
});

test('all endpoints await asynchronous header suppliers and reject before fetch on auth failure', async () => {
  const requested = [];
  const client = new OmniRouteClient(async (url, options) => {
    assert.equal(options.headers.Accept, 'application/json');
    requested.push(url);
    return new Response(JSON.stringify(url.endsWith('/providers') ? { connections: [] } : url.endsWith('/models') ? { models: [] } : {}));
  }, async () => { await new Promise(resolve => setImmediate(resolve)); return { Accept: 'application/json' }; });
  await Promise.all([client.getConnections(), client.getModelCatalog(), client.getUsage('fixture')]);
  assert.equal(requested.length, 3);
  const failed = new OmniRouteClient(async () => { assert.fail('fetch must not run'); }, async () => { throw new Error('auth unavailable'); });
  await assert.rejects(failed.getConnections(), /auth unavailable/);
  await assert.rejects(failed.getModelCatalog(), /auth unavailable/);
  await assert.rejects(failed.getUsage('fixture'), /auth unavailable/);
});

test('OmniRoute model sync returns only safe model metadata from the local catalog', async () => {
  const calls = [];
  const client = new OmniRouteClient(async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ models: [{
      provider: 'antigravity',
      model: 'gemini-3.8-flash-low',
      fullModel: 'antigravity/gemini-3.8-flash-low',
      name: 'Gemini 3.8 Flash (Low)',
      alias: 'gemini-3.8-flash-low',
      available: true,
      supportsVision: true,
      apiKey: 'must-not-cross-ipc',
    }] }), { status: 200 });
  }, () => ({ 'x-omniroute-cli-token': 'local-only-token' }));

  const models = await client.getModelCatalog();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:20130/api/models');
  assert.equal(calls[0].options.redirect, 'error');
  assert.deepEqual(models, [{
    provider: 'antigravity',
    model: 'gemini-3.8-flash-low',
    fullModel: 'antigravity/gemini-3.8-flash-low',
    name: 'Gemini 3.8 Flash (Low)',
    alias: 'gemini-3.8-flash-low',
    available: true,
    supportsVision: true,
  }]);
  assert.equal(JSON.stringify(models).includes('must-not-cross-ipc'), false);
});
