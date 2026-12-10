import { css, html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type {
  BlockerBankLine,
  LineBlocker,
  ReconciliationJournalLine,
  SignOffFigures,
  StatementReconciliationSummary,
} from "../types.js";
import { getEmbedClient, getEmbedI18n } from "../context.js";
import { onEmbedLocaleChange } from "../locale-listener.js";
import { formatMoney, formatShortDate } from "../lib/money-format.js";
import { adjustedStatementBalance, bridgeGap } from "../lib/statement.js";
import sharedStyles from "@paprel/embed-ui/styles.css?inline";
import { dispatchPaprelOperationSuccess, PaprelApiError } from "@paprel/embed-core";

const PREVIEW_ROWS = 5;
// reconcile-suggested takes at most 50 lines per call.
const CONFIRM_BATCH = 50;

/**
 * One statement reconciliation: the figures, what is left before the period can be completed,
 * and the bank-to-books check. Completing signs the period off; voiding reopens it.
 */
@customElement("paprel-reconciliation-detail")
export class PaprelReconciliationDetail extends LitElement {
  static styles = [
    css`${unsafeCSS(sharedStyles)}`,
    css`
      :host { --_pos: var(--paprel-color-positive, #286749); --_pos-tint: var(--paprel-color-positive-tint, #f0f5f2); --_muted: var(--paprel-color-muted, #5a5a54); }
      header { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; margin-bottom: 1rem; }
      header h2 { margin: 0; font-size: 1.125rem; font-weight: 650; }
      .pill { display: inline-flex; padding: 0.1rem 0.5rem; border-radius: 999px; font-size: 0.75rem; font-weight: 600;
        background: var(--paprel-color-surface-muted, #f4f4f0); color: var(--_muted); border: 1px solid var(--paprel-color-border, #e5e5df); }
      .pill.completed { background: var(--_pos-tint); color: var(--_pos); border-color: color-mix(in srgb, var(--_pos) 30%, transparent); }
      .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: 0;
        border: 1px solid var(--paprel-color-border, #e5e5df); border-radius: var(--paprel-radius, 10px); margin-bottom: 1.25rem; }
      .figure { padding: 0.75rem 1rem; display: grid; gap: 0.15rem; }
      .figure + .figure { border-left: 1px solid var(--paprel-color-border, #e5e5df); }
      .label { font-size: 0.75rem; color: var(--_muted); }
      .value { font-size: 1.05rem; font-weight: 600; font-variant-numeric: tabular-nums; }
      .value.ok { color: var(--_pos); }
      .sub { font-size: 0.75rem; color: var(--_muted); }
      section { margin-bottom: 1.25rem; }
      h3 { margin: 0 0 0.6rem; font-size: 0.9375rem; font-weight: 650; }
      ol.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
      .step { border: 1px solid var(--paprel-color-border, #e5e5df); border-radius: var(--paprel-radius, 10px); padding: 0.75rem 1rem; }
      .step.done { background: var(--paprel-color-surface-muted, #f7f7f4); }
      .step-head { display: flex; align-items: baseline; gap: 0.6rem; flex-wrap: wrap; }
      .step-no { font-size: 0.75rem; color: var(--_muted); min-width: 3.25rem; }
      .step-title { font-weight: 600; flex: 1; }
      .step-count { font-variant-numeric: tabular-nums; color: var(--_muted); }
      .done .step-count { color: var(--_pos); }
      .step p { margin: 0.35rem 0 0; font-size: 0.875rem; color: var(--_muted); }
      .rows { list-style: none; margin: 0.5rem 0 0; padding: 0; font-size: 0.875rem; }
      .rows li { display: flex; gap: 0.75rem; padding: 0.3rem 0; border-top: 1px solid var(--paprel-color-border-subtle, #efefe9); }
      .rows .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rows .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
      .rows .date { color: var(--_muted); white-space: nowrap; }
      .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-top: 0.6rem; }
      .blocked { margin: 0.4rem 0 0; font-size: 0.875rem; color: var(--paprel-color-text, #1c1c18); }
      .confirm { margin-top: 0.6rem; padding: 0.75rem 1rem; border-radius: var(--paprel-radius-sm, 8px); background: var(--paprel-color-surface-muted, #f7f7f4); font-size: 0.875rem; }
      .confirm textarea { width: 100%; min-height: 4rem; margin-top: 0.4rem; box-sizing: border-box; font: inherit; }
      dl.bridge { margin: 0; display: grid; border: 1px solid var(--paprel-color-border, #e5e5df); border-radius: var(--paprel-radius, 10px); }
      dl.bridge > div { display: flex; justify-content: space-between; gap: 1rem; padding: 0.5rem 1rem; font-size: 0.875rem; }
      dl.bridge > div + div { border-top: 1px solid var(--paprel-color-border-subtle, #efefe9); }
      dl.bridge dt { color: var(--paprel-color-text, #1c1c18); }
      dl.bridge dt .sub { margin-left: 0.35rem; }
      dl.bridge dd { margin: 0; font-variant-numeric: tabular-nums; white-space: nowrap; }
      dl.bridge .subtotal, dl.bridge .total { font-weight: 600; }
      dl.bridge .total .ok { color: var(--_pos); }
      .note { font-size: 0.875rem; color: var(--_muted); margin: 0.5rem 0 0; }
      .link { background: none; border: none; padding: 0; font: inherit; font-size: 0.875rem; color: var(--_muted); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
    `,
  ];

  @property({ type: String, attribute: "reconciliation-id" }) reconciliationId = "";
  /** Fallback currency for amounts; the summary's own currency wins. */
  @property({ type: String }) currency = "";
  @property({ type: Boolean, attribute: "show-actions" }) showActions = true;
  @state() private loading = true;
  @state() private acting = false;
  @state() private error = "";
  @state() private actionError = "";
  @state() private summary: StatementReconciliationSummary | null = null;
  @state() private confirming: "" | "complete" | "void" = "";
  @state() private voidNote = "";

  private offLocaleChange?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this.offLocaleChange = onEmbedLocaleChange(() => this.requestUpdate());
    // The first update loads; this only covers re-attaching an element that already rendered.
    if (this.hasUpdated && this.reconciliationId) void this.load();
  }

  disconnectedCallback(): void {
    this.offLocaleChange?.();
    super.disconnectedCallback();
  }

  willUpdate(changed: Map<string, unknown>): void {
    // Cleared before render: a confirmation opened on one statement must never show on the next.
    if (!changed.has("reconciliationId") || changed.get("reconciliationId") === undefined) return;
    this.summary = null;
    this.confirming = "";
    this.voidNote = "";
    this.actionError = "";
  }

  updated(changed: Map<string, unknown>): void {
    if (changed.has("reconciliationId") && this.reconciliationId) void this.load();
  }

  async refresh(): Promise<void> {
    if (this.reconciliationId) await this.load();
  }

  private async load(): Promise<void> {
    const id = this.reconciliationId;
    this.loading = !this.summary;
    this.error = "";
    try {
      const summary = await getEmbedClient().reconciliations.summary(id);
      // A slower answer for a statement no longer shown is dropped.
      if (id !== this.reconciliationId) return;
      this.summary = summary;
      // A refresh can make an open confirmation ineligible (a hard lock, a void elsewhere); close it so
      // the reason shows instead of a button that does nothing.
      if (this.confirming === "complete" && (summary.status !== "draft" || !this.canComplete(summary))) this.confirming = "";
      if (this.confirming === "void" && summary.status !== "completed") this.confirming = "";
    } catch (err) {
      if (id !== this.reconciliationId) return;
      this.error = err instanceof Error ? err.message : String(err);
      this.summary = null;
    } finally {
      if (id === this.reconciliationId) this.loading = false;
    }
  }

  /** The statement on screen, or "" while another is loading: actions only ever target what is shown. */
  private shownId(): string {
    const id = this.summary?.reconciliation_id ?? "";
    return id && id === this.reconciliationId ? id : "";
  }

  private money(value: unknown): string {
    return formatMoney(value ?? 0, this.summary?.currency || this.currency || undefined, getEmbedI18n().locale);
  }

  private date(value: unknown): string {
    return formatShortDate(value, getEmbedI18n().locale);
  }

  private emit(name: string, detail: Record<string, unknown> = {}): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  /** Core puts the error code in `message`; `code` can be the bare HTTP status. */
  private errorCode(err: unknown): string {
    if (err instanceof PaprelApiError) return /^[A-Z][A-Z0-9_]+$/.test(err.message) ? err.message : String(err.code);
    return err instanceof Error ? err.message : "ERROR";
  }

  // The queue opens on this statement's dates, as the web app does.
  private openQueue(matchStatus?: string): void {
    const s = this.summary;
    const dateRange = s?.start_date && s?.end_date ? `${s.start_date},${s.end_date}` : undefined;
    this.emit("reconciliation-open-queue", { reconciliationId: this.shownId(), matchStatus, dateRange });
  }

  /** Core's can_complete ignores the period lock; a hard lock must be released first. */
  private canComplete(s: StatementReconciliationSummary): boolean {
    return Boolean(s.can_complete) && s.period_lock?.level !== "HARD";
  }

  private async confirmProposed(): Promise<void> {
    const statementId = this.shownId();
    const ids = this.summary?.blockers.proposed_matches?.ids ?? [];
    if (!statementId || !ids.length || this.acting) return;
    const i18n = getEmbedI18n();
    this.acting = true;
    this.actionError = "";
    let accepted = 0;
    let failed = 0;
    let reason = "";
    try {
      for (let at = 0; at < ids.length; at += CONFIRM_BATCH) {
        const { results } = await getEmbedClient().transactions.reconcileSuggested(ids.slice(at, at + CONFIRM_BATCH));
        for (const result of results) {
          if (result.error_code) {
            failed += 1;
            reason ||= result.error_code;
          } else accepted += 1;
        }
      }
    } catch (err) {
      reason ||= this.errorCode(err);
      failed = ids.length - accepted;
    } finally {
      this.acting = false;
    }
    if (failed) this.actionError = i18n.t("stmtConfirmedSome", { accepted, failed, reason });
    if (accepted) {
      dispatchPaprelOperationSuccess(this, {
        source: { component: this.localName },
        action: "transaction.reconciled",
        message: i18n.t("stmtConfirmedCount", { count: accepted }),
        resource: { type: "reconciliation", id: statementId },
      });
    }
    if (statementId === this.reconciliationId) await this.load();
  }

  private async complete(): Promise<void> {
    const statementId = this.shownId();
    if (!statementId || this.summary?.status !== "draft" || !this.canComplete(this.summary) || this.acting) return;
    const i18n = getEmbedI18n();
    this.acting = true;
    this.actionError = "";
    try {
      await getEmbedClient().reconciliations.complete(statementId);
      this.confirming = "";
      dispatchPaprelOperationSuccess(this, {
        source: { component: this.localName },
        action: "reconciliation.completed",
        message: i18n.t("stmtCompleted"),
        resource: { type: "reconciliation", id: statementId },
      });
      this.emit("reconciliation-finalized", { reconciliationId: statementId });
    } catch (err) {
      // Something changed since the summary was read; the reload shows what is now in the way.
      const code = this.errorCode(err);
      this.actionError =
        code === "ERR_GOV_SOFT_LOCK_ACTIVE"
          ? i18n.t("stmtSoftLockRefused")
          : i18n.t("stmtCompleteFailed", { code });
    } finally {
      this.acting = false;
    }
    if (statementId === this.reconciliationId) await this.load();
  }

  private async voidIt(): Promise<void> {
    const statementId = this.shownId();
    if (!statementId || this.summary?.status !== "completed" || this.acting) return;
    const i18n = getEmbedI18n();
    this.acting = true;
    this.actionError = "";
    try {
      await getEmbedClient().reconciliations.void(statementId, { note: this.voidNote.trim() || undefined });
      this.confirming = "";
      this.voidNote = "";
      dispatchPaprelOperationSuccess(this, {
        source: { component: this.localName },
        action: "reconciliation.voided",
        message: i18n.t("stmtVoided"),
        resource: { type: "reconciliation", id: statementId },
      });
      this.emit("reconciliation-voided", { reconciliationId: statementId });
    } catch (err) {
      this.actionError = i18n.t("stmtVoidFailed", { code: this.errorCode(err) });
    } finally {
      this.acting = false;
    }
    if (statementId === this.reconciliationId) await this.load();
  }

  private statusLabel(status: string): string {
    const i18n = getEmbedI18n();
    if (status === "completed") return i18n.t("reconCompleted");
    if (status === "voided") return i18n.t("voided");
    if (status === "draft") return i18n.t("draft");
    return status;
  }

  private renderFigures(s: StatementReconciliationSummary) {
    const i18n = getEmbedI18n();
    const openingSource = s.opening_balance_source === "previous_reconciliation"
      ? i18n.t("stmtOpeningFromPrevious")
      : s.opening_balance_source ? i18n.t("stmtOpeningEntered") : "";
    const closingSource = s.closing_balance_source === "bank_feed"
      ? i18n.t("stmtClosingFromFeed")
      : s.closing_balance_source === "entered" ? i18n.t("stmtClosingEntered") : "";
    const zero = Number(s.difference) === 0;
    return html`<div class="figures">
      <div class="figure"><span class="label">${i18n.t("openingBalance")}</span><span class="value">${this.money(s.opening_balance)}</span>
        ${openingSource ? html`<span class="sub">${openingSource}</span>` : nothing}</div>
      <div class="figure"><span class="label">${i18n.t("stmtReconciledMovement")}</span><span class="value">${this.money(s.reconciled_movement)}</span></div>
      <div class="figure"><span class="label">${i18n.t("stmtStatementBalance")}</span><span class="value">${this.money(s.statement_balance)}</span>
        ${closingSource ? html`<span class="sub">${closingSource}</span>` : nothing}</div>
      <div class="figure"><span class="label">${i18n.t("difference")}</span><span class="value ${zero ? "ok" : ""}">${zero ? "✓ " : ""}${this.money(s.difference)}</span></div>
    </div>`;
  }

  private bankRows(block: LineBlocker<BlockerBankLine> | undefined, withProposal = false) {
    const items = block?.items.slice(0, PREVIEW_ROWS) ?? [];
    if (!items.length) return nothing;
    const i18n = getEmbedI18n();
    const more = (block?.count ?? 0) - items.length;
    return html`<ul class="rows">
      ${items.map((line) => {
        const proposed = withProposal && line.proposed
          ? [line.proposed.number, line.proposed.rule_name && i18n.t("pairRule", { name: line.proposed.rule_name })].filter(Boolean).join(" · ")
          : "";
        return html`<li><span class="date">${this.date(line.date)}</span>
          <span class="grow">${line.description ?? line.reference ?? ""}${proposed ? html` → ${proposed}` : nothing}</span>
          <span class="num">${this.money(line.open_amount)}</span></li>`;
      })}
      ${more > 0 ? html`<li><span class="grow">${i18n.t("stmtMore", { count: more })}</span></li>` : nothing}
    </ul>`;
  }

  private journalRows(block: LineBlocker<ReconciliationJournalLine>) {
    const items = block.items.slice(0, PREVIEW_ROWS);
    const more = block.count - items.length;
    return html`<ul class="rows">
      ${items.map((line) => html`<li><span class="date">${this.date(line.date)}</span>
        <span class="grow">${line.identifier}${line.description ? ` · ${line.description}` : ""}</span>
        <span class="num">${this.money(Number(line.debit) - Number(line.credit))}</span></li>`)}
      ${more > 0 ? html`<li><span class="grow">${getEmbedI18n().t("stmtMore", { count: more })}</span></li>` : nothing}
    </ul>`;
  }

  /** Why Complete is not available yet, beyond the open lines the steps already show. */
  private blockedReasons(s: StatementReconciliationSummary): string[] {
    const i18n = getEmbedI18n();
    const reasons: string[] = [];
    const lock = s.period_lock;
    if (lock) {
      // A soft lock can be bypassed by users with that permission; only a hard one must be released.
      const label = lock.label || lock.identifier;
      reasons.push(i18n.t(lock.level === "HARD" ? "stmtPeriodLocked" : "stmtPeriodSoftLocked", { label }));
    }
    if (Number(s.difference) !== 0) reasons.push(i18n.t("stmtStatementDifference", { amount: this.money(s.difference) }));
    const bridge = s.bank_to_books;
    if (bridge && Number(bridge.opening_difference) !== 0) reasons.push(i18n.t("stmtOpeningDifference", { amount: this.money(bridge.opening_difference) }));
    else if (bridge && Number(bridge.unexplained_difference) !== 0) reasons.push(i18n.t("stmtBankBooksDiffer", { amount: this.money(bridge.unexplained_difference) }));
    return reasons;
  }

  private renderSteps(s: StatementReconciliationSummary) {
    const i18n = getEmbedI18n();
    const proposed = s.blockers.proposed_matches;
    const needs = s.blockers.needs_record;
    // Older summaries carry only the total; then every open line is treated as needing a hand.
    const needsCount = needs?.count ?? (proposed ? 0 : s.blockers.unreconciled_transactions.count);
    const postings = s.blockers.ledger_only_lines;
    const proposedCount = proposed?.count ?? 0;
    // Core lists a capped number of ids; the button confirms only those.
    const confirmable = proposed?.ids?.length ?? 0;
    const canComplete = this.canComplete(s);
    const reasons = this.blockedReasons(s);
    const canAct = this.showActions;

    return html`<section>
      <h3>${i18n.t("stmtToFinish")}</h3>
      <ol class="steps">
        <li class="step ${proposedCount ? "" : "done"}">
          <div class="step-head"><span class="step-no">${i18n.t("stmtStep", { n: 1 })}</span>
            <span class="step-title">${i18n.t("stmtStepConfirm")}</span>
            <span class="step-count">${proposedCount ? proposedCount : "✓"}</span></div>
          ${proposedCount
            ? html`${this.bankRows(proposed, true)}
              ${canAct ? html`<div class="actions">
                ${confirmable
                  ? html`<button type="button" class="primary" ?disabled=${this.acting} @click=${() => this.confirmProposed()}>${confirmable < proposedCount
                      ? i18n.t("stmtConfirmSome", { count: confirmable, total: proposedCount })
                      : i18n.t("stmtConfirmAll", { count: proposedCount })}</button>`
                  : nothing}
                <button type="button" class="link" @click=${() => this.openQueue("ready")}>${i18n.t("stmtReviewInQueue")}</button>
              </div>` : nothing}`
            : nothing}
        </li>
        <li class="step ${needsCount ? "" : "done"}">
          <div class="step-head"><span class="step-no">${i18n.t("stmtStep", { n: 2 })}</span>
            <span class="step-title">${i18n.t("stmtStepQueue")}</span>
            <span class="step-count">${needsCount ? needsCount : "✓"}</span></div>
          ${needsCount
            ? html`<p>${i18n.t("stmtQueueHint")}</p>${this.bankRows(needs ?? s.blockers.unreconciled_transactions)}
              ${canAct ? html`<div class="actions"><button type="button" class="secondary" @click=${() => this.openQueue()}>${i18n.t("stmtOpenQueue")}</button></div>` : nothing}`
            : nothing}
          ${postings.count
            ? html`<p><strong>${i18n.t("stmtPostingsTitle", { count: postings.count })}</strong> ${i18n.t("stmtPostingsHint")}</p>${this.journalRows(postings)}`
            : nothing}
        </li>
        <li class="step">
          <div class="step-head"><span class="step-no">${i18n.t("stmtStep", { n: 3 })}</span>
            <span class="step-title">${canComplete ? i18n.t("stmtReady") : i18n.t("stmtStepComplete")}</span></div>
          ${canComplete || s.can_complete ? nothing : html`<p>${i18n.t("stmtCompleteHint")}</p>`}
          ${reasons.map((reason) => html`<p class="blocked">${reason}</p>`)}
          ${canAct && canComplete && this.confirming !== "complete"
            ? html`<div class="actions"><button type="button" class="primary" ?disabled=${this.acting} @click=${() => (this.confirming = "complete")}>${i18n.t("stmtComplete")}</button></div>`
            : nothing}
          ${this.confirming === "complete"
            ? html`<div class="confirm" role="alertdialog" aria-label=${i18n.t("stmtComplete")}>
                ${i18n.t("stmtCompleteConfirm")}
                <div class="actions">
                  <button type="button" class="primary" ?disabled=${this.acting} @click=${() => this.complete()}>${i18n.t("stmtComplete")}</button>
                  <button type="button" class="secondary" ?disabled=${this.acting} @click=${() => (this.confirming = "")}>${i18n.t("cancel")}</button>
                </div>
              </div>`
            : nothing}
        </li>
      </ol>
      ${s.carried_forward.count
        ? html`<p class="note">${i18n.t("stmtCarriedForward", { count: s.carried_forward.count, amount: this.money(s.carried_forward.total) })}</p>`
        : nothing}
    </section>`;
  }

  private renderBridge(s: StatementReconciliationSummary, figures: SignOffFigures) {
    const i18n = getEmbedI18n();
    const count = (n: number) => (n ? html`<span class="sub">(${n})</span>` : nothing);
    const gap = bridgeGap(figures, s.currency || this.currency);
    const agrees = gap === 0;
    return html`<section>
      <h3>${i18n.t("stmtBankToBooks")}</h3>
      <dl class="bridge">
        <div><dt>${i18n.t("stmtStatementBalance")}</dt><dd>${this.money(s.statement_balance)}</dd></div>
        <div><dt>${i18n.t("stmtAddReceipts")}${count(figures.book_receipts_not_on_statement.count)}</dt>
          <dd>${this.money(figures.book_receipts_not_on_statement.total)}</dd></div>
        <div><dt>${i18n.t("stmtLessPayments")}${count(figures.book_payments_not_on_statement.count)}</dt>
          <dd>${this.money(-Math.abs(Number(figures.book_payments_not_on_statement.total)))}</dd></div>
        <div><dt>${i18n.t("stmtBankNotInBooks")}${count(figures.bank_lines_not_in_books.count)}</dt>
          <dd>${this.money(-Number(figures.bank_lines_not_in_books.total))}</dd></div>
        <div class="subtotal"><dt>${i18n.t("stmtAdjusted")}</dt><dd>${this.money(adjustedStatementBalance(s.statement_balance, figures, s.currency || this.currency))}</dd></div>
        <div><dt>${i18n.t("stmtBookBalance")}</dt><dd>${this.money(figures.book_balance)}</dd></div>
        <div class="total"><dt>${i18n.t("stmtUnexplained")}</dt>
          <dd><span class=${agrees ? "ok" : ""}>${agrees ? `✓ ${i18n.t("stmtAgrees")}` : this.money(gap)}</span></dd></div>
      </dl>
    </section>`;
  }

  private renderSignOff(s: StatementReconciliationSummary) {
    const i18n = getEmbedI18n();
    const by = s.sign_off?.completed_by?.name;
    return html`<section>
      <h3>${i18n.t("stmtSignedOff")}</h3>
      <p class="note">${by ? i18n.t("stmtCompletedBy", { name: by }) : nothing}
        ${s.completion_path === "legacy" ? i18n.t("stmtLegacyCompleted") : i18n.t("stmtLockedNote")}</p>
      ${s.arrived_after_sign_off.count
        ? html`<p class="blocked">${i18n.t("stmtArrivedAfter", { count: s.arrived_after_sign_off.count, amount: this.money(s.arrived_after_sign_off.total) })}</p>`
        : nothing}
      ${this.showActions && this.confirming !== "void"
        ? html`<div class="actions"><button type="button" class="secondary" ?disabled=${this.acting} @click=${() => (this.confirming = "void")}>${i18n.t("voidReconciliation")}</button></div>`
        : nothing}
      ${this.confirming === "void"
        ? html`<div class="confirm" role="alertdialog" aria-label=${i18n.t("voidReconciliation")}>
            <label>${i18n.t("stmtVoidHelp")}
              <textarea .value=${this.voidNote} @input=${(e: Event) => (this.voidNote = (e.target as HTMLTextAreaElement).value)}></textarea>
            </label>
            <div class="actions">
              <button type="button" class="primary" ?disabled=${this.acting} @click=${() => this.voidIt()}>${i18n.t("voidReconciliation")}</button>
              <button type="button" class="secondary" ?disabled=${this.acting} @click=${() => (this.confirming = "")}>${i18n.t("cancel")}</button>
            </div>
          </div>`
        : nothing}
    </section>`;
  }

  render() {
    const i18n = getEmbedI18n();
    if (!this.reconciliationId) return html`<div class="ledger-empty">${i18n.t("selectReconciliation")}</div>`;
    if (this.loading) return html`<div class="state-loading">${i18n.t("loadingReconciliation")}</div>`;
    if (this.error) return html`<div class="ledger-error">${this.error}</div>`;
    const s = this.summary;
    if (!s) return html`<div class="ledger-empty">${i18n.t("reconciliationNotFound")}</div>`;

    const figures = s.status === "completed" ? s.sign_off?.figures : s.bank_to_books;
    return html`
      <header>
        <h2>${this.date(s.start_date)} – ${this.date(s.end_date)}</h2>
        <span class="pill ${s.status}">${this.statusLabel(s.status)}</span>
      </header>
      ${this.renderFigures(s)}
      ${this.actionError ? html`<div class="ledger-error" role="alert">${this.actionError}</div>` : nothing}
      ${s.status === "draft" ? this.renderSteps(s) : nothing}
      ${s.status === "completed" ? this.renderSignOff(s) : nothing}
      ${figures && s.status !== "voided" ? this.renderBridge(s, figures) : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "paprel-reconciliation-detail": PaprelReconciliationDetail;
  }
}
