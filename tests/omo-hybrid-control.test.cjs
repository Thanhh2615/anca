const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { callHybridControl } = require('../.test-build/main/omo-hybrid-control-service.js');
const { hybridOperationSchema } = require('../.test-build/shared/omo-hybrid-control.js');

test('Hybrid polling checkpoints persist without synchronous filesystem work on the IPC thread', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-checkpoint-'));
  const registrationPath = path.join(root, 'service.json');
  const indexRoot = path.join(root, 'index');
  fs.writeFileSync(registrationPath, JSON.stringify({ id: 'service', url: 'http://127.0.0.1:34567', password: 'fixture-private-password', version: '2.0.32', pid: 1 }));
  const originalMkdir = fs.mkdirSync;
  const synchronousCalls = [];
  fs.mkdirSync = function(directory, ...args) {
    if (directory === indexRoot) synchronousCalls.push(directory);
    return originalMkdir.call(this, directory, ...args);
  };
  try {
    const fetchImpl = async url => new Response(JSON.stringify(url.includes('/api/rpc/')
      ? { output: { protocolVersion: 2, result: [] } }
      : url.endsWith('/api/project') ? [{ id: 'project', canonical: root, time: { active: 1 } }]
        : { data: [{ id: 'session', agent: 'hybrid', model: { providerID: 'fixture', id: 'model' }, time: { updated: 1 } }] }));
    await callHybridControl('operations', { projectId: 'project', sessionId: 'session', limit: 20 }, { registrationPath, indexRoot, fetchImpl });
    assert.deepEqual(synchronousCalls, [], 'Recurring checkpoints must yield while the disk is busy');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(indexRoot, 'operations.v1.json'), 'utf8')).projection, []);
  } finally {
    fs.mkdirSync = originalMkdir;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('legacy numeric timeout receipts remain readable without accepting arbitrary reason payloads', () => {
  const reasonSchema = hybridOperationSchema.shape.reason;
  assert.equal(reasonSchema.parse(23), 'transportTimeout');
  assert.equal(reasonSchema.parse('cancelled'), 'cancelled');
  assert.equal(reasonSchema.safeParse({ code: 23 }).success, false);
  assert.equal(reasonSchema.safeParse(24).success, false);
});

test('control rejects cross-session targets before invoking a write RPC and never forwards credential material', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-ipc-control-'));
  try {
    const registrationPath = path.join(root, 'service.json');
    fs.writeFileSync(registrationPath, JSON.stringify({ id: 'service', url: 'http://127.0.0.1:34567', password: 'fixture-private-password', version: '2.0.32', pid: 1 }));
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      const body = url.endsWith('/api/project')
        ? [{ id: 'project', canonical: root, time: { active: 1 } }]
        : { data: [{ id: 'ses_current', agent: 'hybrid', model: { providerID: 'custom', id: 'manual' }, time: { updated: 1 } }] };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    await assert.rejects(() => callHybridControl('apply', { projectId: 'project', sessionId: 'ses_current', target: { scope: 'session', sessionID: 'ses_other' }, expectedRevision: 'before', operationId: 'operation-id', previewHash: 'hash', patch: { routes: [{ role: 'coder', action: 'reset' }] } }, { registrationPath, fetchImpl }), /không khớp/);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(call => !call.url.includes('/api/rpc/')));
    assert.ok(calls.every(call => call.options.headers.authorization.startsWith('Basic ')));
    assert.ok(calls.every(call => !String(call.options.body).includes('fixture-private-password')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('control refuses arbitrary renderer paths/commands before reading a runtime registration', async () => {
  await assert.rejects(() => callHybridControl('preview', { projectId: 'project', sessionId: 'session', target: { scope: 'global' }, expectedRevision: 'revision', patch: { configPath: 'C:/Users/example/.config/opencode/opencode.json', command: 'replace-config' } }), /unrecognized/i);
});

