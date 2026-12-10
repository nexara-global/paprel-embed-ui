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
let rulesPending = 0;
let applyError: string | null = null;
let releaseHeldList: (() => void) | null = null;
let holdNextList = false;
let holdApply = false;
let releaseApply: (() => void) | null = null;
let rulesDenied = false;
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
  if (url.pathname.endsWith("/reconciliations/next-period")) {
    return new Response(JSON.stringify({ data: { start_date: "2026-11-01", opening_balance: "10.125", previous_reconciliation_id: null } }), { status: 200 });
  }
  if (rulesDenied && url.pathname.includes("/bank-rules/")) return new Response("", { status: 403 });
  if (url.pathname.endsWith("/bank-rules/status")) {
    return new Response(JSON.stringify({ data: { pending: rulesPending, last_run_at: null } }), { status: 200 });
  }
  if (url.pathname.endsWith("/bank-rules/apply")) {
    if (holdApply) await new Promise<void>((resolve) => (releaseApply = resolve));
    if (applyError) return new Response(JSON.stringify({ error: { message: applyError } }), { status: 409 });
    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  }
  if (url.pathname.endsWith("/v1/accounting/transactions")) {
    // The rows are read when the request arrives, as a server would.
    const body = JSON.stringify({ data: { transactions, total_records: transactions.length } });
    if (holdNextList) {
      holdNextList = false;
      await new Promise<void>((resolve) => (releaseHeldList = resolve));
    }
    return new Response(body, { status: 200 });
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
  rulesPending = 0;
  applyError = null;
  holdNextList = false;
  releaseHeldList = null;
  holdApply = false;
  releaseApply = null;
  rulesDenied = false;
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

  it("closes an open Complete confirmation when a refresh brings a hard lock", async () => {
    const lock = { level: "SOFT", identifier: "FY26", label: "FY26" };
    summaries.L = summary("L", { status: "draft", can_complete: true, period_lock: lock });
    const el = await mount<Lit & { refresh(): Promise<void> }>("paprel-reconciliation-detail", { reconciliationId: "L" });
    const complete = [...el.shadowRoot!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Complete reconciliation");
    complete!.click();
    await el.updateComplete;
    assert.equal(Boolean(el.shadowRoot!.querySelector(".confirm")), true, "confirmation is open");

    summaries.L = summary("L", { status: "draft", can_complete: true, period_lock: { ...lock, level: "HARD" } });
    await el.refresh();
    await el.updateComplete;
    assert.equal(Boolean(el.shadowRoot!.querySelector(".confirm")), false, "the confirmation closes under a hard lock");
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

const readyRow = (target: string) => ({
  id: "line-r",
  date: "2026-11-03",
  currency: "USD",
  amount: "120.00",
  available_balance: "-120.00",
  transaction_type: "withdrawal",
  matches: [{ entity: "invoice", entity_id: target, doc_amount: "120.00", doc_currency: "USD", score: "90", confidence_tier: "high" }],
  suggested_match: { source: "rule", record_type: "invoice", record_id: target, amount: "120.00", reconcilable: true, reasons: [] },
});
const rowsOf = (el: Lit) =>
  ((el as unknown as { rows: Array<{ suggested_match?: { record_id?: string } }> }).rows ?? []).map((r) => r.suggested_match?.record_id);
// The rule watch checks every 3 s.
const afterWatchTick = async () => {
  await new Promise((resolve) => setTimeout(resolve, 3300));
  await settle();
};
async function mountQueue() {
  const el = await mount<Lit>("paprel-transaction-inbox", { bankAccountId: "acc" });
  const pairs = () => el.shadowRoot!.querySelector("paprel-bank-line-pairs") as Lit;
  const go = () => pairs().shadowRoot!.querySelector("button.go") as HTMLButtonElement;
  const apply = () => [...el.shadowRoot!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Apply rules") as HTMLButtonElement;
  await pairs().updateComplete;
  return { el, pairs, go, apply };
}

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

  it("holds Reconcile from Apply rules until rows reload after the run", async () => {
    transactions = [readyRow("b1")];
    const { el, go, apply, pairs } = await mountQueue();
    assert.equal(go().disabled, false, "Reconcile starts enabled");

    rulesPending = 1;
    apply().click();
    await settle();
    assert.equal(apply().disabled, true, "a second Apply waits for the refresh");
    await pairs().updateComplete;
    assert.equal(go().disabled, true, "Reconcile is held while the run is pending");
    pairs().dispatchEvent(new CustomEvent("pair-reconcile", { detail: { row: transactions[0], proposal: {} } }));
    await settle();
    assert.equal(calls.some((c) => c.url.pathname.endsWith("reconcile-suggested")), false, "the handler refuses too");

    rulesPending = 0;
    await afterWatchTick();
    await pairs().updateComplete;
    assert.equal(go().disabled, false, "Reconcile returns once fresh rows are loaded");
    void el;
  });

  it("keeps the hold when Apply answers with an error", async () => {
    transactions = [readyRow("INV-A")];
    const { el, go, apply, pairs } = await mountQueue();
    applyError = "BANK_RULE_RUN_COOLDOWN";
    transactions = [readyRow("INV-B")]; // an earlier run changed the target
    apply().click();
    await settle();
    await pairs().updateComplete;
    assert.equal(go().disabled, true, "an error is not proof the rows are current");
    assert.equal(el.shadowRoot!.textContent?.includes("ran a few minutes ago"), true);
    await afterWatchTick();
    await pairs().updateComplete;
    assert.equal(rowsOf(el)[0], "INV-B");
    assert.equal(go().disabled, false);
  });

  it("drops a list response that predates the rule refresh", async () => {
    transactions = [readyRow("INV-A")];
    const { el, go, apply, pairs } = await mountQueue();
    holdNextList = true;
    void (el as unknown as { refresh(): Promise<void> }).refresh(); // reads INV-A, answers late
    await settle();
    apply().click();
    await settle();
    transactions = [readyRow("INV-B")];
    await afterWatchTick();
    assert.equal(rowsOf(el)[0], "INV-B");
    releaseHeldList?.();
    await settle();
    await pairs().updateComplete;
    assert.equal(rowsOf(el)[0], "INV-B", "the late INV-A answer is dropped");
    assert.equal(go().disabled, false);
  });

  it("resumes the rule check when the inbox is reattached", async () => {
    transactions = [readyRow("INV-A")];
    const { el, go, apply, pairs } = await mountQueue();
    rulesPending = 1;
    apply().click();
    await settle();
    el.remove();
    rulesPending = 0;
    document.body.append(el);
    await afterWatchTick();
    await pairs().updateComplete;
    assert.equal(go().disabled, false);
  });

  it("keeps the hold through an Apply still in flight when reattached", async () => {
    transactions = [readyRow("INV-A")];
    const { el, go, apply, pairs } = await mountQueue();
    holdApply = true;
    apply().click();
    await settle();
    el.remove();
    document.body.append(el);
    await afterWatchTick(); // the resumed check sees nothing pending and reloads INV-A
    await pairs().updateComplete;
    assert.equal(go().disabled, true, "Core may still accept the unanswered Apply");

    transactions = [readyRow("INV-B")];
    releaseApply?.();
    await settle();
    await afterWatchTick();
    await pairs().updateComplete;
    assert.equal(rowsOf(el)[0], "INV-B");
    assert.equal(go().disabled, false);
  });

  it("restores Reconcile after a reload when Apply is refused", async () => {
    transactions = [readyRow("INV-A")];
    const { el, go, apply, pairs } = await mountQueue();
    rulesDenied = true;
    const before = calls.length;
    apply().click();
    await settle();
    await pairs().updateComplete;
    assert.equal(el.shadowRoot!.textContent?.includes("permission to apply bank rules"), true);
    assert.equal(go().disabled, false, "a refusal started nothing; fresh rows release the hold");
    assert.equal(calls.slice(before).filter((c) => c.url.pathname.endsWith("/bank-rules/status")).length, 0, "no status polling");
  });
});

describe("reconciliation form", () => {
  it("keeps the opening balance exactly as Core gives it", async () => {
    const el = await mount<Lit>("paprel-reconciliation-form", { bankAccountId: "acc", currency: "KWD" });
    await settle();
    await el.updateComplete;
    const values = [...el.shadowRoot!.querySelectorAll("input")].map((i) => (i as HTMLInputElement).value);
    assert.equal(values.includes("10.125"), true, values.join(" | "));
  });
});
