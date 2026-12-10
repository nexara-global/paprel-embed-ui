import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { Window } from "happy-dom";

const window = new Window({ url: "https://partner.example.test" });
Object.assign(globalThis, {
  window,
  document: window.document,
  customElements: window.customElements,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  ShadowRoot: window.ShadowRoot,
  Document: window.Document,
  CSSStyleSheet: window.CSSStyleSheet,
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  Event: window.Event,
});

type Summary = Record<string, unknown>;
const summary = (id: string, extra: Summary = {}): Summary => ({
  reconciliation_id: id,
  status: "completed",
  completion_path: "strict",
  currency: "USD",
  start_date: "2026-11-01",
  end_date: "2026-11-30",
  opening_balance: "0",
  closing_balance: "0",
  difference: "0",
  blockers: {
    proposed_matches: { count: 0, ids: [], items: [] },
    needs_record: { count: 0, ids: [], items: [] },
    unreconciled_transactions: { count: 0, ids: [], items: [] },
    ledger_only_lines: { count: 0, items: [] },
  },
  carried_forward: { count: 0, total: "0" },
  arrived_after_sign_off: { count: 0, total: "0" },
  can_complete: false,
  ...extra,
});

type Call = { method: string; url: URL };
let calls: Call[] = [];
let summaries: Record<string, Summary> = {};
let transactions: unknown[] = [];
const gates = new Map<string, () => void>();

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  calls.push({ method: init?.method ?? "GET", url });
  const m = url.pathname.match(/reconciliations\/([^/]+)\/summary$/);
  if (m) {
    // Statement B's summary is held until the test releases it.
    if (m[1] === "B") await new Promise<void>((resolve) => gates.set("B", resolve));
    return new Response(JSON.stringify({ data: summaries[m[1]] ?? summary(m[1]) }), { status: 200 });
  }
  if (url.pathname.endsWith("/v1/accounting/transactions")) {
    return new Response(JSON.stringify({ data: { transactions, total_records: transactions.length } }), { status: 200 });
  }
  return new Response(JSON.stringify({ data: {} }), { status: 200 });
}) as typeof fetch;

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

type Lit = HTMLElement & { updateComplete: Promise<boolean> };
async function mount<T extends Lit>(tag: string, props: Record<string, unknown>): Promise<T> {
  const el = Object.assign(document.createElement(tag), props) as T;
  document.body.append(el);
  await settle();
  await el.updateComplete;
  return el;
}
const buttons = (el: Lit) => [...el.shadowRoot!.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");

let dispose: (() => void) | undefined;
before(async () => {
  const { configureAccounting } = await import("../packages/accounting/dist/index.js");
  const client = configureAccounting({
    baseUrl: "https://api.example.test",
    auth: { getTokens: async () => ({ accessToken: "t", expiresAt: Date.now() + 3_600_000 }) },
  });
  dispose = () => client.dispose();
});
beforeEach(() => {
  calls = [];
  summaries = {};
  transactions = [];
  document.body.replaceChildren();
});
// The client's token-refresh timer and happy-dom both keep the process alive.
after(async () => {
  for (const release of gates.values()) release();
  dispose?.();
  await window.happyDOM.close();
});

describe("reconciliation detail", () => {
  it("never voids a statement other than the one it shows", async () => {
    const el = await mount<Lit & { reconciliationId: string }>("paprel-reconciliation-detail", { reconciliationId: "A" });
    const root = el.shadowRoot!;
    const openVoid = root.querySelector(".actions button.secondary") as HTMLButtonElement | null;
    assert.equal(Boolean(openVoid), true, "statement A shows Void");
    openVoid!.click();
    await el.updateComplete;
    assert.equal(Boolean(root.querySelector("textarea")), true, "void confirmation is open on A");

    // The host switches to B while B's summary is still loading.
    el.reconciliationId = "B";
    await el.updateComplete;
    assert.equal(Boolean(root.querySelector("textarea")), false, "the confirmation closes when the statement changes");
    (root.querySelector("button.primary") as HTMLButtonElement | null)?.click();
    await settle();
    assert.equal(calls.filter((c) => c.method === "PUT").length, 0, "no void is sent while B loads");
    gates.get("B")?.();
    await settle();
  });

  it("does not offer Complete while the period is hard-locked", async () => {
    const lock = { level: "HARD", identifier: "FY26", label: "FY26" };
    summaries.H = summary("H", { status: "draft", can_complete: true, period_lock: lock });
    const el = await mount<Lit>("paprel-reconciliation-detail", { reconciliationId: "H" });
    assert.equal(buttons(el).includes("Complete reconciliation"), false);

    summaries.S = summary("S", { status: "draft", can_complete: true, period_lock: { ...lock, level: "SOFT" } });
    const soft = await mount<Lit>("paprel-reconciliation-detail", { reconciliationId: "S" });
    assert.equal(buttons(soft).includes("Complete reconciliation"), true, "a soft lock can be bypassed, so Complete stays");
  });

  it("labels the confirm button with the ids it will send", async () => {
    const ids = Array.from({ length: 3 }, (_, i) => `t${i}`);
    summaries.P = summary("P", {
      status: "draft",
      blockers: { ...(summary("P").blockers as Summary), proposed_matches: { count: 7, ids, items: [] } },
    });
    const el = await mount<Lit>("paprel-reconciliation-detail", { reconciliationId: "P" });
    assert.equal(buttons(el).includes("Confirm 3 of 7"), true, buttons(el).join(" | "));
  });

  it("opens the queue on the statement's dates", async () => {
    summaries.Q = summary("Q", {
      status: "draft",
      blockers: { ...(summary("Q").blockers as Summary), needs_record: { count: 1, ids: ["x"], items: [] } },
    });
    const el = await mount<Lit>("paprel-reconciliation-detail", { reconciliationId: "Q" });
    let detail: Record<string, unknown> | undefined;
    el.addEventListener("reconciliation-open-queue", (e) => (detail = (e as CustomEvent).detail));
    const open = [...el.shadowRoot!.querySelectorAll("button")].find((b) => b.className === "secondary");
    open!.click();
    assert.equal(detail?.dateRange, "2026-11-01,2026-11-30");
  });
});

describe("transaction inbox", () => {
  it("sends the period filter and lets the host take navigation in paired mode", async () => {
    const row = { id: "line-1", date: "2026-11-03", amount: "5.00", transaction_type: "withdrawal", description: "Coffee" };
    transactions = [row];
    const el = await mount<Lit>("paprel-transaction-inbox", { bankAccountId: "acc", dateRange: "2026-11-01,2026-11-30" });
    const list = calls.find((c) => c.url.pathname.endsWith("/v1/accounting/transactions"));
    assert.equal(list?.url.searchParams.get("date_range"), "2026-11-01,2026-11-30");

    let selected = false;
    el.addEventListener("transaction-select", () => (selected = true));
    document.addEventListener("paprel:resource-open", (e) => e.preventDefault(), { once: true });
    const pairs = el.shadowRoot!.querySelector("paprel-bank-line-pairs");
    assert.equal(Boolean(pairs), true, "paired layout renders");
    pairs!.dispatchEvent(new CustomEvent("pair-review", { detail: { row } }));
    assert.equal(selected, false, "a host that handles resource-open owns navigation");
  });
});
