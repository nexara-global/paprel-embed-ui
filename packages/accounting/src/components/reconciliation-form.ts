import { css, html, LitElement, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { getEmbedClient, getEmbedI18n } from "../context.js";
import { PaprelApiError, type NextStatementPeriod } from "../headless.js";
import { hasUnmappedValidation, validationMessages, withoutValidationField } from "../lib/form-validation.js";
import { isoDateField } from "../lib/iso-date-field.js";
import { formatMoney, formatShortDate } from "../lib/money-format.js";
import { suggestedEndDate } from "../lib/statement.js";
import { onEmbedLocaleChange } from "../locale-listener.js";
import sharedStyles from "@paprel/embed-ui/styles.css?inline";
import { dispatchPaprelOperationSuccess } from "@paprel/embed-core";

function localToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

@customElement("paprel-reconciliation-form")
export class PaprelReconciliationForm extends LitElement {
  static styles = [
    css`${unsafeCSS(sharedStyles)}`,
    css`
      .carried { display: grid; gap: 0.15rem; }
      .carried .value { font-variant-numeric: tabular-nums; font-weight: 600; font-size: 0.9375rem; padding: 0.5rem 0; color: var(--paprel-color-text, #1c1c18); }
      .hint { margin: 0.25rem 0 0; font-size: 0.8125rem; color: var(--paprel-color-muted, #5a5a54); }
    `,
  ];

  @property({ type: String, attribute: "bank-account-id" }) bankAccountId = "";
  @property({ type: String }) currency = "";
  @state() private saving = false;
  @state() private error = "";
  @state() private fieldErrors: Record<string, string[]> = {};
  @state() private next: NextStatementPeriod | null = null;
  @state() private startDate = "";
  @state() private endDate = "";
  @state() private openingBalance = "";
  @state() private closingBalance = "";
  private endTouched = false;

  private offLocaleChange?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this.offLocaleChange = onEmbedLocaleChange(() => this.requestUpdate());
  }

  disconnectedCallback(): void {
    this.offLocaleChange?.();
    super.disconnectedCallback();
  }

  updated(changed: Map<string, unknown>): void {
    if (changed.has("bankAccountId") && this.bankAccountId) void this.loadNextPeriod();
  }

  /** After the first completed period Core carries the start date and opening balance; they are shown, not sent. */
  private get carried(): boolean {
    return Boolean(this.next?.previous_reconciliation_id);
  }

  private async loadNextPeriod(): Promise<void> {
    try {
      this.next = await getEmbedClient().reconciliations.nextPeriod(this.bankAccountId);
    } catch {
      // Without a suggestion the form still works: the user enters the period.
      this.next = null;
      return;
    }
    this.startDate = this.next.start_date ?? this.startDate;
    // A first period's opening balance is a suggestion from the books; the user may change it.
    // Kept as Core's decimal string: rounding would change a KWD 10.125 balance.
    if (this.next.opening_balance != null) this.openingBalance = String(this.next.opening_balance);
    this.suggestEnd();
  }

  private suggestEnd(): void {
    if (this.endTouched) return;
    this.endDate = suggestedEndDate(this.startDate, localToday()) || this.endDate;
  }

  private errorsFor(field: string): string[] {
    return validationMessages(this.fieldErrors, field);
  }

  private fieldFeedback(field: string) {
    const messages = this.errorsFor(field);
    return messages.length ? html`<span class="control-error" role="alert">${messages.join(" ")}</span>` : null;
  }

  private clearFieldError(field: string): void {
    this.fieldErrors = withoutValidationField(this.fieldErrors, field);
  }

  private async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.bankAccountId || this.saving) return;

    this.saving = true;
    this.error = "";
    this.fieldErrors = {};
    try {
      const record = await getEmbedClient().reconciliations.create({
        account: this.bankAccountId,
        start_date: this.carried ? undefined : this.startDate || undefined,
        end_date: this.endDate,
        opening_balance: this.carried ? undefined : this.openingBalance.trim() || undefined,
        closing_balance: this.closingBalance.trim() || undefined,
      });
      const message = getEmbedI18n().t("reconciliationCreatedSuccess");
      dispatchPaprelOperationSuccess(this, {
        source: { component: "paprel-reconciliation-form" },
        action: "reconciliation.created",
        message,
        resource: { type: "reconciliation", id: record.id ? String(record.id) : undefined },
      });
      this.dispatchEvent(
        new CustomEvent("reconciliation-created", {
          detail: { reconciliationId: record.id, reconciliation: record },
          bubbles: true,
          composed: true,
        }),
      );
    } catch (err) {
      if (err instanceof PaprelApiError) {
        this.fieldErrors = err.fieldErrors;
        const inlineFields = new Set(["start_date", "end_date", "opening_balance", "closing_balance"]);
        this.error = !Object.keys(err.fieldErrors).length || hasUnmappedValidation(err.fieldErrors, (field) => inlineFields.has(field))
          ? err.message
          : "";
      } else {
        this.error = err instanceof Error ? err.message : String(err);
      }
    } finally {
      this.saving = false;
    }
  }

  render() {
    const i18n = getEmbedI18n();

    if (!this.bankAccountId) {
      return html`<div class="ledger-empty">${i18n.t("selectBankAccount")}</div>`;
    }

    const startField = this.carried
      ? html`<label class="field carried">${i18n.t("dateFrom")}
          <span class="value">${formatShortDate(this.startDate, i18n.locale)}</span>
        </label>`
      : html`<label class="field">${i18n.t("dateFrom")}
          ${isoDateField(this.startDate, (value) => {
            this.startDate = value;
            this.clearFieldError("start_date");
            this.suggestEnd();
          }, { required: true })}
          ${this.fieldFeedback("start_date")}
        </label>`;

    const openingField = this.carried
      ? html`<label class="field carried">${i18n.t("openingBalance")}
          <span class="value">${formatMoney(this.openingBalance, this.currency || undefined, i18n.locale)}</span>
        </label>`
      : html`<label class="field">${i18n.t("openingBalance")}
          <input aria-invalid=${this.errorsFor("opening_balance").length ? "true" : "false"} type="text" inputmode="decimal" required .value=${this.openingBalance} @input=${(e: Event) => {
            this.openingBalance = (e.target as HTMLInputElement).value;
            this.clearFieldError("opening_balance");
          }} />
          ${this.fieldFeedback("opening_balance")}
        </label>`;

    return html`
      <form class="ledger-form" @submit=${this.submit}>
        <div class="ledger-filters">
          ${startField}
          <label class="field">${i18n.t("dateTo")}
            ${isoDateField(this.endDate, (value) => {
              this.endDate = value;
              this.endTouched = true;
              this.clearFieldError("end_date");
            }, { required: true })}
            ${this.fieldFeedback("end_date")}
          </label>
          ${openingField}
          <label class="field">${i18n.t("closingBalance")}
            <input aria-invalid=${this.errorsFor("closing_balance").length ? "true" : "false"} type="text" inputmode="decimal" .value=${this.closingBalance} @input=${(e: Event) => {
              this.closingBalance = (e.target as HTMLInputElement).value;
              this.clearFieldError("closing_balance");
            }} />
            ${this.fieldFeedback("closing_balance")}
          </label>
        </div>
        <p class="hint">
          ${this.carried ? html`${i18n.t("stmtOpeningCarried")} ` : null}${i18n.t("stmtClosingHint")}
        </p>

        ${this.error ? html`<div class="ledger-error">${this.error}</div>` : null}

        <div class="ledger-actions">
          <button type="submit" class="primary" ?disabled=${this.saving}>
            ${i18n.t("createReconciliation")}
          </button>
        </div>
      </form>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "paprel-reconciliation-form": PaprelReconciliationForm;
  }
}
