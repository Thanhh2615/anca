const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { z } = require('zod');
const {
  loadServiceRegistration,
  parseServiceRegistration,
  requestOpenCode,
  toBasicAuth,
} = require('../.test-build/main/opencode-client.js');
const {
  getOmoHybridReadOnlySnapshot,
  readSavedRoleRoutes,
} = require('../.test-build/main/omo-hybrid-service.js');

const registration = {
  url: 'http://127.0.0.1:45278',
  password: 'local-secret-value',
  version: '2.0.32',
  pid: 6784,
};
const ok = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sampleSchema = z.object({ ok: z.boolean() });

const tempDirectory = () => fs.mkdtempSync(path.join(os.tmpdir(), 'omo-hybrid-test-'));

test('service registration accepts only a local credential-free endpoint and never echoes the password', () => {
  const parsed = parseServiceRegistration({ id: 'svc', ...registration });
  assert.deepEqual(parsed, registration);
  for (const value of [
    { id: 'svc', ...registration, url: 'http://example.com:45278' },
    { id: 'svc', ...registration, url: 'http://user:pass@127.0.0.1:45278' },
    { id: 'svc', ...registration, url: 'file:///tmp/service.json' },
    { id: 'svc', ...registration, password: undefined },
  ]) {
    assert.throws(() => parseServiceRegistration(value), (error) => !String(error.message).includes('local-secret-value'));
  }
  assert.equal(toBasicAuth('local-secret-value'), `Basic ${Buffer.from('opencode:local-secret-value').toString('base64')}`);
});

