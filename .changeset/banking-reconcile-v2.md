---
"@paprel/embed-core": minor
"@paprel/embed-accounting": minor
---

Bank reconciliation v2.

- `<paprel-transaction-inbox>` shows the To reconcile lines paired by default: each bank line beside the record its bank rules propose, with Reconcile, Review, Undo and Apply rules, and tabs All, Ready, To review and No match. Set `layout="lines"` for the plain list. New element: `<paprel-bank-line-pairs>`.
- New host event `paprel:create-record-requested`: a line with no record asks the host to create an invoice payment, bill payment, credit note refund, expense or journal entry, with the line's date, signed amount, currency, payee and reference.
- Statement reconciliation: `<paprel-reconciliation-form>` fills the period and opening balance from the previous statement; `<paprel-reconciliation-detail>` shows what is left to finish the period, the bank-to-books check, and completes or voids the statement.
- Bank account tabs are now Overview, To reconcile, Reconciled, Excluded and Statements.
- Headless: `client.transactions.import`, `reconcile`, `reconcileSuggested` and `revert`; `client.reconciliations.nextPeriod`, `summary`, `outstandingBookLines` and `complete`; new `client.bankRules`. Transaction lists accept `status`, `matchStatus`, `direction`, `matchCounts`, `ids` and `statementReconciliationId`. `matchPolicyId` is deprecated and no longer sent.
- The match sheet loads the selected line by id and lists the proposed record first.
