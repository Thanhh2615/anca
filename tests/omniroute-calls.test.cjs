const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRecentCallLogs } = require('../.test-build/main/omniroute-monitor.js');

test('recent activity skips connection checks before limiting history and retains failed real calls', () => {
  const temporaryDirectory = os.tmpdir();
  const fixtureDirectory = fs.mkdtempSync(path.join(temporaryDirectory, 'anca-call-history-'));
  const originalHomeDirectory = os.homedir;
  const logsDirectory = path.join(fixtureDirectory, '.omniroute', 'call_logs');
  const writeCall = (name, payload, age) => {
    const filePath = path.join(logsDirectory, `${name}.json`);
    fs.writeFileSync(filePath, JSON.stringify(payload));
    const modifiedAt = new Date(Date.now() - age * 1000);
    fs.utimesSync(filePath, modifiedAt, modifiedAt);
  };

  try {
    fs.mkdirSync(logsDirectory, { recursive: true });
    os.homedir = () => fixtureDirectory;
    for (const index of Array.from({ length: 35 }, (_, index) => index)) {
      writeCall(`check-${index}`, { summary: {
        id: `check-${index}`,
        model: index % 2 === 0 ? 'connection-test' : 'provider-model',
        requestedModel: index % 2 === 0 ? undefined : ' Connection-Test ',
        status: 429,
      } }, index);
    }
    writeCall('real-error', { summary: { id: 'real-error', model: 'gemini-flash', status: 429 } }, 60);
    writeCall('real-success', { summary: { id: 'real-success', model: 'deepseek', status: 200 } }, 61);

    const calls = loadRecentCallLogs();
    assert.deepEqual(calls.map((call) => call.id), ['real-error', 'real-success']);
    assert.equal(calls[0].status, '429');
  } finally {
    os.homedir = originalHomeDirectory;
    assert.equal(path.dirname(fixtureDirectory), path.resolve(temporaryDirectory));
    assert.ok(path.basename(fixtureDirectory).startsWith('anca-call-history-'));
    fs.rmSync(fixtureDirectory, { recursive: true, force: true });
  }
});

test('recent activity filters out model-sync calls', () => {
  const temporaryDirectory = os.tmpdir();
  const fixtureDirectory = fs.mkdtempSync(path.join(temporaryDirectory, 'anca-call-modelsync-'));
  const originalHomeDirectory = os.homedir;
  const logsDirectory = path.join(fixtureDirectory, '.omniroute', 'call_logs');
  const writeCall = (name, payload, age) => {
    const filePath = path.join(logsDirectory, `${name}.json`);
    fs.writeFileSync(filePath, JSON.stringify(payload));
    const modifiedAt = new Date(Date.now() - age * 1000);
    fs.utimesSync(filePath, modifiedAt, modifiedAt);
  };

  try {
    fs.mkdirSync(logsDirectory, { recursive: true });
    os.homedir = () => fixtureDirectory;

    writeCall('sync-1', { summary: { id: 'sync-1', model: 'model-sync (codex)', status: 200 } }, 10);
    writeCall('sync-2', { summary: { id: 'sync-2', model: 'model-sync (openai-compatible-chat-abc)', status: 200 } }, 20);
    writeCall('sync-3', { summary: { id: 'sync-3', model: 'model-sync (opencode)', status: 403 } }, 30);
    writeCall('sync-4', { summary: { id: 'sync-4', model: 'model-sync', status: 200 } }, 40);
    writeCall('sync-5', { summary: { id: 'sync-5', requestedModel: 'model-sync (custom)', status: 200 } }, 50);
    writeCall('real-call', { summary: { id: 'real-call', model: 'gpt-4o', status: 200 } }, 60);

    const calls = loadRecentCallLogs();
    assert.deepEqual(calls.map((call) => call.id), ['real-call']);
  } finally {
    os.homedir = originalHomeDirectory;
    fs.rmSync(fixtureDirectory, { recursive: true, force: true });
  }
});

test('formatOmniRoutePackage normalizes empty and internal provider UUIDs to Goi chuan', () => {
  const { formatOmniRoutePackage, formatOmniRouteRoute } = require('../.test-build/shared/omniroute-calls.js');
  assert.equal(formatOmniRoutePackage(undefined), 'Gói chuẩn');
  assert.equal(formatOmniRoutePackage(''), 'Gói chuẩn');
  assert.equal(formatOmniRoutePackage('openai-compatible-chat-28564e8b-db98-47ef-92f5-6959c52468f6'), 'Gói chuẩn');
  assert.equal(formatOmniRoutePackage('openai-compatible-28564e8b-db98-47ef-92f5-6959c52468f6'), 'Gói chuẩn');
  assert.equal(formatOmniRoutePackage('Combo VIP'), 'Combo VIP');
  assert.equal(formatOmniRoutePackage('orchestrator'), 'orchestrator');

  assert.equal(formatOmniRouteRoute({ combo: 'Combo VIP' }), 'Combo VIP');
  assert.equal(formatOmniRouteRoute({ package: 'Gói PRO' }), 'Gói PRO');
  assert.equal(formatOmniRouteRoute({ provider: 'openai-compatible-chat-28564e8b-db98-47ef-92f5-6959c52468f6' }), 'OpenAI Compatible');
  assert.equal(formatOmniRouteRoute({ provider: 'codex' }), 'codex');
  assert.equal(formatOmniRouteRoute({}), 'OmniRoute');
});