test('missing registration is unavailable while malformed registration is incompatible', async () => {
  const directory = tempDirectory();
  try {
    const missing = await loadServiceRegistration(path.join(directory, 'missing.json'));
    assert.equal(missing.ok, false);
    assert.equal(missing.state, 'unavailable');

    const malformed = path.join(directory, 'service.json');
    fs.writeFileSync(malformed, '{not-json');
    const invalid = await loadServiceRegistration(malformed);
    assert.equal(invalid.ok, false);
    assert.equal(invalid.state, 'incompatible');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('OpenCode requests map auth, transport, JSON and schema failures to distinct states', async () => {
  const unauthorized = await requestOpenCode(registration, '/api/info', sampleSchema, {
    fetchImpl: async () => ok({ error: 'unauthorized' }, 401),
  });
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.state, 'unauthorized');

  const badJson = await requestOpenCode(registration, '/api/info', sampleSchema, {
    fetchImpl: async () => new Response('not-json', { status: 200 }),
  });
  assert.equal(badJson.ok, false);
  assert.equal(badJson.state, 'incompatible');

  const badSchema = await requestOpenCode(registration, '/api/info', sampleSchema, {
    fetchImpl: async () => ok({ ok: 'yes' }),
  });
  assert.equal(badSchema.ok, false);
  assert.equal(badSchema.state, 'incompatible');

  const offline = await requestOpenCode(registration, '/api/info', sampleSchema, {
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.state, 'unavailable');
});

test('OpenCode requests send Basic auth without leaking the password into the URL', async () => {
  const calls = [];
  const result = await requestOpenCode(registration, '/api/info', sampleSchema, {
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return ok({ ok: true });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:45278/api/info');
  assert.equal(calls[0].options.headers.authorization, toBasicAuth(registration.password));
  assert.equal(calls[0].options.redirect, 'error');
  assert.ok(!calls[0].url.includes(registration.password));
});

test('OpenCode RPC inspect uses POST JSON while keeping credentials out of the body', async () => {
  const calls = [];
  const result = await requestOpenCode(
    registration,
    '/api/rpc/omo-hybrid/inspect',
    z.object({ output: z.object({ ok: z.boolean() }) }),
    {
      method: 'POST',
      body: { input: { sessionID: 'ses_010' } },
      fetchImpl: async (url, options) => {
        calls.push({ url: String(url), options });
        return ok({ output: { ok: true } });
      },
    },
  );
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].options.body), { input: { sessionID: 'ses_010' } });
  assert.equal(calls[0].options.headers.authorization, toBasicAuth(registration.password));
  assert.ok(!calls[0].options.body.includes(registration.password));
});

test('saved role settings are read as saved-not-effective and invalid files are ignored', async () => {
  const directory = tempDirectory();
  try {
    const missing = await readSavedRoleRoutes(path.join(directory, 'missing.json'));
    assert.deepEqual(missing.routes, []);
    assert.match(missing.observation, /Chưa có role-settings/);

    const invalidPath = path.join(directory, 'invalid.json');
    fs.writeFileSync(invalidPath, JSON.stringify({ version: 2, roles: {} }));
    const invalid = await readSavedRoleRoutes(invalidPath);
    assert.deepEqual(invalid.routes, []);
    assert.match(invalid.observation, /không tương thích/);

    const validPath = path.join(directory, 'valid.json');
    fs.writeFileSync(validPath, JSON.stringify({
      version: 1,
      roles: {
        coder: { backend: 'native', model: 'omniroute/coder' },
        orchestrator: { model: '9router/orchestrator', effort: 'medium' },
      },
    }));
    const saved = await readSavedRoleRoutes(validPath);
    assert.deepEqual(saved.routes.map((route) => route.role), ['orchestrator', 'coder']);
    assert.equal(saved.routes[0].provenance, 'saved-not-effective');
    assert.equal(saved.routes[1].model, 'omniroute/coder');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('read-only snapshot binds to the selected project, filters agents, bounds sessions and never exposes secrets', async () => {
  const directory = tempDirectory();
  try {
    const roleSettingsPath = path.join(directory, 'role-settings.json');
    fs.writeFileSync(roleSettingsPath, JSON.stringify({ version: 1, roles: { reviewer: { model: '9router/reviewer' } } }));
    const registrationPath = path.join(directory, 'service.json');
    fs.writeFileSync(registrationPath, JSON.stringify({ id: 'svc', ...registration }));
    const sessions = Array.from({ length: 25 }, (_, index) => ({
      id: `ses_${String(index).padStart(3, '0')}`,
      title: `Session ${index}`,
      agent: 'hybrid',
      model: { providerID: '9router', id: 'orchestrator', variant: 'default' },
      time: { updated: 1000 + index },
      location: { directory: 'D:\\work\\alpha' },
    }));
    const calls = [];
    const fetchImpl = async (url, options) => {
      const parsed = new URL(String(url));
      calls.push({
        path: parsed.pathname,
        directory: parsed.searchParams.get('directory'),
        authorization: options.headers.authorization,
        method: options.method,
        body: options.body,
      });
      if (parsed.pathname === '/api/info') return ok({ version: '2.0.32', pid: 999 });
      if (parsed.pathname === '/api/project') return ok([
        { id: 'project-b', canonical: 'D:\\work\\beta', time: { active: 10 } },
        { id: 'project-a', canonical: 'D:\\work\\alpha', time: { active: 20 } },
      ]);
      if (parsed.pathname === '/api/plugin') return ok({ data: [{ id: 'omo-hybrid', features: { server: true }, state: { status: 'active' } }] });
      if (parsed.pathname === '/api/agent') return ok({ data: [
        { id: 'explore', mode: 'subagent', model: { providerID: '9router', id: 'utility' }, steps: 12, hidden: false, permissions: [{ action: 'read', resource: '*' }] },
        { id: 'hybrid', mode: 'primary', model: { providerID: '9router', id: 'orchestrator' }, hidden: false, headers: { secret: 'x' } },
        { id: 'unrelated', mode: 'all', model: { providerID: 'x', id: 'y' } },
      ] });
      if (parsed.pathname === '/api/session') return ok({ data: sessions });
      if (parsed.pathname === '/api/rpc/omo-hybrid/inspect') {
        const body = JSON.parse(String(options.body));
        const globalRoutes = [
          { role: 'coder', backend: 'native', model: 'omniroute/coder:medium', effort: 'medium', source: 'global-saved' },
          { role: 'reviewer', backend: 'opencode', model: '9router/reviewer', effort: 'xhigh', source: 'default' },
        ];
        const session = body.input.sessionID
          ? {
            id: body.input.sessionID,
            phaseRole: 'coder',
            overrides: [{ role: 'coder', backend: 'native', model: 'openai/alternate-coder:high', effort: 'high', source: 'session-override' }],
            routes: [
              { role: 'coder', backend: 'native', model: 'openai/alternate-coder:high', effort: 'high', source: 'session-override' },
              { role: 'reviewer', backend: 'opencode', model: '9router/reviewer', effort: 'xhigh', source: 'default' },
            ],
          }
          : undefined;
        return ok({ output: { protocolVersion: 1, globalRoutes, ...(session ? { session } : {}) } });
      }
      throw new Error(`Unexpected path ${parsed.pathname}`);
    };
    const snapshot = await getOmoHybridReadOnlySnapshot({
      projectId: 'project-a',
      sessionId: 'ses_010',
      registrationPath,
      roleSettingsPath,
      fetchImpl,
      now: () => 12345,
    });
    assert.equal(snapshot.opencode.state, 'connected');
    assert.equal(snapshot.opencode.version, '2.0.32');
    assert.equal(snapshot.selectedProjectId, 'project-a');
    assert.equal(snapshot.opencode.defaultDirectory, 'D:\\work\\alpha');
    assert.equal(snapshot.projects.length, 2);
    assert.equal(snapshot.sessions.length, 20);
    assert.equal(snapshot.sessions[0].id, 'ses_024');
    assert.equal(snapshot.selectedSessionId, 'ses_010');
    assert.deepEqual(snapshot.agents.map((agent) => agent.id), ['hybrid', 'explore']);
    assert.equal(snapshot.hybridPlugin.present, true);
    assert.equal(snapshot.hybridPlugin.rpc, 'registered');
    assert.deepEqual(snapshot.effectiveRoutes.map((route) => route.role), ['coder', 'reviewer']);
    assert.equal(snapshot.sessionInspection.id, 'ses_010');
    assert.equal(snapshot.sessionInspection.phaseRole, 'coder');
    assert.equal(snapshot.sessionInspection.overrides.length, 1);
    assert.equal(snapshot.sessionInspection.overrides[0].source, 'session-override');
    assert.equal(snapshot.savedRoutes.length, 1);
    assert.equal(snapshot.fetchedAt, 12345);
    assert.ok(calls.every((call) => call.authorization === toBasicAuth(registration.password)));
    assert.ok(calls.some((call) => call.path === '/api/agent' && call.directory === 'D:\\work\\alpha'));
    const rpcCall = calls.find((call) => call.path === '/api/rpc/omo-hybrid/inspect');
    assert.equal(rpcCall.method, 'POST');
    assert.deepEqual(JSON.parse(rpcCall.body), { input: { sessionID: 'ses_010' } });
    const serialized = JSON.stringify(snapshot);
    assert.ok(!serialized.includes(registration.password));
    assert.ok(!serialized.includes('permissions'));
    assert.ok(!serialized.includes('headers'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('snapshot reports RPC inspect failure without presenting saved routes as effective', async () => {
  const directory = tempDirectory();
  try {
    const roleSettingsPath = path.join(directory, 'role-settings.json');
    fs.writeFileSync(roleSettingsPath, JSON.stringify({ version: 1, roles: { reviewer: { model: '9router/reviewer' } } }));
    const registrationPath = path.join(directory, 'service.json');
    fs.writeFileSync(registrationPath, JSON.stringify({ id: 'svc', ...registration }));
    const fetchImpl = async (url, options) => {
      const pathname = new URL(String(url)).pathname;
      if (pathname === '/api/info') return ok({ version: '2.0.32', pid: 999 });
      if (pathname === '/api/project') return ok([{ id: 'project-a', canonical: 'D:\\work\\alpha', time: { active: 1 } }]);
      if (pathname === '/api/plugin') return ok({ data: [{ id: 'omo-hybrid', features: { server: true }, state: { status: 'active' } }] });
      if (pathname === '/api/agent') return ok({ data: [] });
      if (pathname === '/api/session') return ok({ data: [{
        id: 'ses_001',
        title: 'Session',
        agent: 'hybrid',
        model: { providerID: '9router', id: 'orchestrator' },
        time: { updated: 1 },
      }] });
      if (pathname === '/api/rpc/omo-hybrid/inspect') {
        assert.deepEqual(JSON.parse(String(options.body)), { input: { sessionID: 'ses_001' } });
        return ok({ error: { type: 'rpc.unavailable', message: 'RPC is not mounted' } }, 400);
      }
      throw new Error(`Unexpected path ${pathname}`);
    };
    const snapshot = await getOmoHybridReadOnlySnapshot({ registrationPath, roleSettingsPath, fetchImpl });
    assert.equal(snapshot.hybridPlugin.rpc, 'error');
    assert.match(snapshot.hybridPlugin.rpcReason, /HTTP 400/);
    assert.deepEqual(snapshot.effectiveRoutes, []);
    assert.equal(snapshot.sessionInspection, undefined);
    assert.equal(snapshot.savedRoutes.length, 1);
    assert.equal(snapshot.savedRoutes[0].provenance, 'saved-not-effective');
    assert.ok(snapshot.observations.some((item) => item.includes('Chưa thể xác nhận route hiệu lực')));
    assert.ok(!JSON.stringify(snapshot).includes(registration.password));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('RPC inspect is attempted even when the plugin listing endpoint fails', async () => {
  const directory = tempDirectory();
  try {
    const registrationPath = path.join(directory, 'service.json');
    fs.writeFileSync(registrationPath, JSON.stringify({ id: 'svc', ...registration }));
    let rpcCalled = false;
    const fetchImpl = async (url, options) => {
      const pathname = new URL(String(url)).pathname;
      if (pathname === '/api/info') return ok({ version: '2.0.32', pid: 999 });
      if (pathname === '/api/project') return ok([{ id: 'project-a', canonical: 'D:\\work\\alpha', time: { active: 1 } }]);
      if (pathname === '/api/plugin') return ok({ error: true }, 503);
      if (pathname === '/api/agent') return ok({ data: [] });
      if (pathname === '/api/session') return ok({ data: [] });
      if (pathname === '/api/rpc/omo-hybrid/inspect') {
        rpcCalled = true;
        assert.deepEqual(JSON.parse(String(options.body)), { input: {} });
        return ok({ output: { protocolVersion: 1, globalRoutes: [
          { role: 'coder', backend: 'native', model: 'omniroute/coder:medium', effort: 'medium', source: 'default' },
        ] } });
      }
      throw new Error(`Unexpected path ${pathname}`);
    };
    const snapshot = await getOmoHybridReadOnlySnapshot({ registrationPath, roleSettingsPath: path.join(directory, 'role-settings.json'), fetchImpl });
    assert.equal(rpcCalled, true);
    assert.equal(snapshot.hybridPlugin.rpc, 'registered');
    assert.equal(snapshot.hybridPlugin.present, true);
    assert.equal(snapshot.effectiveRoutes.length, 1);
    assert.ok(snapshot.observations.some((item) => item.includes('Không đọc được danh sách plugin')));
    assert.ok(!snapshot.observations.some((item) => item.includes('Không thấy plugin')));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('snapshot reports unknown project without guessing and unavailable when registration is missing', async () => {
  const directory = tempDirectory();
  try {
    const registrationPath = path.join(directory, 'service.json');
    fs.writeFileSync(registrationPath, JSON.stringify({ id: 'svc', ...registration }));
    const fetchImpl = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/api/info') return ok({ version: '2.0.32', pid: 999 });
      if (parsed.pathname === '/api/project') return ok([{ id: 'project-a', canonical: 'D:\\work\\alpha', time: { active: 1 } }]);
      if (parsed.pathname === '/api/plugin') return ok({ data: [] });
      if (parsed.pathname === '/api/rpc/omo-hybrid/inspect') return ok({ error: { type: 'rpc.unavailable' } }, 400);
      throw new Error('No selected project should not request agents or sessions');
    };
    const snapshot = await getOmoHybridReadOnlySnapshot({
      projectId: 'missing-project',
      registrationPath,
      roleSettingsPath: path.join(directory, 'role-settings.json'),
      fetchImpl,
    });
    assert.equal(snapshot.selectedProjectId, undefined);
    assert.ok(snapshot.observations.some((item) => item.includes('Project đã chọn không còn')));
    assert.equal(snapshot.sessions.length, 0);
    assert.equal(snapshot.hybridPlugin.rpc, 'error');
    assert.equal(snapshot.hybridPlugin.present, false);

    const offline = await getOmoHybridReadOnlySnapshot({
      registrationPath: path.join(directory, 'missing-service.json'),
      roleSettingsPath: path.join(directory, 'role-settings.json'),
    });
    assert.equal(offline.opencode.state, 'unavailable');
    assert.deepEqual(offline.projects, []);
    assert.ok(!JSON.stringify(offline).includes('local-secret-value'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
