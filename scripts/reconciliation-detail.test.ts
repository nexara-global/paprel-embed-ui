import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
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

const summary = (id: string) => ({
  reconciliation_id: id,
  status: "completed",
  completion_path: "strict",
  currency: "USD",
  start_date: "2026-11-01",
  end_date: "2026-11-30",
  opening_balance: "0",
  closing_balance: "0",
  blockers: {
    proposed_matches: { count: 0, ids: [] },
    needs_record: { count: 0 },
    unreconciled_transactions: { count: 0 },
    ledger_only_lines: { count: 0, items: [] },
  },
  carried_forward: { count: 0, total: "0" },
  arrived_after_sign_off: { count: 0, total: "0" },
  can_complete: false,
});

type Call = { method: string; path: string };
const calls: Call[] = [];
const gates = new Map<string, () => void>();

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const path = new URL(String(input)).pathname;
  calls.push({ method: init?.method ?? "GET", path });
  const m = path.match(/reconciliations\/([^/]+)\/summary$/);
  if (m) {
    // Statement B's summary is held until the test releases it.
    if (m[1] === "B") await new Promise<void>((resolve) => gates.set("B", resolve));
    return new Response(JSON.stringify({ data: summary(m[1]) }), { status: 200 });
  }
  return new Response(JSON.stringify({ data: {} }), { status: 200 });
}) as typeof fetch;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

let dispose: (() => void) | undefined;

// The client's token-refresh timer and happy-dom both keep the process alive.
after(async () => {
  for (const release of gates.values()) release();
  dispose?.();
  await window.happyDOM.close();
});

describe("reconciliation detail", () => {
  it("never voids a statement other than the one it shows", async () => {
    const { configureAccounting } = await import("../packages/accounting/dist/index.js");
    const client = configureAccounting({
      baseUrl: "https://api.example.test",
      auth: { getTokens: async () => ({ accessToken: "t", expiresAt: Date.now() + 3_600_000 }) },
    });
    dispose = () => client.dispose();
    const el = document.createElement("paprel-reconciliation-detail") as HTMLElement & {
      reconciliationId: string;
      updateComplete: Promise<boolean>;
    };
    el.reconciliationId = "A";
    document.body.append(el);
    for (let i = 0; i < 5; i++) await tick();
    await el.updateComplete;

    // Open the void confirmation on A.
    const root = el.shadowRoot!;
    const openVoid = root.querySelector(".actions button.secondary");
    assert.equal(Boolean(openVoid), true, "statement A shows Void");
    (openVoid as HTMLButtonElement).click();
    await el.updateComplete;
    assert.equal(Boolean(root.querySelector("textarea")), true, "void confirmation is open on A");

    // The host switches to B while B's summary is still loading.
    el.reconciliationId = "B";
    await el.updateComplete;
    assert.equal(Boolean(root.querySelector("textarea")), false, "the confirmation closes when the statement changes");
    const stale = [...root.querySelectorAll("button")].find((b) => b.className === "primary");
    (stale as HTMLButtonElement | undefined)?.click();
    await tick();
    assert.equal(calls.filter((c) => c.method === "PUT").length, 0, "no void is sent while B loads");

    gates.get("B")?.();
    for (let i = 0; i < 5; i++) await tick();
    el.remove();
  });
});
