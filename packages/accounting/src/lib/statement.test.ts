import assert from "node:assert/strict";
import test from "node:test";
import { adjustedStatementBalance, bridgeGap, suggestedEndDate } from "./statement.js";

test("suggests the start month's last day as the end date", () => {
  assert.equal(suggestedEndDate("2026-11-01", "2026-12-10"), "2026-11-30");
  assert.equal(suggestedEndDate("2024-02-10", "2026-12-10"), "2024-02-29");
});

test("stops the suggested end date at today inside the current month", () => {
  assert.equal(suggestedEndDate("2026-12-01", "2026-12-10"), "2026-12-10");
});

test("suggests nothing without a valid start date", () => {
  assert.equal(suggestedEndDate("", "2026-12-10"), "");
  assert.equal(suggestedEndDate("2026-13-01", "2026-12-10"), "");
});

const figures = {
  bank_lines_not_in_books: { count: 1, total: "-15.00" },
  book_balance: "1000.00",
  book_payments_not_on_statement: { count: 2, total: "120.00" },
  book_receipts_not_on_statement: { count: 1, total: "50.00" },
  opening_difference: "0",
  unexplained_difference: "0.00",
};

test("adjusts the statement balance by receipts, payments and bank lines not in the books", () => {
  // 1055 + 50 - 120 - (-15) = 1000
  assert.equal(adjustedStatementBalance("1055.00", figures), 1000);
});

test("bridge gap adds the opening difference to what is unexplained", () => {
  assert.equal(bridgeGap(figures), 0);
  assert.equal(bridgeGap({ ...figures, opening_difference: "2.50", unexplained_difference: "-0.10" }), 2.4);
});

test("keeps a 0.001 KWD gap instead of rounding it to agreement", () => {
  const kwd = { ...figures, opening_difference: "0", unexplained_difference: "0.001" };
  assert.equal(bridgeGap(kwd, "KWD"), 0.001);
  assert.equal(adjustedStatementBalance("10.125", { ...figures, book_receipts_not_on_statement: { count: 0, total: "0" }, book_payments_not_on_statement: { count: 0, total: "0" }, bank_lines_not_in_books: { count: 0, total: "0" } }, "KWD"), 10.125);
});
