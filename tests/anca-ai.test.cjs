const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const buildDirectory = process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build';
const { createAncaAiService } = require(path.resolve(__dirname, buildDirectory, 'main/anca-ai.js'));

const models = { data: [{ id: 'gpt-6.1-sol', name: 'Sol' }, { id: 'trial-model', name: 'Trial' }] };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
async function setup(fetcher) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-ai-test-'));
  const service = createAncaAiService({ root, fetch: fetcher, resolveCredential: async source => ({
    baseUrl: source === 'cockpit' ? 'http://127.0.0.1:9001/v1' : 'http://localhost:20130/v1',
    credential: `secret-${source}`,
  }) });
  return { root, service, close: () => fs.rm(root, { recursive: true, force: true }) };
}

test('same frozen case prompt is sent through both selected routes and credentials never enter reports', async () => {
  const calls = [];
  const env = await setup(async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith('/models')) return response(models);
    if (String(url).includes('/responses')) return response({ status: 'completed', output: [{ content: [{ type: 'output_text', text: 'Cockpit result' }] }], usage: { input_tokens: 4, output_tokens: 5, total_tokens: 9 } });
    return response({ choices: [{ finish_reason: 'stop', message: { content: 'Omni result' } }], usage: { prompt_tokens: 6, completion_tokens: 7, total_tokens: 13 } });
  });
  try {
    const created = await env.service.createCase({ title: 'Frozen', task: 'Solve exactly', context: 'Original context', criteria: 'Use evidence' });
    await env.service.runCase({ caseId: created.id, source: 'cockpit', model: 'gpt-6.1-sol', thinking: 'low' });
    await env.service.runCase({ caseId: created.id, source: 'omniroute', model: 'trial-model', thinking: 'high' });
    const prompts = calls.filter(call => call.url.endsWith('/responses') || call.url.endsWith('/chat/completions'))
      .map(call => call.url.endsWith('/responses') ? JSON.parse(call.options.body).input : JSON.parse(call.options.body).messages[1].content);
    assert.equal(prompts.length, 2);
    assert.equal(prompts[0], prompts[1]);
    assert.match(prompts[0], /Original context/);
    const report = JSON.stringify(await env.service.getCase(created.id));
    assert.equal(report.includes('secret-'), false);
    assert.equal(report.includes('Cockpit result'), true);
    assert.equal(JSON.stringify(calls.map(call => call.options.headers)).includes('secret-cockpit'), true);
  } finally { await env.close(); }
});

test('incomplete provider responses are saved as honest failed trials', async () => {
  const env = await setup(async url => String(url).endsWith('/models') ? response(models)
    : response({ choices: [{ finish_reason: 'length', message: { content: 'Partial text' } }] }));
  try {
    const item = await env.service.createCase({ title: 'Truncated', task: 'Do task', context: '', criteria: '' });
    const result = await env.service.runCase({ caseId: item.id, source: 'omniroute', model: 'trial-model', thinking: 'medium' });
    assert.equal(result.status, 'failed');
    assert.equal(result.text, '');
    assert.match(result.error, /complete/i);
    assert.equal((await env.service.getCase(item.id)).results.length, 1);
  } finally { await env.close(); }
});

test('provider errors are redacted, stale config revisions reject, and config excludes credentials', async () => {
  const env = await setup(async url => String(url).endsWith('/models')
    ? response(models) : response({ message: 'secret-cockpit upstream details' }, 503));
  try {
    const initial = await env.service.inspect();
    const saved = await env.service.saveConfig({ revision: initial.config.revision, source: 'cockpit', model: 'trial-model', thinking: 'high' });
    await assert.rejects(env.service.saveConfig({ revision: initial.config.revision, source: 'cockpit', model: 'gpt-6.1-sol', thinking: 'low' }), /revision/i);
    const item = await env.service.createCase({ title: 'Error', task: 'Try', context: '', criteria: '' });
    const result = await env.service.runCase({ caseId: item.id, source: 'cockpit', model: 'trial-model', thinking: 'high' });
    assert.equal(result.status, 'failed');
    assert.equal(result.error, 'Provider returned HTTP 503.');
    assert.equal(JSON.stringify({ saved, cases: await env.service.listCases() }).includes('secret-'), false);
    assert.equal(JSON.stringify(await env.service.inspect()).includes('secret-'), false);
  } finally { await env.close(); }
});

