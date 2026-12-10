import { css, html, LitElement, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  formatJournalAmount,
  type BankingTransaction,
  type MatchStatus,
  type MatchStatusCounts,
  type TransactionInbox,
} from "../headless.js";
import { getEmbedClient, getEmbedI18n } from "../context.js";
import { onEmbedLocaleChange } from "../locale-listener.js";
import type { EmbedUiKey } from "../i18n/index.js";
import { lateLineReason, type PairProposal } from "../lib/bank-line-pair.js";
import { formatShortDate, signedDecimal } from "../lib/money-format.js";
import { PaprelBankLinePairs, type PairDone } from "./bank-line-pairs.js";
import sharedStyles from "@paprel/embed-ui/styles.css?inline";
import {
  dispatchPaprelCreateRecordRequested,
  dispatchPaprelOperationSuccess,
  dispatchPaprelResourceOpen,
  dispatchPaprelViewChange,
  PaprelApiError,
  type PaprelViewChangeReason,
} from "@paprel/embed-core";

const INBOX_VALUES: TransactionInbox[] = ["uncategorized", "categorized", "excluded"];

export type QueueLayout = "paired" | "lines";

const RULES_WATCH_MS = 3000;

type QueueFilter = "all" | MatchStatus;

const FILTER_KEYS: Record<QueueFilter, EmbedUiKey> = {
  all: "queueAll",
  ready: "queueReady",
  review: "queueReview",
  held: "queueHeld",
  none: "queueNone",
  late: "queueLate",
};

@customElement("paprel-transaction-inbox")
export class PaprelTransactionInbox extends LitElement {
  static styles = [
    css`${unsafeCSS(sharedStyles)}`,
    css`
      .inbox-tabs {
        display: flex;
        flex-wrap: wrap;
        gap: 0.35rem;
        margin-bottom: 0.75rem;
      }

      .inbox-tabs button {
        border: 1px solid var(--paprel-color-border, #e8e8e2);
        background: var(--paprel-color-surface, #fff);
        color: var(--paprel-color-text, #1c1c1a);
        border-radius: 999px;
        padding: 0.35rem 0.85rem;
        font-size: 0.8125rem;
        cursor: pointer;
      }

      .inbox-tabs button[aria-pressed="true"] {
        background: var(--paprel-color-primary-soft, #eef2ff);
        border-color: var(--paprel-color-primary, #4f46e5);
        color: var(--paprel-color-primary, #4f46e5);
        font-weight: 650;
      }

      .txn-table tbody tr {
        cursor: pointer;
      }

      .txn-table tbody tr:hover {
        background: var(--paprel-color-surface-muted, #f7f7f4);
      }

      .txn-table .col-date {
        width: 6.5rem;
        white-space: nowrap;
      }

      .txn-table .col-amount {
        text-align: right;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }

      .txn-type {
        display: inline-flex;
        padding: 0.1rem 0.45rem;
        border-radius: 999px;
        font-size: 0.75rem;
        font-weight: 600;
        text-transform: capitalize;
      }

      .txn-type {
        background: var(--paprel-color-surface-muted, #f4f4f0);
        color: var(--paprel-color-muted, #5a5a54);
      }

      .txn-type.deposit {
        color: var(--paprel-color-positive, #286749);
      }

      .queue-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-end;
        justify-content: space-between;
        gap: 0.75rem;
        border-bottom: 1px solid var(--paprel-color-border, #e5e5df);
        margin-bottom: 0.85rem;
      }

      .queue-tabs { display: flex; gap: 1.5rem; min-width: 0; max-width: 100%; overflow-x: auto; scrollbar-width: none; }
      .queue-tabs button {
        border: none;
        border-bottom: 2px solid transparent;
        border-radius: 0;
        background: none;
        padding: 0.4rem 0 0.55rem;
        color: var(--paprel-color-muted, #5a5a54);
        font-size: 0.9375rem;
        white-space: nowrap;
        cursor: pointer;
      }
      .queue-tabs button[aria-selected="true"] {
        color: var(--paprel-color-text, #1c1c18);
        border-bottom-color: var(--paprel-color-text, #1c1c18);
        font-weight: 600;
      }
      .queue-tabs .count { margin-left: 0.35rem; font-weight: 400; color: var(--paprel-color-muted, #5a5a54); }

      .queue-tools { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 0.5rem; padding-bottom: 0.45rem; }
      .segmented { flex: none; }
      .segmented { display: inline-flex; border: 1px solid var(--paprel-color-border, #e5e5df); border-radius: var(--paprel-radius-sm, 8px); overflow: hidden; }
      .segmented button { border: none; border-radius: 0; background: none; padding: 0.3rem 0.8rem; font-size: 0.875rem; }
      .segmented button[aria-pressed="true"] { background: var(--paprel-color-surface-muted, #f4f4f0); font-weight: 600; }
      .rules-note { font-size: 0.8125rem; color: var(--paprel-color-muted, #5a5a54); }
      .period-chip { display: inline-flex; align-items: center; gap: 8px; font-size: 0.8125rem; padding: 2px 4px 2px 10px; border: 1px solid var(--paprel-color-border, #e2ded6); border-radius: 999px; }
    `,
  ];

