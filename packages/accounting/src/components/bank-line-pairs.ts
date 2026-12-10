import { css, html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { BankingTransaction, TransactionMatch } from "../types.js";
import { getEmbedI18n } from "../context.js";
import { onEmbedLocaleChange } from "../locale-listener.js";
import { createOptions, pairProposal, type PairProposal } from "../lib/bank-line-pair.js";
import { formatMoney, formatShortDate } from "../lib/money-format.js";
import type { EmbedUiKey } from "../i18n/index.js";
import sharedStyles from "@paprel/embed-ui/styles.css?inline";

export type PairDone = { label: string; undoable: boolean };

type RecordView = { type: string; number: string | null; contact: string | null; date: string | null; amount: string };

const RECORD_KEYS: Record<string, EmbedUiKey> = {
  invoice: "recordInvoice",
  bill: "recordBill",
  "credit-note": "recordCreditNote",
  credit_note: "recordCreditNote",
  expense: "recordExpense",
  journal: "recordJournal",
  payment: "recordPayment",
};

const CREATE_KEYS: Record<string, EmbedUiKey> = {
  invoice_payment: "createInvoicePayment",
  bill_payment: "createBillPayment",
  credit_note_refund: "createCreditNoteRefund",
  expense: "createExpense",
  journal_entry: "createJournal",
};

/**
 * The paired reconcile queue: each bank line beside the record it would be reconciled with and one action
 * between them. Presentational: the parent owns every request and listens for the `pair-*` events.
 */
@customElement("paprel-bank-line-pairs")
export class PaprelBankLinePairs extends LitElement {
  static styles = [
    css`${unsafeCSS(sharedStyles)}`,
    css`
      :host {
        --_pos: var(--paprel-color-positive, #286749);
        --_pos-solid: var(--paprel-color-positive-solid, #245c43);
        --_pos-tint: var(--paprel-color-positive-tint, #f0f5f2);
        --_review: var(--paprel-color-review, #956b32);
      }
      ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
      .pair {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 11rem minmax(0, 1fr);
        border: 1px solid var(--paprel-color-border, #e5e5df);
        border-radius: var(--paprel-radius, 10px);
        background: var(--paprel-color-surface, #fff);
      }
      .pair:focus-within { outline: 2px solid var(--paprel-color-text, #1c1c18); outline-offset: -1px; }
      .side { padding: 0.9rem 1.1rem; min-width: 0; }
      .l1, .l2 { display: flex; justify-content: space-between; align-items: baseline; gap: 0.75rem; }
      .l1 { font-size: 1rem; }
      .title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 0.5rem; }
      .figure { font-variant-numeric: tabular-nums; white-space: nowrap; font-weight: 500; }
      .in { color: var(--_pos); }
      .l2 { margin-top: 0.2rem; color: var(--paprel-color-muted, #5a5a54); font-size: 0.875rem; }
      .l2 > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .desc { margin-top: 0.2rem; color: var(--paprel-color-muted, #5a5a54); font-size: 0.8125rem; text-transform: uppercase; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .body { margin-top: 0.2rem; color: var(--paprel-color-muted, #5a5a54); font-size: 0.875rem; }
      .tag { display: inline-flex; padding: 0.05rem 0.45rem; border-radius: 6px; font-size: 0.75rem; color: var(--paprel-color-muted, #5a5a54); background: var(--paprel-color-surface-muted, #f4f4f0); border: 1px solid var(--paprel-color-border-subtle, #ececE6); }
      .source { color: var(--_pos); }
      .source.review { color: var(--_review); }
      .mid { display: flex; align-items: center; justify-content: center; padding: 0.5rem; background: var(--paprel-color-surface-muted, #f7f7f4); }
      .mid.ready { background: var(--_pos-tint); }
      .mid button.go { background: var(--_pos-solid); }
      .mid button.go:hover:not(:disabled) { background: var(--_pos); }
      .mid button.review { color: var(--_review); border-color: color-mix(in srgb, var(--_review) 45%, transparent); }
      .mid .icon-btn { background: transparent; border: none; font-size: 1.15rem; color: var(--paprel-color-muted, #5a5a54); cursor: pointer; padding: 0.4rem 0.6rem; }
      .link { background: none; border: none; padding: 0; color: var(--paprel-color-muted, #5a5a54); font: inherit; font-size: 0.875rem; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
      .actions { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; margin-top: 0.6rem; }
      .menu-wrap { position: relative; }
      .menu { position: absolute; z-index: 2; top: calc(100% + 4px); left: 0; min-width: 12rem; padding: 0.3rem; margin: 0; list-style: none; display: grid; gap: 0;
        background: var(--paprel-color-surface, #fff); border: 1px solid var(--paprel-color-border, #e5e5df); border-radius: var(--paprel-radius-sm, 8px); box-shadow: var(--paprel-shadow-sm, 0 8px 24px rgb(0 0 0 / 12%)); }
      .menu button { width: 100%; text-align: left; border: none; background: none; padding: 0.45rem 0.6rem; border-radius: 6px; font-size: 0.875rem; }
      .menu button:hover, .menu button:focus-visible { background: var(--paprel-color-surface-muted, #f7f7f4); }
      .done { display: flex; align-items: center; gap: 0.6rem; padding: 0.6rem 1rem; border: 1px solid var(--paprel-color-border, #e5e5df); border-radius: var(--paprel-radius, 10px); background: var(--paprel-color-surface-muted, #f7f7f4); font-size: 0.875rem; }
      .done .text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .done .check { color: var(--_pos); }
      .empty { padding: 2rem 1rem; text-align: center; color: var(--paprel-color-muted, #5a5a54); }
      @media (max-width: 720px) {
        .pair { grid-template-columns: minmax(0, 1fr); }
        .l2 { flex-wrap: wrap; column-gap: 0.75rem; row-gap: 0; }
        .l2 > span { white-space: normal; }
        .mid { order: 3; justify-content: flex-end; border-radius: 0 0 var(--paprel-radius, 10px) var(--paprel-radius, 10px); }
      }
    `,
  ];

  @property({ attribute: false }) rows: BankingTransaction[] = [];
  @property({ type: String }) currency = "";
  /** Lines reconciled on this page, by id: they fold to one line with Undo. */
  @property({ attribute: false }) done: Record<string, PairDone> = {};
  @property({ type: String, attribute: "busy-id" }) busyId = "";
  /** Set while bank rules run: the proposals shown may no longer be what Core would reconcile. */
  @property({ type: Boolean }) hold = false;
  @state() private menuFor = "";

  private offLocaleChange?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this.offLocaleChange = onEmbedLocaleChange(() => this.requestUpdate());
  }

  disconnectedCallback(): void {
    this.offLocaleChange?.();
    super.disconnectedCallback();
  }

  private emit(name: string, detail: Record<string, unknown>): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  private money(value: unknown, currency?: string | null): string {
    return formatMoney(value, currency || this.currency || undefined, getEmbedI18n().locale);
  }

  private signed(row: BankingTransaction, value: unknown): number {
    const abs = Math.abs(Number(value ?? 0));
    return row.transaction_type === "withdrawal" ? -abs : abs;
  }

  private lineFigure(row: BankingTransaction): string {
    return this.money(this.signed(row, row.available_balance ?? row.amount), row.currency);
  }

  private recordType(type: string | null | undefined): string {
    const key = type ? RECORD_KEYS[type] : undefined;
    return key ? getEmbedI18n().t(key) : type ?? "";
  }

  private recordOf(proposal: PairProposal, row: BankingTransaction): RecordView {
    const c: TransactionMatch | null = proposal.candidate;
    if (c) {
      return {
        type: String(c.entity ?? ""),
        number: (c.doc_number ?? c.doc_description ?? null) as string | null,
        contact: (c.doc_people_name as string | undefined) ?? proposal.suggestion?.party_name ?? null,
        date: (c.doc_date ?? c.date ?? null) as string | null,
        amount: this.money(this.signed(row, c.doc_amount ?? c.amount), c.doc_currency),
      };
    }
    const s = proposal.suggestion!;
    return {
      type: s.record_type,
      number: s.number ?? null,
      contact: s.party_name ?? null,
      date: null,
      amount: this.money(this.signed(row, s.record_amount ?? s.amount), s.record_currency),
    };
  }

  private sourceLabel(proposal: PairProposal): string {
    const i18n = getEmbedI18n();
    if (proposal.ruleName) return i18n.t("pairRule", { name: proposal.ruleName });
    return proposal.kind === "ready" || proposal.tier === "high" ? i18n.t("pairStrong") : i18n.t("pairPossible");
  }

  /** What the reader checks first on a proposal to review: do the amounts agree? */
  private evidence(proposal: PairProposal, row: BankingTransaction): string {
    const i18n = getEmbedI18n();
    const d = proposal.delta;
    if (d?.direction === "exact") return i18n.t("pairExact");
    if (d) return i18n.t(d.direction === "over" ? "pairRecordOver" : "pairRecordUnder", { amount: this.money(d.amount, row.currency) });
    const currency = proposal.candidate?.doc_currency ?? proposal.suggestion?.record_currency;
    if (currency && currency !== row.currency) return i18n.t("pairConverted", { currency });
    return i18n.t("pairCheckAmount");
  }

  private otherLink(row: BankingTransaction, others: number) {
    const i18n = getEmbedI18n();
    const label = others === 0
      ? i18n.t("pairFindMatch")
      : others === 1 ? i18n.t("pairNotThisOneOne") : i18n.t("pairNotThisOneMany", { count: others });
    return html`<button type="button" class="link" @click=${() => this.emit("pair-find", { row })}>${label}</button>`;
  }

  private renderMid(row: BankingTransaction, proposal: PairProposal) {
    const i18n = getEmbedI18n();
    const busy = this.busyId === row.id;
    if (proposal.kind === "ready") {
      return html`<div class="mid ready"><button type="button" class="primary go" ?disabled=${busy || this.hold}
        title=${this.hold ? i18n.t("pairHeld") : [i18n.t("pairExact"), this.sourceLabel(proposal)].join(" · ")}
        @click=${() => !this.hold && this.emit("pair-reconcile", { row, proposal })}>✓ ${i18n.t("pairReconcile")}</button></div>`;
    }
    if (proposal.kind === "review") {
      const why = this.evidence(proposal, row);
      return html`<div class="mid"><button type="button" class="secondary review" ?disabled=${busy} title=${why} aria-label=${`${i18n.t("pairReview")}. ${why}`}
        @click=${() => this.emit("pair-review", { row, proposal })}>${i18n.t("pairReview")}</button></div>`;
    }
    if (proposal.kind === "held") {
      return html`<div class="mid"><button type="button" class="secondary review" @click=${() => this.emit("pair-find", { row })}>${i18n.t("pairChoose")}</button></div>`;
    }
    if (proposal.kind === "none") {
      return html`<div class="mid"><button type="button" class="icon-btn" aria-label=${i18n.t("pairFindMatch")} title=${i18n.t("pairFindMatch")}
        @click=${() => this.emit("pair-find", { row })}>→</button></div>`;
    }
    return html`<div class="mid"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" role="img" aria-label=${i18n.t("pairLateOpen")}><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path></svg></div>`;
  }

  private renderCreate(row: BankingTransaction) {
    const i18n = getEmbedI18n();
    const open = this.menuFor === row.id;
    return html`<span class="menu-wrap" @focusout=${(e: FocusEvent) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) this.menuFor = "";
      }}>
      <button type="button" class="secondary" aria-haspopup="menu" aria-expanded=${open ? "true" : "false"}
        @click=${() => (this.menuFor = open ? "" : row.id)}>+ ${i18n.t("pairCreate")} ▾</button>
      ${open
        ? html`<ul class="menu" role="menu">${createOptions(row).map(
            (option) => html`<li><button type="button" role="menuitem" @click=${() => {
              this.menuFor = "";
              this.emit("pair-create", { row, recordType: option });
            }}>${i18n.t(CREATE_KEYS[option]!)}</button></li>`,
          )}</ul>`
        : nothing}
    </span>`;
  }

  private renderBooks(row: BankingTransaction, proposal: PairProposal) {
    const i18n = getEmbedI18n();
    const locale = i18n.locale;
    if (proposal.kind === "ready" || proposal.kind === "review") {
      const record = this.recordOf(proposal, row);
      return html`<div class="side">
        <div class="l1">
          <span class="title"><span>${record.number || this.recordType(record.type)}</span>
            ${record.number ? html`<span class="tag">${this.recordType(record.type)}</span>` : nothing}</span>
          <span class="figure">${record.amount}</span>
        </div>
        <div class="l2">
          <span>${[record.date && formatShortDate(record.date, locale), record.contact].filter(Boolean).join(" · ")}</span>
          <span class="source ${proposal.kind === "review" ? "review" : ""}">${this.sourceLabel(proposal)}</span>
        </div>
        <div class="body">${this.otherLink(row, proposal.others)}</div>
      </div>`;
    }
    if (proposal.kind === "held") {
      return html`<div class="side">
        <div class="l1"><span class="title">${i18n.t("pairHeldTitle")}</span></div>
        ${proposal.ruleName ? html`<div class="l2"><span class="source review">${i18n.t("pairRule", { name: proposal.ruleName })}</span></div>` : nothing}
        <div class="body">${i18n.t("pairHeldBody")}</div>
      </div>`;
    }
    if (proposal.kind === "none") {
      const others = proposal.others;
      return html`<div class="side">
        <div class="l1"><span class="title">${others ? i18n.t("pairNoConfident") : i18n.t("pairNoRecordYet")}</span></div>
        <div class="body">${others === 0
          ? i18n.t("pairNoRecordBody")
          : others === 1 ? i18n.t("pairNoConfidentBodyOne") : i18n.t("pairNoConfidentBodyMany", { count: others })}</div>
        <div class="actions">
          ${this.renderCreate(row)}
          <button type="button" class="link" @click=${() => this.emit("pair-find", { row })}>
            ${others ? i18n.t("pairSeeAll", { count: others }) : i18n.t("pairFindMatch")}</button>
        </div>
      </div>`;
    }
    return html`<div class="side">
      <div class="body">${i18n.t("pairLateBody")}</div>
      <div class="actions"><button type="button" class="link" @click=${() => this.emit("pair-open-period", { row })}>${i18n.t("pairLateOpen")}</button></div>
    </div>`;
  }

  private renderBank(row: BankingTransaction) {
    const i18n = getEmbedI18n();
    const withdrawal = row.transaction_type === "withdrawal";
    const ref = row.reference || row.transaction_identifier;
    return html`<div class="side">
      <div class="l1">
        <span class="title" title=${row.description ?? ""}>${row.payee || row.description || "—"}</span>
        <span class="figure ${withdrawal ? "" : "in"}">${this.lineFigure(row)}</span>
      </div>
      <div class="l2">
        <span>${formatShortDate(row.date, i18n.locale)} · ${withdrawal ? i18n.t("txnWithdrawals") : i18n.t("txnDeposits")}</span>
        ${ref ? html`<span>${i18n.t("pairRef", { ref })}</span>` : nothing}
      </div>
      ${row.payee && row.description ? html`<div class="desc">${row.description}</div>` : nothing}
    </div>`;
  }

  render() {
    const i18n = getEmbedI18n();
    if (!this.rows.length) return html`<div class="empty">${i18n.t("pairEmpty")}</div>`;
    return html`<ul>
      ${this.rows.map((row) => {
        const done = this.done[row.id];
        if (done) {
          return html`<li><div class="done" role="status">
            <span class="check" aria-hidden="true">✓</span>
            <span class="text"><span class=${row.transaction_type === "withdrawal" ? "" : "in"}>${this.lineFigure(row)}</span>
              · ${row.description ?? ""} · ${i18n.t("pairReconciledWith", { record: done.label })}</span>
            ${done.undoable
              ? html`<button type="button" class="secondary" ?disabled=${this.busyId === row.id}
                  @click=${() => this.emit("pair-undo", { row })}>${i18n.t("pairUndo")}</button>`
              : nothing}
          </div></li>`;
        }
        const proposal = pairProposal(row);
        return html`<li><div class="pair">
          ${this.renderBank(row)}${this.renderMid(row, proposal)}${this.renderBooks(row, proposal)}
        </div></li>`;
      })}
    </ul>`;
  }

  /** The record a proposal names, as the folded row and the host see it ("Invoice IN1012"). */
  static recordLabel(proposal: PairProposal): string {
    const i18n = getEmbedI18n();
    const type = String(proposal.candidate?.entity ?? proposal.suggestion?.record_type ?? "");
    const key = RECORD_KEYS[type];
    const name = key ? i18n.t(key) : type;
    const number = proposal.candidate?.doc_number ?? proposal.suggestion?.number ?? "";
    return [name, number].filter(Boolean).join(" ");
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "paprel-bank-line-pairs": PaprelBankLinePairs;
  }
}
