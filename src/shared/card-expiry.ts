export function normalizeCardExpiry(value: string): string | null {
  if (!value.trim()) return '';
  const match = /^(0[1-9]|1[0-2])\s*[/.-]?\s*(\d{2}|20\d{2})$/.exec(value.trim());
  if (!match) return null;
  return `${match[1]}/${match[2].slice(-2)}`;
}

export function formatCardExpiryInput(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 6);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function isCardExpired(expiry: string | null | undefined, now = new Date()): boolean {
  if (!expiry) return false;
  const match = /^(0[1-9]|1[0-2])\/(\d{2}|\d{4})$/.exec(expiry.trim());
  if (!match) return false;

  const month = Number(match[1]);
  const rawYear = Number(match[2]);
  const year = match[2].length === 2 ? 2000 + rawYear : rawYear;
  const lastValidMoment = new Date(year, month, 0, 23, 59, 59, 999);
  return lastValidMoment.getTime() < now.getTime();
}