  @property({ type: String, attribute: "bank-account-id" }) bankAccountId = "";
  @property({ type: String }) inbox: TransactionInbox = "uncategorized";
  @property({ type: Number }) page = 1;
  @property({ type: Number, attribute: "page-size" }) pageSize = 25;
  @property({ type: String }) search = "";
  @property({ type: String }) currency = "";
  @property({ type: Boolean, attribute: "show-inbox-tabs" }) showInboxTabs = true;
  /** Layout of the To reconcile inbox: each line beside its proposed record, or the plain list. */
  @property({ type: String }) layout: QueueLayout = "paired";
  /** Match state filter of the paired queue. */
  @property({ type: String, attribute: "match-status" }) matchStatus: QueueFilter = "all";
  /** `start,end` (YYYY-MM-DD): limits the queue to a statement period. */
  @property({ type: String, attribute: "date-range" }) dateRange = "";
  @state() private matchCounts: MatchStatusCounts | null = null;
  @state() private done: Record<string, PairDone> = {};
  @state() private busyId = "";
  @state() private actionError = "";
  @state() private rulesNote = "";
  @state() private loading = true;
  @state() private error = "";
  @state() private rows: BankingTransaction[] = [];
  @state() private totalRecords = 0;
  @state() private searchDraft = "";

  private offLocaleChange?: () => void;
  private referenceDebounce?: ReturnType<typeof setTimeout>;

  async connectedCallback(): Promise<void> {
    super.connectedCallback();
    this.searchDraft = this.search;
    this.offLocaleChange = onEmbedLocaleChange(() => this.requestUpdate());
    // Detaching stops following a run; pick it up again so the rows refresh when it ends.
    if (this.rulesPending > 0) this.scheduleRuleCheck(0);
    if (this.rulesNextApplyAt) this.setNextApplyAt(this.rulesNextApplyAt);
    // The first update loads; this only covers re-attaching an element that already rendered.
    if (this.hasUpdated) await this.load();
  }

  disconnectedCallback(): void {
    this.offLocaleChange?.();
    if (this.referenceDebounce) clearTimeout(this.referenceDebounce);
    this.stopRulesWatch();
    super.disconnectedCallback();
  }

  /** The first update always loads, even when the host set none of the watched properties. */
  private mountLoaded = false;

  async updated(changed: Map<string, unknown>): Promise<void> {
    const first = !this.mountLoaded;
    this.mountLoaded = true;
    if (
      first ||
      changed.has("bankAccountId") ||
      changed.has("inbox") ||
      changed.has("page") ||
      changed.has("pageSize") ||
      changed.has("search") ||
      changed.has("currency") ||
      changed.has("layout") ||
      changed.has("matchStatus") ||
      changed.has("dateRange")
    ) {
      if (changed.has("search")) this.searchDraft = this.search;
      await this.load();
    }
  }

  async refresh(): Promise<void> {
    await this.load();
  }

  private inboxParams(): { posted?: boolean; excluded?: boolean } {
    if (this.inbox === "excluded") return { excluded: true };
    if (this.inbox === "categorized") return { posted: true, excluded: false };
    return { posted: false, excluded: false };
  }

  private paired(): boolean {
    return this.inbox === "uncategorized" && this.layout === "paired";
  }

