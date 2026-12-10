// Queue amounts read like the web app's: currency symbol, two decimals, money out in parentheses (never red).
export function formatMoney(value: unknown, currency?: string | null, locale?: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return "";
  let text: string;
  try {
    // With a currency, Intl uses that currency's minor units (KWD 3, JPY 0); without one, two.
    text = new Intl.NumberFormat(
      locale,
      currency
        ? { style: "currency", currency }
        : { style: "decimal", minimumFractionDigits: 2, maximumFractionDigits: 2 },
    ).format(Math.abs(num));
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

/**
 * A decimal string with the sign of the money's direction, copied digit for digit: a float round
 * trip would drop or invent minor units (KWD has three).
 */
export function signedDecimal(value: unknown, moneyOut: boolean): string {
  const raw = String(value ?? "0").trim() || "0";
  const magnitude = raw.replace(/^[-+]/, "");
  return moneyOut && Number(magnitude) !== 0 ? `-${magnitude}` : magnitude;
}

/** The currency's minor units (KWD 3, JPY 0); 2 when the currency is unknown. */
export function minorUnits(currency?: string | null): number {
  if (!currency) return 2;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Sums signed amounts in whole minor units, so the result carries the currency's precision and no float drift. */
export function sumMinor(currency: string | null | undefined, ...amounts: Array<[sign: 1 | -1, value: unknown]>): number {
  const scale = 10 ** minorUnits(currency);
  const units = amounts.reduce((total, [sign, value]) => total + sign * Math.round(Number(value || 0) * scale), 0);
  return units / scale;
}
