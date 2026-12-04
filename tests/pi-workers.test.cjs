const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createPiWorkersService } = require('../.test-build/main/pi-workers.js');

const roles = {
  coder: { model: 'coder', thinking: 'low' },
  debugger: { model: 'debugger', thinking: 'medium' },
  explorer: { model: 'utility', thinking: 'high' },
};

async function fixture(context) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-pi-workers-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'agent'), { recursive: true });
  await fs.writeFile(path.join(root, 'agent', 'models.json'), JSON.stringify({
    providers: { omniroute: { apiKey: 'sk-model-secret', models: [
      { id: 'coder', name: 'Coder', apiKey: 'sk-model-secret' },
      { id: 'debugger', name: 'Debugger', settings: { token: 'Bearer model-secret' } },
      { id: 'utility', name: 'Utility' },
      { id: 'cx/gpt-6.1-sol', name: 'GPT 6.1' },
    ] } },
  }));
  return { root, service: createPiWorkersService(root) };
}

function manifest(id, startedAt, overrides = {}) {
  return {
    version: 1, id, workflowId: 'workflow-main', parentId: null, title: 'Assigned task', role: 'coder',
    model: 'coder', thinking: 'low', project: 'C:\\Users\\person\\private-project', status: 'completed',
    startedAt, finishedAt: startedAt, durationSeconds: 12, launcherPid: 2147483647, workerPid: null,
    tokens: null, tools: [{ id: 'tool-1', name: 'read_file', detail: 'Read C:\\Users\\person\\private-project\\file.ts with sk-private-secret', status: 'completed', durationSeconds: 1 }],
    summary: 'Done. Authorization: Bearer private-token', error: null, ...overrides,
  };
}

test('saves only future worker config with revision checks and excludes registered model credentials', async context => {
  const { root, service } = await fixture(context);
  const initial = await service.getPiWorkerDashboard();
  assert.equal(initial.config.revision, 0);
  assert.deepEqual(initial.models.map(({ id }) => id), ['coder', 'debugger', 'utility', 'cx/gpt-6.1-sol']);
  assert.equal(JSON.stringify(initial).includes('sk-model-secret'), false);
  const saved = await service.savePiWorkerConfig({ version: 1, revision: 0, roles: {
    ...roles, coder: { model: 'cx/gpt-6.1-sol', thinking: 'high' },
  } });
  assert.equal(saved.revision, 1);
  assert.equal(saved.roles.coder.model, 'cx/gpt-6.1-sol');
  const disk = JSON.parse(await fs.readFile(path.join(root, 'agent', 'workers.json'), 'utf8'));
  assert.deepEqual(disk.roles, saved.roles);
  await assert.rejects(service.savePiWorkerConfig({ version: 1, revision: 0, roles }), /changed|revision/i);
  assert.equal(JSON.stringify(await service.getPiWorkerDashboard()).includes('apiKey'), false);
});

test('bounds recent runs, sorts by start time, rejects malformed/traversal details and redacts results', async context => {
  const { root, service } = await fixture(context);
  const runsDir = path.join(root, 'worker-runs');
  await fs.mkdir(runsDir);
  const ids = [];
  for (let index = 0; index < 25; index += 1) {
    const id = randomUUID();
    ids.push(id);
    const startedAt = new Date(Date.UTC(2026, 0, index + 1)).toISOString();
    await fs.writeFile(path.join(runsDir, `${id}.json`), JSON.stringify(manifest(id, startedAt, { status: 'running', configRevision: 0 })));
  }
  const badId = randomUUID();
  await fs.writeFile(path.join(runsDir, `${badId}.json`), '{broken');
  const dashboard = await service.getPiWorkerDashboard({ limit: 2 });
  assert.equal(dashboard.runs.length, 2);
  assert.deepEqual(dashboard.runs.map(run => run.id), ids.slice(-2).reverse());
  assert.ok(dashboard.warnings.length > 0, 'malformed manifests produce concise warnings');
  assert.equal(dashboard.runs[0].status, 'interrupted', 'dead launcher is represented as interrupted without changing disk');
  const detail = await service.getPiWorkerRun(ids[24]);
  assert.equal(detail.project, undefined);
  assert.equal(detail.summary.includes('private-token'), false);
  assert.equal(detail.tools[0].detail.includes('sk-private-secret'), false);
  assert.equal(detail.tools[0].detail.includes('C:\\Users\\person'), false);
  assert.equal(await service.getPiWorkerRun('../agent/models.json'), null);
});
