import assert from "node:assert/strict";
import test from "node:test";
import { formatMoney, minorUnits, signedDecimal, sumMinor } from "./money-format.js";

test("formats each currency with its own minor units", () => {
  // Intl separates the code with a non-breaking space; the digits are what matter here.
  assert.match(formatMoney("12.345", "KWD", "en-US"), /^KWD\s12\.345$/);
  assert.equal(formatMoney("1200", "JPY", "en-US"), "¥1,200");
  assert.equal(formatMoney("6.33", "USD", "en-US"), "$6.33");
});

test("shows money out in parentheses", () => {
  assert.equal(formatMoney("-6.33", "USD", "en-US"), "($6.33)");
});

test("keeps every digit of the amount it signs", () => {
  assert.equal(signedDecimal("12.345", true), "-12.345");
  assert.equal(signedDecimal("-12.345", false), "12.345");
  assert.equal(signedDecimal("0.10", false), "0.10");
  assert.equal(signedDecimal("0", true), "0");
  assert.equal(signedDecimal(null, true), "0");
});

test("sums in the currency's minor units", () => {
  assert.equal(minorUnits("KWD"), 3);
  assert.equal(minorUnits("JPY"), 0);
  assert.equal(minorUnits(undefined), 2);
  assert.equal(sumMinor("USD", [1, "0.1"], [1, "0.2"]), 0.3);
  assert.equal(sumMinor("KWD", [1, "10.125"], [-1, "10.124"]), 0.001);
});