  /** Each list request's number; only the latest may update the view. */
  private loadSeq = 0;

  /**
   * `inPlace` re-reads the page behind the rows on screen, as the web app does after a rule run:
   * no loading state, and rows reconciled here keep their place and their Undo.
   */
  private async load({ inPlace = false, drop = "" }: { inPlace?: boolean; drop?: string } = {}): Promise<void> {
    const seq = ++this.loadSeq;
    if (!inPlace) {
      this.loading = true;
      this.actionError = "";
    }
    this.error = "";
    try {
      const { posted, excluded } = this.inboxParams();
      const paired = this.paired();
      const result = await getEmbedClient().transactions.list({
        account: this.bankAccountId || undefined,
        posted,
        excluded,
        page: this.page,
        pageSize: this.pageSize,
        currency: this.currency || undefined,
        description: this.search.trim() || undefined,
        dateRange: this.dateRange || undefined,
        // Counts come from Core for the whole filtered list, not this page.
        matchCounts: paired || undefined,
        matchStatus: paired && this.matchStatus !== "all" ? this.matchStatus : undefined,
      });
      // An older request answering late would put back rows a rule run has replaced.
      if (seq !== this.loadSeq) return;
      this.rows = inPlace ? this.keepSettledRows(result.transactions, drop) : result.transactions;
      this.matchCounts = result.matchCounts ?? null;
      if (this.inbox === "uncategorized") void this.loadRulesStatus();
      if (!inPlace) this.done = {};
      this.totalRecords = result.totalRecords ?? result.transactions.length;
    } catch (err) {
      if (seq !== this.loadSeq) return;
      this.error = err instanceof Error ? err.message : "Failed to load transactions";
      if (!inPlace) {
        this.rows = [];
        this.totalRecords = 0;
      }
    } finally {
      if (seq === this.loadSeq) this.loading = false;
    }
  }

  /** A row kept by an in-place re-read while its reconcile was unanswered and the list had dropped it. */
  private keptBusyId = "";

  /**
   * Rows reconciled on this screen no longer list as waiting; they stay where they were, with Undo.
   * So does the row whose reconcile is still awaiting its answer: the answer decides what it shows.
   */
  private keepSettledRows(fresh: BankingTransaction[], drop = ""): BankingTransaction[] {
    const freshById = new Map(fresh.map((row) => [row.id, row]));
    const shown = new Set(this.rows.map((row) => row.id));
    const merged: BankingTransaction[] = [];
    for (const row of this.rows) {
      if (this.done[row.id]) merged.push(row);
      else if (freshById.has(row.id)) merged.push(freshById.get(row.id)!);
      else if (row.id === this.busyId && row.id !== drop) {
        this.keptBusyId = row.id;
        merged.push(row);
      }
    }
    return [...merged, ...fresh.filter((row) => !shown.has(row.id))];
  }

  private totalPages(): number {
    if (!this.pageSize) return 1;
    return Math.max(1, Math.ceil(this.totalRecords / this.pageSize));
  }

  private viewState() {
    return {
      page: this.page,
      pageSize: this.pageSize,
      search: this.search.trim(),
      tab: this.inbox,
      layout: this.layout,
      matchStatus: this.matchStatus,
      dateRange: this.dateRange,
    } as const;
  }

  private setLayout(next: QueueLayout): void {
    if (this.layout === next) return;
    this.layout = next;
    this.page = 1;
    this.emitViewChange("filter");
  }

  private setMatchStatus(next: QueueFilter): void {
    if (this.matchStatus === next) return;
    this.matchStatus = next;
    this.page = 1;
    this.emitViewChange("filter");
  }

  /** Core puts the error code in `message`; `code` can be the bare HTTP status. */
  private errorCode(err: unknown): string {
    if (err instanceof PaprelApiError) return /^[A-Z][A-Z0-9_]+$/.test(err.message) ? err.message : String(err.code);
    return err instanceof Error ? err.message : "";
  }

  private errorText(err: unknown): string {
    const code = this.errorCode(err);
    return getEmbedI18n().t("pairReconcileFailed", { code: code || "ERROR" });
  }

