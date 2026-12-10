import assert from "node:assert/strict";
import test from "node:test";
import type { BankingTransaction, TransactionMatch } from "../types.js";
import { amountDelta, createOptions, pairProposal, rankMatches } from "./bank-line-pair.js";

const line = (overrides: Partial<BankingTransaction> = {}): BankingTransaction => ({
  id: "l1",
  currency: "USD",
  available_balance: "-120.00",
  transaction_type: "withdrawal",
  matches: [],
  ...overrides,
});
const candidate = (overrides: Partial<TransactionMatch> = {}): TransactionMatch => ({
  entity: "bill",
  entity_id: "b1",
  doc_amount: "120.00",
  doc_currency: "USD",
  score: "90",
  confidence_tier: "high",
  ...overrides,
});
const ruleSuggestion = (reconcilable?: boolean) => ({
  source: "rule",
  record_type: "bill",
  record_id: "b1",
  amount: "120.00",
  reconcilable,
  reasons: [{ code: "RULE_MATCHED", params: { rule_name: "Office rent" } }],
});

test("a suggestion Core marks reconcilable is ready and names its rule", () => {
  const proposal = pairProposal(line({ matches: [candidate()], suggested_match: ruleSuggestion(true) }));
  assert.equal(proposal.kind, "ready");
  assert.equal(proposal.ruleName, "Office rent");
  assert.equal(proposal.candidate?.entity_id, "b1");
  assert.deepEqual(proposal.delta, { amount: 0, direction: "exact" });
});

test("a suggestion without the reconcilable mark is for review", () => {
  assert.equal(pairProposal(line({ matches: [candidate()], suggested_match: ruleSuggestion() })).kind, "review");
});

test("no suggestion is none, whatever scoring found", () => {
  const proposal = pairProposal(line({ matches: [candidate(), candidate({ entity_id: "b2" })] }));
  assert.equal(proposal.kind, "none");
  assert.equal(proposal.others, 2);
});

test("held and late lines win over any suggestion", () => {
  const held = pairProposal(line({
    suggested_match: ruleSuggestion(true),
    review_reasons: [{ code: "RULE_NEEDS_REVIEW", params: { rule_name: "Stripe payouts" } }],
  }));
  assert.equal(held.kind, "held");
  assert.equal(held.ruleName, "Stripe payouts");
  const late = pairProposal(line({ review_reasons: [{ code: "ARRIVED_AFTER_SIGN_OFF", params: {} }] }));
  assert.equal(late.kind, "late");
});

test("a converted candidate has no amount delta", () => {
  const proposal = pairProposal(line({ matches: [candidate({ doc_currency: "EUR" })], suggested_match: ruleSuggestion() }));
  assert.equal(proposal.delta, null);
});

test("ranking is by score with ties kept in server order", () => {
  const ranked = rankMatches([candidate({ entity_id: "a", score: "50" }), candidate({ entity_id: "b", score: "90" }), candidate({ entity_id: "c", score: "50" })]);
  assert.deepEqual(ranked.map((m) => m.entity_id), ["b", "a", "c"]);
  assert.deepEqual(amountDelta("125", "-120"), { amount: 5, direction: "over" });
});

test("create options follow the line's direction", () => {
  assert.deepEqual(createOptions(line()), ["expense", "bill_payment", "credit_note_refund", "journal_entry"]);
  assert.deepEqual(createOptions(line({ transaction_type: "deposit" })), ["invoice_payment", "journal_entry"]);
});

test("compares amounts at the currency's precision", () => {
  assert.deepEqual(amountDelta("10.125", "10.124", "KWD"), { amount: 0.001, direction: "over" });
  assert.deepEqual(amountDelta("10", "10.004"), { amount: 0, direction: "exact" });
});
