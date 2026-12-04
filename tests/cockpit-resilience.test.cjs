const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const buildDir = path.resolve(__dirname, process.env.ANCA_TEST_BUILD_DIR ?? '../.test-build');
const { createAncaAiService } = require(path.join(buildDir, 'main/anca-ai.js'));
const { createCockpitDisplaySnapshot, startCockpitDisplayPublisher } = require(path.join(buildDir, 'main/cockpit-display.js'));
const { readCockpitAccounts } = require(path.join(buildDir, 'main/cockpit-client.js'));
const { readCockpitControlSnapshot, requestCockpitRefresh } = require(path.join(buildDir, 'main/cockpit-control.js'));

function makeDisplaySnapshot(label = 'Account') {
  return {
    observedAt: 1_700_000_000_000,
    totalAccounts: 1,
    accounts: [{
      id: 1,
      provider: 'codex',
      name: label,
      status: 'OK',
      checkedAt: 1_700_000_000_000,
      limits: [],
    }],
    recentCalls: [],
    cockpit: { pool: { enabled: true, connection: 'ONLINE', quota: null } },
  };
}

async function waitFor(predicate, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

test('anca-ai normalizes localhost to 127.0.0.1 for local endpoints and requests while keeping remote URLs intact', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-ai-resilience-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const unconfigured = createAncaAiService({ root, resolveCredential: async () => null });
  const unconfiguredInspect = await unconfigured.inspect('omniroute');
  assert.equal(unconfiguredInspect.endpoint, 'http://127.0.0.1:20130/v1');

  const urls = [];
  const fetchMock = async (url, init) => {
    urls.push({ url: String(url), headers: init?.headers });
    if (String(url).endsWith('/models')) {
      return Response.json({ data: [{ id: 'gpt-6.1-sol', name: 'Sol' }] });
    }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'ANCA_AI_OK' } }] });
  };

  const localService = createAncaAiService({
    root,
    fetch: fetchMock,
    resolveCredential: async () => ({ baseUrl: 'http://localhost:20130/v1', credential: 'tok-local' }),
  });
  const localInspect = await localService.inspect('omniroute');
  assert.equal(localInspect.endpoint, 'http://127.0.0.1:20130/v1');
  const probe = await localService.probe({ source: 'omniroute', model: 'gpt-6.1-sol', thinking: 'low' });
  assert.equal(probe.ok, true);
  assert.equal(urls[0].url, 'http://127.0.0.1:20130/v1/models');
  assert.equal(urls[1].url, 'http://127.0.0.1:20130/v1/models');
  assert.equal(urls[2].url, 'http://127.0.0.1:20130/v1/chat/completions');

  const remoteService = createAncaAiService({
    root,
    fetch: fetchMock,
    resolveCredential: async () => ({ baseUrl: 'https://api.example.com/v1', credential: 'tok-remote' }),
  });
  const remoteInspect = await remoteService.inspect('omniroute');
  assert.equal(remoteInspect.endpoint, 'https://api.example.com/v1');
});

test('cockpit display suppresses unsupported mock panel TypeErrors, deduplicates repeated failures, and handles nullish snapshots', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-display-resilience-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // 1) Mocked panel missing readDisplaySnapshot()
  const missingPanel = {};
  const missingErrors = [];
  const missingPublisher = startCockpitDisplayPublisher({
    displayPath: path.join(dir, 'missing.json'),
    intervalMs: 20,
    readSnapshot: () => missingPanel.readDisplaySnapshot(),
    onError: (err) => missingErrors.push(err),
  });
  await new Promise((resolve) => setTimeout(resolve, 90));
  await missingPublisher.dispose();
  assert.equal(missingErrors.length, 0, 'missing readDisplaySnapshot method must not spam TypeError logs');

  // 2) Deduplicate identical errors across ticks and reset after recovery
  const transitionErrors = [];
  const state = { mode: 'fail-a' };
  const transitionPath = path.join(dir, 'transition.json');
  const transitionPublisher = startCockpitDisplayPublisher({
    displayPath: transitionPath,
    intervalMs: 20,
    now: () => 1_700_000_000_000,
    readSnapshot: () => {
      if (state.mode === 'fail-a') throw new Error('Transient disk failure');
      if (state.mode === 'null') return null;
      if (state.mode === 'fail-b') throw new Error('Second distinct failure');
      return makeDisplaySnapshot('Recovered');
    },
    onError: (err) => transitionErrors.push(err.message),
  });
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(transitionErrors.length, 1, 'repeated identical errors must be reported once');
  assert.match(transitionErrors[0], /Transient disk failure/);

  state.mode = 'null';
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(transitionErrors.length, 1, 'nullish snapshot skips publishing without error');
  assert.equal(fsSync.existsSync(transitionPath), false);

  state.mode = 'ok';
  await waitFor(() => fsSync.existsSync(transitionPath));
  assert.equal(JSON.parse(fsSync.readFileSync(transitionPath, 'utf8')).accounts[0].name, 'Recovered');

  state.mode = 'fail-b';
  await waitFor(() => transitionErrors.length >= 2);
  await transitionPublisher.dispose();
  assert.equal(transitionErrors.length, 2, 'recovery must reset error deduplication for later distinct faults');
  assert.match(transitionErrors[1], /Second distinct failure/);

  // 3) Partial snapshot normalization
  const normalized = createCockpitDisplaySnapshot({ totalAccounts: 2 }, 1_700_000_000_000);
  assert.deepEqual(normalized.accounts, []);
  assert.deepEqual(normalized.recentCalls, []);
  assert.equal(normalized.totalAccounts, 2);
});

