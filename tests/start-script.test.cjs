const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const childProcess = require('node:child_process');
const electronPath = require.resolve('electron');
let spawnedChild;
const spawnOriginal = childProcess.spawn;
const electronOriginal = require.cache[electronPath];
const originalSigintListeners = process.listeners('SIGINT');
const originalSigtermListeners = process.listeners('SIGTERM');
childProcess.spawn = () => {
  spawnedChild = new EventEmitter();
  spawnedChild.exitCode = null;
  spawnedChild.killed = false;
  spawnedChild.kill = (signal) => { spawnedChild.lastSignal = signal; return true; };
  return spawnedChild;
};
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: 'electron.exe' };
require('../scripts/start.cjs');

test('Ctrl+C is forwarded to the Electron child started by the wrapper', (context) => {
  context.after(() => {
    childProcess.spawn = spawnOriginal;
    process.removeAllListeners('SIGINT');
    process.removeAllListeners('SIGTERM');
    for (const listener of originalSigintListeners) process.on('SIGINT', listener);
    for (const listener of originalSigtermListeners) process.on('SIGTERM', listener);
    if (electronOriginal) require.cache[electronPath] = electronOriginal;
    else delete require.cache[electronPath];
  });
  process.listeners('SIGINT').at(-1)?.();
  assert.equal(spawnedChild.lastSignal, 'SIGINT');
});
