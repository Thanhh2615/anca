const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolvePhoneNetwork } = require('../.test-build/main/card-vault-phone-network.js');
const { normalizePhoneOrigin } = require('../.test-build/shared/card-vault-phone.js');

const hostname = 'anca.example-tailnet.ts.net';
const status = { BackendState: 'Running', Self: { DNSName: `${hostname}.`, Online: true } };
const serve = {
  TCP: { 443: { HTTPS: true } },
  Web: { [`${hostname}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:51890' } } } },
};
const readConfig = (deviceStatus = status, serveStatus = serve) => async args => args[0] === 'status' ? deviceStatus : serveStatus;

test('startup discovers the actual Tailscale HTTPS domain serving the phone bridge', async () => {
  const network = await resolvePhoneNetwork({ readTailscaleJson: readConfig() });
  assert.deepEqual(network, { state: 'READY', origin: `https://${hostname}` });
});

test('explicit remote HTTPS configuration is normalized without depending on the Tailscale CLI', async () => {
  const network = await resolvePhoneNetwork({ configuredOrigin: ' https://phone.example.com/ ', readTailscaleJson: async () => { throw Error('Must not run'); } });
  assert.deepEqual(network, { state: 'READY', origin: 'https://phone.example.com' });
});

test('startup never falls back to localhost or an invented domain when discovery fails', async () => {
  for (const configuredOrigin of [undefined, 'http://localhost:51888', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://localhost.', 'https://phone.localhost', 'https://phone.example.com/path', 'https://user:secret@phone.example.com', 'https://phone.example.com/#pair=secret', 'https://phone.example.com/?token=secret']) {
    const network = await resolvePhoneNetwork({ configuredOrigin, readTailscaleJson: async () => { throw Error('Access is denied'); } });
    assert.deepEqual(network, { state: 'NETWORK_SETUP_REQUIRED', origin: null }, configuredOrigin);
  }
  assert.equal(normalizePhoneOrigin('https://2130706433'), null);
});

test('a DNS name alone does not advertise an unreachable or unrelated Tailscale service', async () => {
  for (const serveStatus of [
    {},
    { ...serve, TCP: { 443: { HTTPS: false } } },
    { ...serve, Web: { [`${hostname}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:51888' } } } } },
    { ...serve, Web: { [`${hostname}:443`]: { Handlers: { '/phone': { Proxy: 'http://127.0.0.1:51890' } } } } },
    { ...serve, AllowFunnel: { [`${hostname}:443`]: true } },
    { ...serve, Web: { [`${hostname}:443`]: { Handlers: { '/': { Proxy: 'http://other-machine:51890' } } } } },
  ]) {
    assert.deepEqual(await resolvePhoneNetwork({ readTailscaleJson: readConfig(status, serveStatus) }), { state: 'HTTPS_NOT_READY', origin: null });
  }
});

test('offline Tailscale and malformed daemon output produce an explicit unavailable state', async () => {
  assert.deepEqual(await resolvePhoneNetwork({ readTailscaleJson: readConfig({ ...status, BackendState: 'Stopped' }) }), { state: 'TAILSCALE_OFFLINE', origin: null });
  assert.deepEqual(await resolvePhoneNetwork({ readTailscaleJson: readConfig({ ...status, Self: { ...status.Self, Online: false } }) }), { state: 'TAILSCALE_OFFLINE', origin: null });
  for (const invalidStatus of [null, 'not-json', {}, { BackendState: 'Running', Self: { DNSName: 'localhost' } }]) {
    const network = await resolvePhoneNetwork({ readTailscaleJson: readConfig(invalidStatus) });
    assert.equal(network.origin, null);
    assert.notEqual(network.state, 'READY');
  }
});

test('phone startup refuses missing HTML or missing JS/CSS entries instead of serving an empty bridge shell', (context) => {
  const { loadDistPhoneAssets } = require('../.test-build/main/card-vault-phone-http.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-assets-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  assert.throws(() => loadDistPhoneAssets(path.join(directory, 'missing')), /HTTPS_NOT_READY/);
  assert.throws(() => loadDistPhoneAssets(directory), /HTTPS_NOT_READY/);
  fs.writeFileSync(path.join(directory, 'index.html'), '<script type="module" src="./assets/main.js"></script><link rel="stylesheet" href="./assets/main.css">');
  assert.throws(() => loadDistPhoneAssets(directory), /HTTPS_NOT_READY/);
  fs.mkdirSync(path.join(directory, 'assets'));
  fs.writeFileSync(path.join(directory, 'assets/main.js'), 'console.log("phone");');
  assert.throws(() => loadDistPhoneAssets(directory), /HTTPS_NOT_READY/);
  fs.writeFileSync(path.join(directory, 'assets/main.css'), 'body{}');
  assert.ok(loadDistPhoneAssets(directory)['/index.html']);
});
