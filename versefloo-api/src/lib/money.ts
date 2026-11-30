/** Money helpers. Amounts are always integer minor units (e.g. cents). */
const MINOR_DIGITS: Record<string, number> = { USD: 2, NGN: 2, GHS: 2, KES: 2, ZAR: 2, EUR: 2, GBP: 2 };

export function minorDigits(currency: string): number {
  return MINOR_DIGITS[currency.toUpperCase()] ?? 2;
}

export function formatMoney(amountMinor: number, currency: string): string {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    amountMinor / 10 ** digits,
  );
}

/** Parse "29.99" / "29" (major units string) into minor units. Rejects more decimals than the currency allows. */
export function parseMajor(input: string, currency: string): number {
  const digits = minorDigits(currency);
  const s = input.trim().replace(/[,\s]/g, '').replace(/^[^\d]+/, '');
  if (!new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`).test(s)) throw new Error(`Invalid amount "${input}"`);
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 10 ** digits + Number(frac.padEnd(digits, '0') || '0');
}

export function toMajorString(amountMinor: number, currency: string): string {
  const digits = minorDigits(currency);
  return (amountMinor / 10 ** digits).toFixed(digits);
}
