import * as crypto from 'node:crypto';
import koffi from 'koffi';
import { VaultCryptoDomainError, zeroizeBuffer } from './card-vault-crypto';
import { CARD_VAULT_CLIPBOARD_TTL_SECONDS } from '../shared/card-vault';

export interface ProtectedClipboardWriteResult {
  clearsAt: string;
  ttlSeconds: number;
  requestId: string;
}

export interface CardVaultClipboardAdapter {
  writeProtectedPan(pan: string, ttlSeconds?: number): ProtectedClipboardWriteResult;
  clearOwnedContent(): void;
  dispose(): void;
}

const CF_UNICODETEXT = 13;
const GMEM_MOVEABLE = 0x0002;
const GMEM_ZEROINIT = 0x0040;
const GHND = GMEM_MOVEABLE | GMEM_ZEROINIT;

interface Win32ClipboardBindings {
  OpenClipboard: (hWndNewOwner: unknown) => boolean;
  CloseClipboard: () => boolean;
  EmptyClipboard: () => boolean;
  SetClipboardData: (uFormat: number, hMem: unknown) => unknown;
  RegisterClipboardFormatW: (lpszFormat: string) => number;
  GetClipboardSequenceNumber: () => number;
  GlobalAlloc: (uFlags: number, dwBytes: number) => unknown;
  GlobalFree: (hMem: unknown) => unknown;
  GlobalLock: (hMem: unknown) => unknown;
  GlobalUnlock: (hMem: unknown) => boolean;
  RtlMoveMemory: (destination: unknown, source: Buffer, length: number) => void;
  fmtExcludeMonitor: number;
  fmtCanIncludeHistory: number;
  fmtCanUploadCloud: number;
  fmtAncaOwnerMarker: number;
}

export class Win32ProtectedClipboardAdapter implements CardVaultClipboardAdapter {
  private bindings: Win32ClipboardBindings | null = null;
  private activeTimer: NodeJS.Timeout | null = null;
  private ownedSequenceNumber: number | null = null;
  private ownedRequestId: string | null = null;

  public constructor(injectedBindings?: Win32ClipboardBindings) {
    if (injectedBindings) {
      this.bindings = injectedBindings;
    }
  }

  private ensureBindings(): Win32ClipboardBindings {
    if (this.bindings) return this.bindings;
    if (process.platform !== 'win32') {
      throw new VaultCryptoDomainError(
        'CLIPBOARD_UNAVAILABLE',
        'Protected native clipboard is only supported on Windows.'
      );
    }

    try {
      const user32 = koffi.load('user32.dll');
      const kernel32 = koffi.load('kernel32.dll');

      const OpenClipboard = user32.func('bool __stdcall OpenClipboard(intptr_t hWndNewOwner)');
      const CloseClipboard = user32.func('bool __stdcall CloseClipboard()');
      const EmptyClipboard = user32.func('bool __stdcall EmptyClipboard()');
      const SetClipboardData = user32.func('void* __stdcall SetClipboardData(uint32_t uFormat, void *hMem)');
      const RegisterClipboardFormatW = user32.func('uint32_t __stdcall RegisterClipboardFormatW(str16 lpszFormat)');
      const GetClipboardSequenceNumber = user32.func('uint32_t __stdcall GetClipboardSequenceNumber()');

      const GlobalAlloc = kernel32.func('void* __stdcall GlobalAlloc(uint32_t uFlags, size_t dwBytes)');
      const GlobalFree = kernel32.func('void* __stdcall GlobalFree(void *hMem)');
      const GlobalLock = kernel32.func('void* __stdcall GlobalLock(void *hMem)');
      const GlobalUnlock = kernel32.func('bool __stdcall GlobalUnlock(void *hMem)');
      const RtlMoveMemory = kernel32.func(
        'void __stdcall RtlMoveMemory(void *Destination, const uint8_t *Source, size_t Length)'
      );

      const fmtExcludeMonitor = RegisterClipboardFormatW('ExcludeClipboardContentFromMonitorProcessing');
      const fmtCanIncludeHistory = RegisterClipboardFormatW('CanIncludeInClipboardHistory');
      const fmtCanUploadCloud = RegisterClipboardFormatW('CanUploadToCloudClipboard');
      const fmtAncaOwnerMarker = RegisterClipboardFormatW('AncaVaultClipboardOwnerMarkerV2');

      if (!fmtExcludeMonitor || !fmtCanIncludeHistory || !fmtCanUploadCloud || !fmtAncaOwnerMarker) {
        throw new Error('Failed to register Windows clipboard protection formats.');
      }

      this.bindings = {
        OpenClipboard,
        CloseClipboard,
        EmptyClipboard,
        SetClipboardData,
        RegisterClipboardFormatW,
        GetClipboardSequenceNumber,
        GlobalAlloc,
        GlobalFree,
        GlobalLock,
        GlobalUnlock,
        RtlMoveMemory,
        fmtExcludeMonitor,
        fmtCanIncludeHistory,
        fmtCanUploadCloud,
        fmtAncaOwnerMarker,
      };
      return this.bindings;
    } catch {
      throw new VaultCryptoDomainError(
        'CLIPBOARD_UNAVAILABLE',
        'Không thể khởi tạo cơ chế bảo vệ Clipboard Windows.'
      );
    }
  }

