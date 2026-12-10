import type { HttpClient } from "@paprel/embed-core";
import type { BankRule } from "../types.js";

// Headless only: rule definitions are passed through as the API shapes them, so a host
// can build its own editor without this package pinning every condition type.
export function createBankRulesResource(http: HttpClient) {
  return {
    async list(): Promise<BankRule[]> {
      const data = await http.request<{ rules?: BankRule[] }>("GET", "/v1/accounting/bank-rules");
      return Array.isArray(data?.rules) ? data.rules : [];
    },

    async getById(ruleId: string): Promise<BankRule> {
      return http.request<BankRule>("GET", `/v1/accounting/bank-rules/${ruleId}`);
    },

    async create(definition: Record<string, unknown>): Promise<BankRule> {
      return http.request<BankRule>("POST", "/v1/accounting/bank-rules", { body: definition });
    },

    async update(ruleId: string, definition: Record<string, unknown>): Promise<BankRule> {
      return http.request<BankRule>("PUT", `/v1/accounting/bank-rules/${ruleId}`, { body: definition });
    },

    async remove(ruleId: string): Promise<unknown> {
      return http.request("DELETE", `/v1/accounting/bank-rules/${ruleId}`);
    },

    async reorder(ruleIds: string[]): Promise<unknown> {
      return http.request("PUT", "/v1/accounting/bank-rules/order", { body: { rule_ids: ruleIds } });
    },

    async fields(): Promise<Record<string, unknown>> {
      return http.request<Record<string, unknown>>("GET", "/v1/accounting/bank-rules/fields");
    },

    async preview(body: Record<string, unknown>): Promise<Record<string, unknown>> {
      return http.request<Record<string, unknown>>("POST", "/v1/accounting/bank-rules/preview", { body });
    },

    async draftFromLine(body: Record<string, unknown>): Promise<Record<string, unknown>> {
      return http.request<Record<string, unknown>>("POST", "/v1/accounting/bank-rules/draft-from-line", { body });
    },

    /** Queues a background run; omit the account to run every bank account. */
    async apply(bankAccountId?: string): Promise<unknown> {
      return http.request("POST", "/v1/accounting/bank-rules/apply", {
        body: bankAccountId ? { bank_account_id: bankAccountId } : undefined,
      });
    },

    async status(): Promise<{ pending: number; last_run_at?: string | null; next_apply_at?: string | null }> {
      return http.request("GET", "/v1/accounting/bank-rules/status");
    },
  };
}

export type BankRulesResource = ReturnType<typeof createBankRulesResource>;
