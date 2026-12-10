import assert from "node:assert/strict";
import test from "node:test";
import type { HttpClient } from "@paprel/embed-core";
import { createBankRulesResource } from "./bank-rules.js";
import { createReconciliationsResource } from "./reconciliations.js";
import { createTransactionsResource, normalizeTransactionListResponse } from "./transactions.js";

type Call = { method: string; path: string; opts?: { query?: Record<string, unknown>; body?: unknown } };

function recordingHttp(reply: unknown = {}): { http: HttpClient; calls: Call[] } {
  const calls: Call[] = [];
  const http = {
    async request(method: string, path: string, opts?: Call["opts"]) {
      calls.push({ method, path, opts });
      return reply;
    },
  } as unknown as HttpClient;
  return { http, calls };
}

test("list sends v2 filters and never the retired match policy", async () => {
  const { http, calls } = recordingHttp({ transactions: [] });
  await createTransactionsResource(http).list({
    account: "acc-1",
    matchPolicyId: "old",
    status: "suggested",
    matchStatus: "ready",
    direction: "deposit",
    matchCounts: true,
    ids: ["a", "b"],
  });
  const query = calls[0]?.opts?.query ?? {};
  assert.equal(query.match_policy_id, undefined);
  assert.equal(query.status, "suggested");
  assert.equal(query.match_status, "ready");
  assert.equal(query.direction, "deposit");
  assert.equal(query.match_counts, true);
  assert.equal(query.ids, "a,b");
});

test("list keeps match and direction counts", () => {
  const result = normalizeTransactionListResponse({
    transactions: [{ id: "t1", status: "suggested", suggested_match: { record_id: "inv-1" } }],
    match_counts: { all: 3, ready: 1, review: 1, held: 0, none: 1, late: 0 },
    direction_counts: { all: 3, deposit: 2, withdrawal: 1 },
  });
  assert.equal(result.matchCounts?.ready, 1);
  assert.equal(result.directionCounts?.deposit, 2);
  assert.equal(result.transactions[0]?.status, "suggested");
});

test("reconcileSuggested and import post to their endpoints", async () => {
  const { http, calls } = recordingHttp({ results: [{ transaction_id: "t1", status: "reconciled" }] });
  const transactions = createTransactionsResource(http);
  const result = await transactions.reconcileSuggested(["t1"]);
  assert.equal(result.results[0]?.status, "reconciled");
  assert.deepEqual(calls[0], {
    method: "POST",
    path: "/v1/accounting/transactions/reconcile-suggested",
    opts: { body: { transaction_ids: ["t1"] } },
  });

  await transactions.import({
    account_id: "acc-1",
    currency: "SGD",
    data: [{ key: "1", date: "2026-12-01", description: "Payout", amount: "10.00", exchange_rate: "1" }],
  });
  assert.equal(calls[1]?.path, "/v1/accounting/transactions/import");

  await transactions.revert(["t1"]);
  assert.deepEqual(calls[2]?.opts?.body, { transaction_ids: ["t1"] });
});

test("statement reconciliation calls", async () => {
  const { http, calls } = recordingHttp({});
  const recon = createReconciliationsResource(http);
  await recon.nextPeriod("acc-1");
  await recon.summary("r1");
  await recon.outstandingBookLines("r1", "payments");
  await recon.complete("r1");
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    "GET /v1/accounting/reconciliations/next-period",
    "GET /v1/accounting/reconciliations/r1/summary",
    "GET /v1/accounting/reconciliations/r1/outstanding-book-lines",
    "PUT /v1/accounting/reconciliations/r1/complete",
  ]);
  assert.deepEqual(calls[0]?.opts?.query, { account: "acc-1" });
  assert.deepEqual(calls[2]?.opts?.query, { side: "payments" });
});

test("bank rules: list unwraps, apply scopes to one account when given", async () => {
  const { http, calls } = recordingHttp({ rules: [{ id: "r1", name: "Stripe payouts" }] });
  const rules = createBankRulesResource(http);
  assert.equal((await rules.list())[0]?.name, "Stripe payouts");
  await rules.apply("acc-1");
  await rules.apply();
  assert.deepEqual(calls[1]?.opts?.body, { bank_account_id: "acc-1" });
  assert.equal(calls[2]?.opts?.body, undefined);
});
