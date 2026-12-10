// Queue amounts read like the web app's: currency symbol, two decimals, money out in parentheses (never red).
export function formatMoney(value: unknown, currency?: string | null, locale?: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "";
  let text: string;
  try {
    text = new Intl.NumberFormat(locale, {
      style: currency ? "currency" : "decimal",
      currency: currency || undefined,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Math.abs(num));
  } catch {
    // An unknown currency code: show the number and the code rather than nothing.
    text = `${Math.abs(num).toFixed(2)}${currency ? ` ${currency}` : ""}`;
  }
  return num < 0 ? `(${text})` : text;
}

export function formatShortDate(value: unknown, locale?: string): string {
  if (!value) return "";
  const raw = String(value);
  // Date-only strings are calendar dates: format in UTC so the day never shifts with the viewer's zone.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "2-digit", timeZone: "UTC" }).format(date);
}
