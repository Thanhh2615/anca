const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseOmniRouteServerLog } = require('../.test-build/main/omniroute-server-logs.js');

test('a log burst keeps IPC notifications and retained history bounded', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-log-burst-'));
  const originalHome = os.homedir;
  const originalWatch = fs.watch;
  const filename = path.join(root, '.omniroute', 'logs', 'application', 'app.log');
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, JSON.stringify({ message: 'Initial line' }) + '\n');
  const received = [];
  const callbacks = [];
  os.homedir = () => root;
  fs.watch = (_directory, callback) => { callbacks.push(callback); return { close() {} }; };
  const modulePath = require.resolve('../.test-build/main/omniroute-server-logs.js');
  delete require.cache[modulePath];
  const monitor = require(modulePath);
  try {
    monitor.startOmniRouteServerLogMonitor(entry => received.push(entry));
    fs.appendFileSync(filename, Array.from({ length: 2000 }, (_, index) => JSON.stringify({ message: `Burst line ${index}` }) + '\n').join(''));
    callbacks[0]('change', 'app.log');
    assert.ok(received.length <= 200, `A single burst emitted ${received.length} IPC events`);
    assert.equal(monitor.getRecentOmniRouteServerLogs().at(-1).message, 'Burst line 1999');
  } finally {
    monitor.stopOmniRouteServerLogMonitor();
    os.homedir = originalHome;
    fs.watch = originalWatch;
    delete require.cache[modulePath];
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parses OmniRoute server logs and redacts credentials before display', () => {
  const log = parseOmniRouteServerLog(JSON.stringify({
    timestamp: '2026-10-17T04:00:00.000Z',
    level: 'error',
    component: 'auth',
    message: 'Authorization: Bearer private-token cookie=__Host-session=private-cookie',
  }));

  assert.equal(log.level, 'error');
  assert.equal(log.component, 'auth');
  assert.doesNotMatch(log.message, /private-token|private-cookie/);
  assert.match(log.message, /\[REDACTED\]/);
});