test('cockpit client and control retry transient Windows file locks and close HTTP connections cleanly', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anca-cockpit-resilience-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'codex_accounts'));
  await fs.writeFile(path.join(root, 'accounts.json'), JSON.stringify({ accounts: [] }));
  await fs.writeFile(path.join(root, 'codex_accounts.json'), JSON.stringify({
    accounts: [{ id: 'acc-1', email: 'user@example.com', plan_type: 'plus' }],
  }));
  await fs.writeFile(path.join(root, 'codex_accounts', 'acc-1.json'), JSON.stringify({
    id: 'acc-1',
    email: 'user@example.com',
    plan_type: 'plus',
    usage_updated_at: Math.floor(Date.now() / 1000),
    quota: { hourly_percentage: 88, weekly_percentage: 75 },
  }));
  await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({
    report_enabled: true,
    report_port: 18081,
    report_token: 'secret-report-token',
  }));

  const originalOpen = fs.open;
  let codexOpenAttempts = 0;
  let detailOpenAttempts = 0;
  t.mock.method(fs, 'open', async (filePath, flags, ...rest) => {
    const normalized = String(filePath);
    if (normalized.endsWith('codex_accounts.json')) {
      codexOpenAttempts++;
      if (codexOpenAttempts === 1) {
        const busy = new Error('EBUSY: resource busy or locked');
        busy.code = 'EBUSY';
        throw busy;
      }
    }
    if (normalized.endsWith(path.join('codex_accounts', 'acc-1.json'))) {
      detailOpenAttempts++;
      if (detailOpenAttempts === 1) {
        const eperm = new Error('EPERM: operation not permitted');
        eperm.code = 'EPERM';
        throw eperm;
      }
    }
    return originalOpen(filePath, flags, ...rest);
  });

  const inventory = await readCockpitAccounts(root);
  assert.equal(inventory.codexReadable, true, 'transient EBUSY on codex_accounts.json must recover via retry');
  assert.equal(inventory.accounts.length, 1);
  assert.equal(inventory.accounts[0].email, 'user@example.com');

  codexOpenAttempts = 0;
  detailOpenAttempts = 0;
  const controlSnapshot = await readCockpitControlSnapshot({ offset: 0, limit: 20, search: '' }, root);
  assert.equal(controlSnapshot.accounts.length, 1, 'control snapshot must recover from transient EBUSY on index');
  assert.equal(controlSnapshot.accounts[0].detailAvailable, true, 'control snapshot detail must recover from transient EPERM');
  assert.equal(controlSnapshot.accounts[0].primary?.remainingPercent, 88);

  let cancelledBody = false;
  let capturedHeaders = null;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    capturedHeaders = options?.headers ?? null;
    return {
      ok: false,
      status: 503,
      body: {
        cancel: async () => { cancelledBody = true; },
        getReader: () => { throw new Error('Should not read failed response body'); },
      },
    };
  });
  const refreshResult = await requestCockpitRefresh(root);
  assert.equal(refreshResult.success, false);
  assert.equal(JSON.stringify(refreshResult).includes('secret-report-token'), false);
  assert.equal(cancelledBody, true, 'failed HTTP response body must be cancelled to prevent socket leak');
  assert.equal(capturedHeaders?.Connection ?? capturedHeaders?.connection, 'close');
});
