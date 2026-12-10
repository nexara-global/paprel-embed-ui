// Port of the web app's paired-queue logic, so both UIs classify a bank line the same way. Core decides
// eligibility (`reconcilable`); scoring only finds and ranks candidates.
import type { BankingTransaction, SuggestedMatch, SuggestionReason, TransactionMatch } from "../types.js";
import { sumMinor } from "./money-format.js";

export type PairKind = "late" | "held" | "ready" | "review" | "none";

export type AmountDelta = { amount: number; direction: "exact" | "over" | "under" };

export type PairProposal = {
  kind: PairKind;
  candidate: TransactionMatch | null;
  suggestion: SuggestedMatch | null;
  ruleName?: string | null;
  tier?: string;
  delta?: AmountDelta | null;
  /** Candidates other than the proposed one. */
  others: number;
};

const reasonsOf = (row: BankingTransaction | null | undefined): SuggestionReason[] =>
  (Array.isArray(row?.review_reasons) ? row?.review_reasons : []) as SuggestionReason[];

export function lateLineReason(row: BankingTransaction | null | undefined): SuggestionReason | null {
  return reasonsOf(row).find((reason) => reason.code === "ARRIVED_AFTER_SIGN_OFF") ?? null;
}

/** The rule that left this line for a person because it found several records. */
export function ruleHold(row: BankingTransaction | null | undefined): SuggestionReason | null {
  return reasonsOf(row).find((reason) => reason.code === "RULE_NEEDS_REVIEW") ?? null;
}

const score = (match: TransactionMatch): number => parseInt(String(match?.score ?? 0), 10) || 0;

/** Highest score first; ties keep the server's order. */
export function rankMatches(matches: TransactionMatch[] | null | undefined): TransactionMatch[] {
  return (matches ?? [])
    .map((match, index) => ({ match, index }))
    .sort((a, b) => score(b.match) - score(a.match) || a.index - b.index)
    .map(({ match }) => match);
}

export function amountDelta(documentAmount: unknown, selectedAmount: unknown, currency?: string | null): AmountDelta | null {
  const doc = Math.abs(Number(documentAmount));
  const selected = Math.abs(Number(selectedAmount));
  if (!Number.isFinite(doc) || !Number.isFinite(selected)) return null;
  const difference = sumMinor(currency, [1, doc], [-1, selected]);
  if (difference === 0) return { amount: 0, direction: "exact" };
  return { amount: Math.abs(difference), direction: difference > 0 ? "over" : "under" };
}

// Only in the line's currency: a converted amount is the review step's job, not a guess here.
function deltaOf(candidate: TransactionMatch, row: BankingTransaction): AmountDelta | null {
  if (candidate.doc_currency && row.currency && candidate.doc_currency !== row.currency) return null;
  if (candidate.doc_amount == null) return null;
  return amountDelta(candidate.doc_amount, row.available_balance ?? row.amount, row.currency ?? candidate.doc_currency);
}

export function pairProposal(row: BankingTransaction): PairProposal {
  const candidates = rankMatches(row?.matches);
  if (lateLineReason(row)) return { kind: "late", candidate: null, suggestion: null, others: 0 };
  const hold = ruleHold(row);
  if (hold) {
    return {
      kind: "held",
      candidate: null,
      suggestion: null,
      ruleName: hold.params?.rule_name != null ? String(hold.params.rule_name) : null,
      others: candidates.length,
    };
  }

  const suggestion = row?.suggested_match ?? null;
  if (suggestion) {
    const candidate = candidates.find((match) => match.entity_id === suggestion.record_id) ?? null;
    const rule = (suggestion.reasons ?? []).find((reason) => reason.code === "RULE_MATCHED");
    return {
      kind: suggestion.reconcilable === true ? "ready" : "review",
      candidate,
      suggestion,
      ruleName: rule?.params?.rule_name != null ? String(rule.params.rule_name) : null,
      tier: suggestion.source === "rule" ? "rule" : candidate?.confidence_tier ?? "high",
      delta: candidate ? deltaOf(candidate, row) : null,
      others: candidates.filter((match) => match !== candidate).length,
    };
  }

  // Core counts a line no rule suggested as "none"; its weak candidates are counted, not offered.
  return { kind: "none", candidate: null, suggestion: null, others: candidates.length };
}

/** Record types a line can be turned into, by direction, as the web app offers them. */
export function createOptions(row: BankingTransaction): string[] {
  return row.transaction_type === "withdrawal"
    ? ["expense", "bill_payment", "credit_note_refund", "journal_entry"]
    : ["invoice_payment", "journal_entry"];
}