  private async reconcilePair(event: CustomEvent<{ row: BankingTransaction; proposal: PairProposal }>): Promise<void> {
    const { row, proposal } = event.detail;
    if (this.busyId) return;
    this.busyId = row.id;
    this.actionError = "";
    try {
      // The stored suggestion is reconciled as stored, so Core applies exactly what it proposed.
      const { results } = await getEmbedClient().transactions.reconcileSuggested([row.id]);
      const result = results[0];
      if (!result || result.error_code) {
        this.actionError = getEmbedI18n().t("pairReconcileFailed", { code: result?.error_code ?? "ERROR" });
        await this.settleKeptRow(row.id);
        return;
      }
      const label = PaprelBankLinePairs.recordLabel(proposal);
      this.done = { ...this.done, [row.id]: { label, undoable: true } };
      dispatchPaprelOperationSuccess(this, {
        source: { component: this.localName },
        action: "transaction.reconciled",
        message: getEmbedI18n().t("pairReconciledWith", { record: label }),
        resource: { type: "transaction", id: row.id },
      });
    } catch (err) {
      this.actionError = this.errorText(err);
      await this.settleKeptRow(row.id);
    } finally {
      // Only the guard this handler set: another row's reconcile may own it by now.
      if (this.busyId === row.id) this.busyId = "";
      if (this.keptBusyId === row.id) this.keptBusyId = "";
    }
  }

  // A failed reconcile on a row the list had already dropped: read the page again to show its state.
  // The busy guard stays on until this finishes, so no other reconcile starts meanwhile.
  private async settleKeptRow(id: string): Promise<void> {
    if (this.keptBusyId !== id) return;
    this.keptBusyId = "";
    await this.load({ inPlace: true, drop: id });
  }

  private async undoPair(event: CustomEvent<{ row: BankingTransaction }>): Promise<void> {
    const { row } = event.detail;
    if (this.busyId || !this.done[row.id]?.undoable) return;
    this.busyId = row.id;
    this.actionError = "";
    try {
      await getEmbedClient().transactions.revert([row.id]);
      // Reload: reverting gives the record back, which can change other lines' suggestions.
      await this.load();
    } catch (err) {
      this.actionError = this.errorText(err);
    } finally {
      this.busyId = "";
    }
  }

