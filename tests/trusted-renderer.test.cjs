const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('trusted renderer policy allows only the app file or configured dev origin', () => {
  const { isTrustedRendererUrl } = require('../.test-build/main/trusted-renderer.js');
  const previousDevUrl = process.env.VITE_DEV_SERVER_URL;
  try {
    delete process.env.VITE_DEV_SERVER_URL;
    const appFile = pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href;
    const otherFile = pathToFileURL(path.resolve(__dirname, '../private.html')).href;
    assert.equal(isTrustedRendererUrl(appFile), true);
    assert.equal(isTrustedRendererUrl(otherFile), false);
    assert.equal(isTrustedRendererUrl('data:text/html,untrusted'), false);

    process.env.VITE_DEV_SERVER_URL = 'http://localhost:51888';
    assert.equal(isTrustedRendererUrl('http://localhost:51888/'), true);
    assert.equal(isTrustedRendererUrl('http://localhost:51889/'), false);
    assert.equal(isTrustedRendererUrl('https://localhost:51888/'), false);
  } finally {
    if (previousDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL;
    else process.env.VITE_DEV_SERVER_URL = previousDevUrl;
  }
});
