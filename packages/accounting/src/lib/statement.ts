import type { SignOffFigures } from "../types.js";
import { sumMinor } from "./money-format.js";

/** Statements usually run to a month end: the start month's last day, or today if that is sooner. */
export function suggestedEndDate(startDate: string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return "";
  const start = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) return "";
  const monthEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return monthEnd > today && today >= startDate ? today : monthEnd;
}

/** Statement balance adjusted by the reconciling items, as the bank-to-books bridge shows it. */
export function adjustedStatementBalance(statementBalance: string, figures: SignOffFigures, currency?: string | null): number {
  return sumMinor(
    currency,
    [1, statementBalance],
    [1, figures.book_receipts_not_on_statement.total],
    [-1, figures.book_payments_not_on_statement.total],
    [-1, figures.bank_lines_not_in_books.total],
  );
}

/** What still separates the statement from the books; zero when they agree. */
export function bridgeGap(figures: SignOffFigures, currency?: string | null): number {
  return sumMinor(currency, [1, figures.opening_difference], [1, figures.unexplained_difference]);
}
