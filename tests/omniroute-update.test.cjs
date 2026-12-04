const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prepareOmniRouteUpdate } = require('../.test-build/main/omniroute-update.js');

const CHECK = ['update', '--check'];
const APPLY = ['update', '--apply', '--yes'];

const recordRun = (exitCodes) => {
  const calls = [];
  const run = async (args, timeoutMs) => {
    calls.push({ args, timeoutMs });
    const code = exitCodes.shift();
    if (code instanceof Error) throw code;
    return { exitCode: code === undefined ? 0 : code, stdout: code === 1 ? 'Update available: 3.8.51 → 3.8.52' : '' };
  };
  return { run, calls };
};

test('reports up-to-date without applying anything when the installed build is current', async () => {
  const { run, calls } = recordRun([0]);
  const result = await prepareOmniRouteUpdate({ serverRunning: false, run });
  assert.deepEqual(result, { status: 'up-to-date' });
  assert.deepEqual(calls.map((call) => call.args), [CHECK]);
});

test('applies the upstream CLI update on a cold start before the server is launched', async () => {
  const { run, calls } = recordRun([1, 0]);
  const result = await prepareOmniRouteUpdate({ serverRunning: false, run });
  assert.deepEqual(result, { status: 'updated' });
  assert.deepEqual(calls.map((call) => call.args), [CHECK, APPLY]);
});

test('never mutates the installation while OmniRoute is already listening', async () => {
  const { run, calls } = recordRun([1]);
  const result = await prepareOmniRouteUpdate({ serverRunning: true, run });
  assert.deepEqual(result, { status: 'pending', reason: 'server-running' });
  assert.deepEqual(calls.map((call) => call.args), [CHECK], 'a running server must only be checked, never updated');
});

test('reports failure without claiming rollback when the update install fails', async () => {
  const { run, calls } = recordRun([1, 7]);
  const result = await prepareOmniRouteUpdate({ serverRunning: false, run });
  assert.equal(result.status, 'failed');
  assert.match(result.error, /7/);
  assert.deepEqual(calls.map((call) => call.args), [CHECK, APPLY]);
});

test('an unreachable registry falls back to the installed build without applying', async () => {
  const { run, calls } = recordRun([new Error('npm view timed out')]);
  const result = await prepareOmniRouteUpdate({ serverRunning: false, run });
  assert.equal(result.status, 'unavailable');
  assert.match(result.error, /timed out/);
  assert.deepEqual(calls.map((call) => call.args), [CHECK]);
});

test('does not apply when the CLI exits 1 because its registry check failed', async () => {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    return { exitCode: 1, stdout: 'Could not check latest version. Is npm available?' };
  };
  const result = await prepareOmniRouteUpdate({ serverRunning: false, run });
  assert.equal(result.status, 'unavailable');
  assert.deepEqual(calls, [CHECK]);
});

test('defers applying when another launcher starts the server during the update check', async () => {
  const { run, calls } = recordRun([1, 0]);
  const result = await prepareOmniRouteUpdate({ serverRunning: false, run, serverIsRunning: async () => true });
  assert.deepEqual(result, { status: 'pending', reason: 'server-running' });
  assert.deepEqual(calls.map((call) => call.args), [CHECK]);
});

test('bounds every CLI invocation with a positive timeout', async () => {
  const { run, calls } = recordRun([1, 0]);
  await prepareOmniRouteUpdate({ serverRunning: false, run });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.ok(Number.isInteger(call.timeoutMs) && call.timeoutMs > 0, `missing bound: ${JSON.stringify(call)}`);
  }
});
