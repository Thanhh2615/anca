import { IPC_CHANNELS } from '../../shared/ipc-events';
import { lookupBin, normalizeBankName, type BinInfo } from '../../shared/bin-lookup';
import type { GuardedHandle } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number, init?: RequestInit): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) return null;
    const raw: unknown = await res.json();
    return isRecord(raw) ? raw : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function resolveCardTypeFromScheme(rawScheme: string | undefined, cleanBin: string): BinInfo['cardType'] {
  const upper = (rawScheme || '').toUpperCase();
  if (upper.includes('VISA')) return 'VISA';
  if (upper.includes('MASTER')) return 'MASTERCARD';
  if (upper.includes('JCB')) return 'JCB';
  if (upper.includes('AMEX') || upper.includes('AMERICAN EXPRESS')) return 'AMEX';
  if (upper.includes('NAPAS') || cleanBin.startsWith('9704')) return 'NAPAS';
  return 'OTHER';
}

export function registerBinHandlers(handle: GuardedHandle): void {
  // Tra cứu BIN Online ưu tiên cao nhất (VietQR cho NAPAS, HandyAPI + Binlist cho thẻ Quốc tế)
  handle(IPC_CHANNELS.LOOKUP_BIN_ONLINE, async (_, bin: string) => {
    const cleanBin = (bin || '').toString().trim().replace(/\D/g, '').slice(0, 6);
    if (cleanBin.length < 6) {
      return {
        success: false,
        bankName: '',
        cardType: 'OTHER' as const,
        source: 'offline' as const,
        error: 'BIN cần đủ 6 chữ số',
      };
    }

    // 1. Nếu là thẻ nội địa NAPAS (đầu 9704) -> VietQR cung cấp danh mục 75 ngân hàng Việt Nam chính thống
    if (cleanBin.startsWith('9704')) {
      const vietQr = await fetchJsonWithTimeout('https://api.vietqr.io/v2/banks', 4000);
      const entries = Array.isArray(vietQr?.data) ? vietQr.data : [];
      const found = entries.find((entry): entry is Record<string, unknown> => isRecord(entry) && entry.bin === cleanBin);
      const bankName = typeof found?.shortName === 'string' && found.shortName
        ? found.shortName
        : typeof found?.name === 'string'
        ? found.name
        : '';
      if (bankName) {
        return {
          success: true,
          bankName,
          cardType: 'NAPAS' as const,
          source: 'online' as const,
          rawIssuer: typeof found?.name === 'string' ? found.name : bankName,
        };
      }
    }

    // 2. Tra cứu HandyAPI toàn cầu (nhận diện chính xác Visa, Mastercard, JCB, Amex...)
    const handy = await fetchJsonWithTimeout(`https://data.handyapi.com/bin/${cleanBin}`, 5000);
    const handyStatus = typeof handy?.Status === 'string' ? handy.Status : undefined;
    const handyIssuer = typeof handy?.Issuer === 'string' ? handy.Issuer : '';
    const handyScheme = typeof handy?.Scheme === 'string' ? handy.Scheme : undefined;
    if (handyStatus === 'SUCCESS' && handyIssuer) {
      const normalized = normalizeBankName(handyIssuer);
      return {
        success: true,
        bankName: normalized || handyIssuer,
        cardType: resolveCardTypeFromScheme(handyScheme, cleanBin),
        source: 'online' as const,
        rawIssuer: handyIssuer,
      };
    }

    // 3. Fallback sang Binlist.net
    const binlist = await fetchJsonWithTimeout(`https://lookup.binlist.net/${cleanBin}`, 4000, {
      headers: { 'Accept-Version': '3' },
    });
    const binlistBank = isRecord(binlist?.bank) ? binlist.bank : null;
    const binlistIssuer = typeof binlistBank?.name === 'string' ? binlistBank.name : '';
    const binlistScheme = typeof binlist?.scheme === 'string' ? binlist.scheme : undefined;
    if (binlist && (binlistIssuer || binlistScheme)) {
      const normalized = normalizeBankName(binlistIssuer);
      return {
        success: true,
        bankName: normalized || binlistIssuer || 'Ngân hàng khác',
        cardType: resolveCardTypeFromScheme(binlistScheme, cleanBin),
        source: 'online' as const,
        rawIssuer: binlistIssuer,
      };
    }

    // 4. Dự phòng offline khi mất mạng hoặc không có API online nào phản hồi
    const local = lookupBin(cleanBin);
    return {
      success: local.matched === true,
      bankName: local.bankName,
      cardType: local.cardType,
      source: 'offline' as const,
    };
  });
}
