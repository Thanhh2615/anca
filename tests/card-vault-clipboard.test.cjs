const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { Win32ProtectedClipboardAdapter } = require('../.test-build/main/card-vault-clipboard.js');

test('native Windows protected copy is readable by another application', { skip: process.platform !== 'win32' }, context => {
  const adapter = new Win32ProtectedClipboardAdapter();
  context.after(() => adapter.dispose());
  const receipt = adapter.writeProtectedPan('4111111111111111');
  assert.equal(receipt.ttlSeconds, 60);
  const pasted = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw'], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  assert.ok(pasted.trimEnd() === '4111111111111111', 'A separate Windows process must read the copied test card');
});

function createSimulatedWin32Bindings() {
  let isOpen = false;
  let seqNumber = 500;
  let nextHandle = 1;
  const memoryMap = new Map();
  const clipboardFormats = new Map();

  return {
    state: {
      get isOpen() { return isOpen; },
      get seqNumber() { return seqNumber; },
      set seqNumber(val) { seqNumber = val; },
      clipboardFormats,
    },
    bindings: {
      OpenClipboard: () => {
        if (isOpen) return false;
        isOpen = true;
        return true;
      },
      CloseClipboard: () => {
        isOpen = false;
        return true;
      },
      EmptyClipboard: () => {
        if (!isOpen) return false;
        clipboardFormats.clear();
        seqNumber += 1;
        return true;
      },
      SetClipboardData: (format, hMem) => {
        if (!isOpen) return null;
        const buf = memoryMap.get(hMem);
        if (!buf) return null;
        clipboardFormats.set(format, Buffer.from(buf));
        return hMem;
      },
      RegisterClipboardFormatW: (name) => {
        if (name === 'ExcludeClipboardContentFromMonitorProcessing') return 0xC001;
        if (name === 'CanIncludeInClipboardHistory') return 0xC002;
        if (name === 'CanUploadToCloudClipboard') return 0xC003;
        if (name === 'AncaVaultClipboardOwnerMarkerV1') return 0xC004;
        return 0xC099;
      },
      GetClipboardSequenceNumber: () => seqNumber,
      GlobalAlloc: (_flags, byteLength) => {
        const handle = nextHandle++;
        memoryMap.set(handle, Buffer.alloc(byteLength));
        return handle;
      },
      GlobalFree: (handle) => {
        memoryMap.delete(handle);
        return null;
      },
      GlobalLock: (handle) => handle,
      GlobalUnlock: () => true,
      RtlMoveMemory: (destHandle, sourceBuf, length) => {
        const target = memoryMap.get(destHandle);
        if (target) {
          sourceBuf.copy(target, 0, 0, length);
        }
      },
      fmtExcludeMonitor: 0xC001,
      fmtCanIncludeHistory: 0xC002,
      fmtCanUploadCloud: 0xC003,
      fmtAncaOwnerMarker: 0xC004,
    },
  };
}

test('Phase 2.4 Win32ProtectedClipboardAdapter: atomically writes CF_UNICODETEXT + 3 exclusion formats and clears only if sequence number matches', async () => {
  const sim = createSimulatedWin32Bindings();
  const adapter = new Win32ProtectedClipboardAdapter(sim.bindings);

  const testSecret = '4222222222222';
  const res = adapter.writeProtectedPan(testSecret, 20);
  assert.equal(res.ttlSeconds, 20);
  assert.ok(typeof res.requestId === 'string' && res.requestId.length > 0);
  assert.equal(sim.state.isOpen, false);

  // Verify all 5 formats were written atomically in the single session:
  // 0xC001 (ExcludeMonitor=0), 0xC002 (History=0), 0xC003 (Cloud=0), 0xC004 (OwnerMarker), 13 (CF_UNICODETEXT)
  assert.equal(sim.state.clipboardFormats.size, 5);
  assert.deepEqual(sim.state.clipboardFormats.get(0xC001), Buffer.alloc(4, 0));
  assert.deepEqual(sim.state.clipboardFormats.get(0xC002), Buffer.alloc(4, 0));
  assert.deepEqual(sim.state.clipboardFormats.get(0xC003), Buffer.alloc(4, 0));
  assert.equal(
    sim.state.clipboardFormats.get(13).toString('utf16le'),
    `${testSecret}\0`
  );

  // 1. If sequence number matches, clearOwnedContent() empties the clipboard
  adapter.clearOwnedContent();
  assert.equal(sim.state.clipboardFormats.size, 0);

  // 2. Write again, then simulate external user copy advancing sequence number
  adapter.writeProtectedPan(testSecret, 20);
  assert.equal(sim.state.clipboardFormats.size, 5);
  sim.state.seqNumber += 10; // User copied something else!
  sim.state.clipboardFormats.set(13, Buffer.from('UserOtherText\0', 'utf16le'));

  // clearOwnedContent() must NOT wipe the user's new clipboard content
  adapter.clearOwnedContent();
  assert.equal(
    sim.state.clipboardFormats.get(13).toString('utf16le'),
    'UserOtherText\0'
  );

  adapter.dispose();
});

test('protected clipboard remains available for one minute and expires without clearing a later user copy', context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_765_000_000_000 });
  const sim = createSimulatedWin32Bindings();
  const adapter = new Win32ProtectedClipboardAdapter(sim.bindings);
  context.after(() => adapter.dispose());
  const receipt = adapter.writeProtectedPan('4111111111111111');
  assert.equal(receipt.ttlSeconds, 60);
  assert.equal(Date.parse(receipt.clearsAt) - Date.now(), 60_000);
  context.mock.timers.tick(59_999);
  assert.ok(sim.state.clipboardFormats.has(13));
  context.mock.timers.tick(1);
  assert.equal(sim.state.clipboardFormats.size, 0);
  adapter.writeProtectedPan('4111111111111111');
  context.mock.timers.tick(30_000);
  sim.state.seqNumber += 1;
  sim.state.clipboardFormats.set(13, Buffer.from('New user copy\0', 'utf16le'));
  context.mock.timers.tick(30_000);
  assert.equal(sim.state.clipboardFormats.get(13).toString('utf16le'), 'New user copy\0');
});
