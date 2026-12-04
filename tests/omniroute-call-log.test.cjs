const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCallLogFile } = require('../.test-build/main/omniroute-monitor.js');

test('recent call logs project only summary fields and skip oversized payloads', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-call-log-'));
  const filename = path.join(root, 'call.json');
  try {
    fs.writeFileSync(filename, JSON.stringify({ summary: { id: 'call', model: 'fixture/model', tokens: { in: 10, out: 5 } }, request: { messages: ['x'.repeat(100_000)] } }));
    const result = parseCallLogFile(filename);
    assert.equal(result.model, 'fixture/model');
    assert.equal(result.tokens, 15);
    assert.equal(result.raw, undefined, 'The 50-entry cache and IPC must not retain full request/response bodies');
    fs.writeFileSync(filename, JSON.stringify({ model: 'fixture/model', text: 'x'.repeat(2_100_000) }));
    assert.equal(parseCallLogFile(filename), null, 'A malformed or runaway log cannot stall the main thread');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