  private openMatching(event: CustomEvent<{ row: BankingTransaction; proposal?: PairProposal }>): void {
    const { row, proposal } = event.detail;
    // Same contract as the Lines layout: a host that handles resource-open owns navigation.
    const useDefault = dispatchPaprelResourceOpen(this, {
      source: { component: this.localName },
      resource: "transaction",
      id: row.id,
    });
    if (!useDefault) return;
    this.dispatchEvent(
      new CustomEvent("transaction-select", {
        detail: {
          transactionId: row.id,
          transaction: row,
          candidateId: proposal?.candidate?.entity_id ?? proposal?.suggestion?.record_id ?? undefined,
        },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private requestCreate(event: CustomEvent<{ row: BankingTransaction; recordType: string }>): void {
    const { row, recordType } = event.detail;
    dispatchPaprelCreateRecordRequested(this, {
      source: { component: this.localName },
      recordType,
      bankAccountId: this.bankAccountId || row.banking_account_id,
      transaction: {
        id: row.id,
        date: row.date,
        amount: signedDecimal(row.available_balance ?? row.amount, row.transaction_type === "withdrawal"),
        currency: row.currency ?? (this.currency || null),
        description: row.description,
        payee: row.payee ?? null,
        reference: row.reference ?? row.transaction_identifier ?? null,
      },
    });
  }

  private openPeriod(event: CustomEvent<{ row: BankingTransaction }>): void {
    const reconciliationId = lateLineReason(event.detail.row)?.params?.statement_reconciliation_id;
    if (!reconciliationId) return;
    this.dispatchEvent(
      new CustomEvent("reconciliation-select", {
        detail: { reconciliationId: String(reconciliationId) },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private rulesStatusLoaded = false;

  // Read once per mount: rules status is company-wide, so paging or filtering does not change it.
  private async loadRulesStatus(): Promise<void> {
    if (this.rulesStatusLoaded) return;
    this.rulesStatusLoaded = true;
    await this.checkRuleRun();
  }

  private showLastRun(lastRunAt: string | null | undefined): void {
    if (!lastRunAt) {
      this.rulesNote = "";
      return;
    }
    const i18n = getEmbedI18n();
    const at = new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(lastRunAt));
    this.rulesNote = i18n.t("rulesLastRun", { at });
  }

  private rulesWatch?: ReturnType<typeof setTimeout>;
  private cooldownTimer?: ReturnType<typeof setTimeout>;
  /** Each status request's number: an answer issued before Apply cannot describe Apply's run. */
  private statusSeq = 0;
  @state() private applyBusy = false;
  @state() private rulesPending = 0;
  @state() private rulesNextApplyAt: string | null = null;
  /** Kept as a message key, so it follows a locale change and the cooldown's end can clear it. */
  @state() private rulesError: { key: EmbedUiKey; params?: Record<string, string> } | null = null;

  private stopRulesWatch(): void {
    if (this.rulesWatch) clearTimeout(this.rulesWatch);
    this.rulesWatch = undefined;
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    this.cooldownTimer = undefined;
  }

  // Nothing else renders an idle queue when the cooldown ends, so its end is scheduled.
  private setNextApplyAt(next: string | null | undefined): void {
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    this.cooldownTimer = undefined;
    const at = next ? new Date(next).getTime() : NaN;
    if (!(at > Date.now())) {
      this.rulesNextApplyAt = null;
      if (this.rulesError?.key === "rulesCooldown") this.rulesError = null;
      return;
    }
    this.rulesNextApplyAt = next!;
    this.cooldownTimer = setTimeout(() => this.setNextApplyAt(null), at - Date.now() + 50);
  }

  private scheduleRuleCheck(ms: number): void {
    this.stopRulesWatch();
    this.rulesWatch = setTimeout(() => {
      this.rulesWatch = undefined;
      void this.checkRuleRun();
    }, ms);
  }

  private applyOnCooldown(): boolean {
    return Boolean(this.rulesNextApplyAt && new Date(this.rulesNextApplyAt) > new Date());
  }

  // As in the web app: follow a run while it is pending, then re-read the rows, since a run only
  // changes suggestions.
  private async checkRuleRun(): Promise<void> {
    const seq = ++this.statusSeq;
    let status: { pending: number; last_run_at?: string | null; next_apply_at?: string | null };
    try {
      status = await getEmbedClient().bankRules.status();
      if (seq !== this.statusSeq) return;
    } catch {
      if (seq !== this.statusSeq) return;
      // A failed check is not a finished run: keep following it.
      if (this.isConnected && this.rulesPending > 0) this.scheduleRuleCheck(5000);
      return;
    }
    if (!this.isConnected) return;
    const wasRunning = this.rulesPending > 0;
    this.rulesPending = status.pending || 0;
    this.setNextApplyAt(status.next_apply_at);
    if (this.rulesPending > 0) {
      this.rulesNote = getEmbedI18n().t("rulesRunning");
      this.scheduleRuleCheck(RULES_WATCH_MS);
      return;
    }
    this.showLastRun(status.last_run_at);
    if (wasRunning) await this.load({ inPlace: true });
  }

  private async applyRules(): Promise<void> {
    if (this.applyBusy || this.rulesPending > 0 || this.applyOnCooldown()) return;
    const i18n = getEmbedI18n();
    this.rulesError = null;
    this.applyBusy = true;
    try {
      await getEmbedClient().bankRules.apply(this.bankAccountId || undefined);
      this.statusSeq += 1; // drop any status answer that was asked before this run existed
      this.rulesPending = Math.max(this.rulesPending, 1);
      this.rulesNote = i18n.t("rulesRunning");
      this.scheduleRuleCheck(RULES_WATCH_MS);
    } catch (err) {
      const code = this.errorCode(err);
      if (code === "BANK_RULE_RUN_IN_PROGRESS") {
        this.statusSeq += 1;
        this.rulesPending = Math.max(this.rulesPending, 1);
        this.scheduleRuleCheck(RULES_WATCH_MS);
      } else if (err instanceof PaprelApiError && err.status === 403) this.rulesError = { key: "rulesNoPermission" };
      else if (code === "BANK_RULE_RUN_COOLDOWN") {
        this.rulesError = { key: "rulesCooldown" };
        void this.checkRuleRun();
      } else this.rulesError = { key: "rulesApplyFailed", params: { code: code || "ERROR" } };
    } finally {
      this.applyBusy = false;
    }
  }

  private clearPeriod(): void {
    this.dateRange = "";
    this.page = 1;
    this.dispatchEvent(new CustomEvent("queue-period-clear", { bubbles: true, composed: true }));
    this.emitViewChange("filter");
  }

  private renderPeriodChip() {
    const i18n = getEmbedI18n();
    const [from, to] = this.dateRange.split(",");
    return html`<span class="period-chip">
      ${i18n.t("queuePeriod", { from: formatShortDate(from, i18n.locale), to: formatShortDate(to, i18n.locale) })}
      <button type="button" class="link" @click=${() => this.clearPeriod()}>${i18n.t("queueAllDates")}</button>
    </span>`;
  }

  private renderQueueBar() {
    const i18n = getEmbedI18n();
    const counts = this.matchCounts;
    // Held and Locked only appear when the account has some, as in the web app.
    const filters = (["all", "ready", "review", "held", "none", "late"] as QueueFilter[]).filter(
      (value) => !["held", "late"].includes(value) || (counts?.[value] ?? 0) > 0 || this.matchStatus === value,
    );
    return html`<div class="queue-bar">
      ${this.paired()
        ? html`<div class="queue-tabs" role="tablist">
            ${filters.map(
              (value) => html`<button type="button" role="tab" aria-selected=${this.matchStatus === value ? "true" : "false"}
                @click=${() => this.setMatchStatus(value)}>${i18n.t(FILTER_KEYS[value])}${counts ? html`<span class="count">${counts[value] ?? 0}</span>` : null}</button>`,
            )}
          </div>`
        : html`<span></span>`}
      <div class="queue-tools">
        ${this.dateRange ? this.renderPeriodChip() : null}
        ${this.rulesNote ? html`<span class="rules-note" role="status">${this.rulesNote}</span>` : null}
        ${this.rulesError ? html`<span class="rules-note" role="alert">${i18n.t(this.rulesError.key, this.rulesError.params)}</span>` : null}
        <button type="button" class="secondary" ?disabled=${this.applyBusy || this.rulesPending > 0 || this.applyOnCooldown()} @click=${() => this.applyRules()}>${i18n.t("rulesApply")}</button>
        <div class="segmented" role="group" aria-label=${i18n.t("layoutLabel")}>
          <button type="button" aria-pressed=${this.layout === "paired" ? "true" : "false"} @click=${() => this.setLayout("paired")}>${i18n.t("layoutPaired")}</button>
          <button type="button" aria-pressed=${this.layout === "lines" ? "true" : "false"} @click=${() => this.setLayout("lines")}>${i18n.t("layoutLines")}</button>
        </div>
      </div>
    </div>`;
  }

  private emitViewChange(reason: PaprelViewChangeReason): void {
    dispatchPaprelViewChange(this, {
      source: { component: this.localName },
      reason,
      state: this.viewState(),
    });
  }

  private goToPage(next: number): void {
    const page = Math.min(Math.max(1, next), this.totalPages());
    if (page === this.page) return;
    this.page = page;
    this.emitViewChange("page");
  }

  private setInbox(next: TransactionInbox): void {
    if (this.inbox === next) return;
    this.inbox = next;
    this.page = 1;
    this.emitViewChange("tab");
  }

  private open(row: BankingTransaction): void {
    const useDefault = dispatchPaprelResourceOpen(this, {
      source: { component: this.localName },
      resource: "transaction",
      id: row.id,
    });
    if (!useDefault) return;
    this.dispatchEvent(
      new CustomEvent("transaction-select", {
        detail: { transactionId: row.id, transaction: row },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private rowAmount(row: BankingTransaction): string {
    const raw = row.available_balance ?? row.amount ?? 0;
    const num = Math.abs(Number(raw));
    if (!num) return "—";
    const code = row.currency ?? this.currency ?? undefined;
    return formatJournalAmount(num, code ?? undefined);
  }

  private inboxLabel(inbox: TransactionInbox): string {
    const i18n = getEmbedI18n();
    if (inbox === "categorized") return i18n.t("inboxCategorized");
    if (inbox === "excluded") return i18n.t("inboxExcluded");
    return i18n.t("inboxUncategorized");
  }

  private typeLabel(type: string | undefined): string {
    const i18n = getEmbedI18n();
    if (type === "deposit") return i18n.t("txnDeposit");
    if (type === "withdrawal") return i18n.t("txnWithdrawal");
    return type ?? "";
  }

  render() {
    const i18n = getEmbedI18n();

    return html`
      <div class="ledger-report">
        ${this.showInboxTabs ? html`<div class="inbox-tabs" role="tablist" aria-label=${i18n.t("inboxFilter")}>
          ${INBOX_VALUES.map(
            (value) => html`<button
              type="button"
              role="tab"
              aria-pressed=${this.inbox === value ? "true" : "false"}
              @click=${() => this.setInbox(value)}
            >
              ${this.inboxLabel(value)}
            </button>`,
          )}
        </div>` : null}

        <div class="ledger-filters">
          <label class="field">
            <input
              type="search"
              .value=${this.searchDraft}
              placeholder=${i18n.t("description")}
              @input=${(e: Event) => {
                this.searchDraft = (e.target as HTMLInputElement).value;
                if (this.referenceDebounce) clearTimeout(this.referenceDebounce);
                this.referenceDebounce = setTimeout(() => {
                  this.page = 1;
                  this.search = this.searchDraft;
                  this.emitViewChange("search");
                }, 300);
              }}
            />
          </label>
          <div class="ledger-pagination">
            <button type="button" class="secondary" ?disabled=${this.page <= 1} @click=${() => this.goToPage(this.page - 1)}>
              ${i18n.t("previous")}
            </button>
            <span>${i18n.t("pageOf", { page: this.page })}</span>
            <button
              type="button"
              class="secondary"
              ?disabled=${this.page >= this.totalPages()}
              @click=${() => this.goToPage(this.page + 1)}
            >
              ${i18n.t("next")}
            </button>
          </div>
        </div>

        ${this.inbox === "uncategorized" ? this.renderQueueBar() : null}
        ${this.loading ? html`<div class="state-loading">${i18n.t("loadingTransactions")}</div>` : null}
        ${this.error ? html`<div class="ledger-error">${this.error}</div>` : null}
        ${this.actionError ? html`<div class="ledger-error" role="alert">${this.actionError}</div>` : null}

        ${!this.loading && !this.error && this.paired()
          ? html`<paprel-bank-line-pairs
              .rows=${this.rows}
              .currency=${this.currency}
              .done=${this.done}
              busy-id=${this.busyId}
              @pair-reconcile=${this.reconcilePair}
              @pair-review=${this.openMatching}
              @pair-find=${this.openMatching}
              @pair-undo=${this.undoPair}
              @pair-create=${this.requestCreate}
              @pair-open-period=${this.openPeriod}
            ></paprel-bank-line-pairs>`
          : null}

        ${!this.loading && !this.error && !this.paired()
          ? html`
              <div class="ledger-toolbar">
                <span>${i18n.t("transactionCount", { count: this.totalRecords })}</span>
              </div>
              <div class="ledger-table-wrap">
                <table class="ledger-table txn-table">
                  <thead>
                    <tr>
                      <th class="col-date">${i18n.t("date")}</th>
                      <th>${i18n.t("description")}</th>
                      <th>${i18n.t("type")}</th>
                      <th class="col-amount">${i18n.t("amount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${this.rows.length
                      ? this.rows.map(
                          (row) => html`<tr @click=${() => this.open(row)}>
                            <td class="col-date">${row.date ?? ""}</td>
                            <td>${row.description ?? ""}</td>
                            <td>
                              <span class="txn-type ${row.transaction_type ?? ""}">
                                ${this.typeLabel(row.transaction_type)}
                              </span>
                            </td>
                            <td class="col-amount">${this.rowAmount(row)}</td>
                          </tr>`,
                        )
                      : html`<tr>
                          <td colspan="4" class="ledger-empty">${i18n.t("noTransactions")}</td>
                        </tr>`}
                  </tbody>
                </table>
              </div>
            `
          : null}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "paprel-transaction-inbox": PaprelTransactionInbox;
  }
}
