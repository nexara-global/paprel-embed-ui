---
"@paprel/embed-core": patch
"@paprel/embed-accounting": patch
---

Refreshed the bundled API contract. The complete spec in `@paprel/embed-core` adds creating a record from a bank line (with a preview) and coding a bank line to a category. The accounting slice keeps its curated operations. Both specs drop four query filters that `GET /v1/accounting/reconciliations` never applied (`excluded`, `posted`, `reconciled`, `reference`) and the unused `balance` field on `JournalReportEntry`; regenerate typed clients to pick this up.
