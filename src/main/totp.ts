import { createHmac } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PERIOD_SECONDS = 30;

function decodeBase32Secret(secret: string): Buffer {
  const normalized = secret.replace(/\s+/g, '').replace(/=+$/, '').toUpperCase();
  if (!normalized || normalized.length > 128 || !/^[A-Z2-7]+$/.test(normalized)) {
    throw new Error('Secret 2FA không đúng định dạng Base32.');
  }

  const bytes: number[] = [];
  let buffer = 0;
  let bitCount = 0;
  for (const character of normalized) {
    buffer = (buffer << 5) | BASE32_ALPHABET.indexOf(character);
    bitCount += 5;
    if (bitCount >= 8) {
      bitCount -= 8;
      bytes.push((buffer >> bitCount) & 0xff);
    }
  }
  if (bytes.length === 0) throw new Error('Secret 2FA không hợp lệ.');
  return Buffer.from(bytes);
}

export function generateTotpToken(secret: string, nowMs = Date.now()): { token: string; expiresInSeconds: number } {
  if (!Number.isFinite(nowMs) || nowMs < 0) throw new Error('Thời gian tạo mã 2FA không hợp lệ.');
  const counter = BigInt(Math.floor(nowMs / (PERIOD_SECONDS * 1000)));
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(counter);
  const digest = createHmac('sha1', decodeBase32Secret(secret)).update(counterBytes).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  const token = String(binary % 1_000_000).padStart(6, '0');
  const elapsedMs = nowMs % (PERIOD_SECONDS * 1000);
  const expiresInSeconds = Math.ceil((PERIOD_SECONDS * 1000 - elapsedMs) / 1000);
  return { token, expiresInSeconds };
}