test('shared app AI persists defaults without any Pi configuration and rejects unknown config fields', async () => {
  const env = await setup(async url => String(url).endsWith('/models') ? response(models)
    : response({ status: 'completed', output: [{ type: 'reasoning' }, { content: [{ type: 'output_text', text: 'Shared capability' }] }] }));
  try {
    await assert.rejects(env.service.saveConfig({ revision: 0, source: 'cockpit', model: 'gpt-6.1-sol', thinking: 'low', apiKey: 'untrusted' }));
    const saved = await env.service.saveConfig({ revision: 0, source: 'cockpit', model: 'trial-model', thinking: 'low' });
    const reloaded = createAncaAiService({ root: env.root });
    assert.deepEqual(await reloaded.getConfig(), saved);
    const result = await env.service.complete('Any Anca feature can use this prompt.');
    assert.equal(result.status, 'completed');
    assert.equal(result.model, 'trial-model');
    assert.equal(result.text, 'Shared capability');
    assert.equal(result.tokens, null, 'missing usage is unknown');
    assert.deepEqual((await fs.readdir(env.root)).sort(), ['config.json']);
  } finally { await env.close(); }
});

test('evaluation uses the app default, hides candidate model identities and stores evaluator failure honestly', async () => {
  const prompts = [];
  const env = await setup(async (url, options) => {
    if (String(url).endsWith('/models')) return response(models);
    const body = JSON.parse(options.body);
    if (String(url).endsWith('/responses')) { prompts.push(body); return response({ message: 'private upstream details' }, 429); }
    return response({ choices: [{ finish_reason: 'stop', message: { content: 'Candidate evidence' } }] });
  });
  try {
    const item = await env.service.createCase({ title: 'Compare', task: 'Solve', context: 'Fixed', criteria: 'Correct' });
    await env.service.runCase({ caseId: item.id, source: 'omniroute', model: 'trial-model', thinking: 'low' });
    await env.service.runCase({ caseId: item.id, source: 'omniroute', model: 'gpt-6.1-sol', thinking: 'high' });
    const result = await env.service.compareCase(item.id);
    assert.equal(prompts[0].model, 'gpt-6.1-sol');
    assert.equal(prompts[0].input.includes('trial-model'), false);
    assert.equal(prompts[0].input.includes('gpt-6.1-sol'), false);
    assert.equal(result.source, 'cockpit');
    assert.equal(result.status, 'failed');
    assert.equal(result.error, 'Provider returned HTTP 429.');
    const saved = await env.service.getCase(item.id);
    assert.deepEqual(result.resultIds, saved.results.map(candidate => candidate.id));
    assert.deepEqual(saved.comparison, result);
    assert.equal(saved.context, 'Fixed');
  } finally { await env.close(); }
});

test('Anca never persists a provider credential reflected in a successful answer', async () => {
  const env = await setup(async url => String(url).endsWith('/models') ? response(models)
    : response({ status: 'completed', output: [{ content: [{ type: 'output_text', text: 'Echo secret-cockpit' }] }] }));
  try {
    const result = await env.service.complete('Probe');
    assert.equal(result.status, 'completed');
    assert.equal(result.text.includes('secret-cockpit'), false);
  } finally { await env.close(); }
});

test('automatic model discovery accepts standard data even when provider includes a separate enriched models list', async () => {
  const env = await setup(async () => response({ data: models.data, models: [{ model: 'vendor-specific', display_name: 'Enriched metadata' }] }));
  try {
    const info = await env.service.inspect('cockpit');
    assert.deepEqual(info.models.map(model => model.id), ['gpt-6.1-sol', 'trial-model']);
    assert.equal(info.warning, null);
  } finally { await env.close(); }
});

test('probe uses an unsaved selection, verifies the answer and leaves defaults unchanged', async () => {
  const calls = [];
  const env = await setup(async (url, options) => {
    if (String(url).endsWith('/models')) return response(models);
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    return response({ choices: [{ finish_reason: 'stop', message: { content: calls.length === 1 ? 'ANCA_AI_OK' : 'Unexpected output' } }] });
  });
  try {
    const initial = await env.service.getConfig();
    const selection = { source: 'omniroute', model: 'trial-model', thinking: 'medium' };
    const result = await env.service.probe(selection);
    assert.equal(result.ok, true);
    assert.equal(result.model, 'trial-model');
    assert.match(calls[0].url, /chat\/completions$/);
    assert.equal(calls[0].body.reasoning_effort, 'medium');
    assert.equal((await env.service.probe(selection)).ok, false, 'HTTP 200 with an unexpected answer is not a passed check');
    assert.deepEqual(await env.service.getConfig(), initial);
    await assert.rejects(env.service.probe({ ...selection, apiKey: 'unexpected' }));
  } finally { await env.close(); }
});