  private allocAndSetFormat(win: Win32ClipboardBindings, format: number, data: Buffer): void {
    const hMem = win.GlobalAlloc(GHND, data.byteLength);
    if (!hMem) {
      throw new VaultCryptoDomainError('CLIPBOARD_UNAVAILABLE', 'GlobalAlloc failed for clipboard format.');
    }
    const ptr = win.GlobalLock(hMem);
    if (!ptr) {
      win.GlobalFree(hMem);
      throw new VaultCryptoDomainError('CLIPBOARD_UNAVAILABLE', 'GlobalLock failed for clipboard format.');
    }
    win.RtlMoveMemory(ptr, data, data.byteLength);
    win.GlobalUnlock(hMem);
    const setRes = win.SetClipboardData(format, hMem);
    if (!setRes) {
      win.GlobalFree(hMem);
      throw new VaultCryptoDomainError('CLIPBOARD_UNAVAILABLE', 'SetClipboardData failed.');
    }
  }

  private openClipboardWithRetry(win: Win32ClipboardBindings, maxAttempts = 5): boolean {
    for (let i = 0; i < maxAttempts; i++) {
      try {
        if (win.OpenClipboard(0)) return true;
      } catch {
        // retry
      }
    }
    return false;
  }

  public writeProtectedPan(pan: string, ttlSeconds = CARD_VAULT_CLIPBOARD_TTL_SECONDS): ProtectedClipboardWriteResult {
    const win = this.ensureBindings();
    const effectiveTtl = Math.max(5, Math.min(CARD_VAULT_CLIPBOARD_TTL_SECONDS, Math.floor(Number(ttlSeconds)) || CARD_VAULT_CLIPBOARD_TTL_SECONDS));
    const requestId = crypto.randomUUID();

    if (!this.openClipboardWithRetry(win)) {
      throw new VaultCryptoDomainError(
        'CLIPBOARD_UNAVAILABLE',
        'Clipboard Windows đang bị khóa bởi ứng dụng khác. Không thực hiện sao chép để bảo đảm an toàn.'
      );
    }

    const utf16TextBuf = Buffer.from(`${pan}\0`, 'utf16le');
    const dwordZero = Buffer.alloc(4, 0);
    const markerBuf = Buffer.from(`${requestId}\0`, 'utf8');

    try {
      if (!win.EmptyClipboard()) {
        throw new VaultCryptoDomainError('CLIPBOARD_UNAVAILABLE', 'EmptyClipboard failed.');
      }
      // Write protection flags and text inside the exact same OpenClipboard session
      this.allocAndSetFormat(win, win.fmtExcludeMonitor, dwordZero);
      this.allocAndSetFormat(win, win.fmtCanIncludeHistory, dwordZero);
      this.allocAndSetFormat(win, win.fmtCanUploadCloud, dwordZero);
      this.allocAndSetFormat(win, win.fmtAncaOwnerMarker, markerBuf);
      this.allocAndSetFormat(win, CF_UNICODETEXT, utf16TextBuf);
    } catch (err) {
      try { win.EmptyClipboard(); } catch { /* clear partial state if any */ }
      throw err;
    } finally {
      zeroizeBuffer(utf16TextBuf);
      win.CloseClipboard();
    }

    const seqAfter = win.GetClipboardSequenceNumber();
    this.ownedSequenceNumber = seqAfter;
    this.ownedRequestId = requestId;

    if (this.activeTimer) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }

    const expectedSeq = seqAfter;
    const expectedReq = requestId;
    this.activeTimer = setTimeout(() => {
      this.clearIfMatchingSequence(expectedSeq, expectedReq);
    }, effectiveTtl * 1000);

    return {
      clearsAt: new Date(Date.now() + effectiveTtl * 1000).toISOString(),
      ttlSeconds: effectiveTtl,
      requestId,
    };
  }

  private clearIfMatchingSequence(expectedSeq: number, expectedReq: string): void {
    if (this.ownedSequenceNumber !== expectedSeq || this.ownedRequestId !== expectedReq) {
      return;
    }
    if (!this.bindings) return;
    const win = this.bindings;

    // Check sequence number before opening and again inside OpenClipboard critical section to prevent race condition!
    if (win.GetClipboardSequenceNumber() !== expectedSeq) {
      this.ownedSequenceNumber = null;
      this.ownedRequestId = null;
      return;
    }

    if (this.openClipboardWithRetry(win, 3)) {
      try {
        if (win.GetClipboardSequenceNumber() === expectedSeq) {
          win.EmptyClipboard();
        }
      } finally {
        win.CloseClipboard();
      }
    }
    this.ownedSequenceNumber = null;
    this.ownedRequestId = null;
    if (this.activeTimer) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
  }

  public clearOwnedContent(): void {
    if (this.activeTimer) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    if (this.ownedSequenceNumber !== null && this.ownedRequestId !== null) {
      this.clearIfMatchingSequence(this.ownedSequenceNumber, this.ownedRequestId);
    }
  }

  public dispose(): void {
    this.clearOwnedContent();
  }
}
