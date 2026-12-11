# Change Documentation

This directory holds the living documentation for each shipped feature or
change in this project.

Each file describes the current state of a change — not a changelog of what
happened over time, but a snapshot of what exists and how it works, kept up
to date as the change evolves.

## How to create a new change doc

1. Copy `docs/templates/change.md` into this directory.
2. Rename it to match the OpenSpec `change-id` for this change (same
   identifier used in `openspec/changes/`).
3. Fill in the front matter and all required sections (`Objective`,
   `Change made`, `Resulting behavior`, `Impact`, `Validations executed`,
   `Related artifacts`). `Usage` and `Implementation notes` are optional.
4. The doc is created or updated within the same branch/PR as the change
   itself, finalized during Consolidation — after tests pass and
   `openspec validate --strict` succeeds — not written after the fact in a
   separate PR.
5. If this change also produced an architectural decision that meets the ADR
   trigger criteria (see `docs/adr/README.md`), open a corresponding
   `docs/adr/NNNN-*.md` and reference it via `related_adrs` in this doc's
   front matter. Most changes won't need one — that's expected, not a gap.
6. Open a Pull Request for team review.
7. After merge, update the table below.

## Index

| Change ID                                                           | Title                                                                       | Status      | Related ADRs                                                                                                                                                               |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [f18-name-search-all-portfolios](f18-name-search-all-portfolios.md) | Triage: another portfolio's customer found by its whole legal name          | in-progress | [ADR 0022](../adr/0022-triage-customer-by-whole-legal-name.md)                                                                                                             |
| [f10-team-orders](f10-team-orders.md)                               | Manager and finance see the whole team's orders, filtered by seller         | in-progress | —                                                                                                                                                                          |
| [f25-price-comparison](f25-price-comparison.md)                     | PDF versus ERP prices in the order proposal                                 | in-progress | [ADR 0016](../adr/0016-document-to-draft-order-through-an-app-port.md)                                                                                                     |
| [order-cancellation](order-cancellation.md)                         | Seller cancels a draft or credit-blocked order                              | in-progress | —                                                                                                                                                                          |
| [f24-finance-document-file](f24-finance-document-file.md)           | Finance opens the PDF of documents forwarded to it                          | in-progress | —                                                                                                                                                                          |
| [f08-finance-approval](f08-finance-approval.md)                     | Finance approval of credit-blocked orders                                   | in-progress | [0020](../adr/0020-finance-approval-skips-only-the-credit-limit.md)                                                                                                        |
| [f12-history-load-raw-row](f12-history-load-raw-row.md)             | History load keeps the whole row of each issue; safe-match rules documented | in-progress | —                                                                                                                                                                          |
| [f22-contract-notices](f22-contract-notices.md)                     | Contract notices API and handling                                           | in-progress | Not applicable                                                                                                                                                             |
| [f26-churn-model](f26-churn-model.md)                               | Train and validate the churn model and record the weekly risk               | in-progress | [ADR 0018](../adr/0018-weekly-churn-scoring-in-the-api.md), [ADR 0019](../adr/0019-churn-early-rule-with-signals.md), [ADR 0012](../adr/0012-churn-risk-table-contract.md) |
| [f24-document-forward](f24-document-forward.md)                     | Out-of-standard documents: suggested destination, forward and inbox         | in-progress | —                                                                                                                                                                          |
| [f18-document-file](f18-document-file.md)                           | Triage: download the stored PDF                                             | in-progress | —                                                                                                                                                                          |
| [admin-users-and-sync-history](admin-users-and-sync-history.md)     | Administer portal accounts and read ERP synchronization history             | in-progress | [ADR 0017](../adr/0017-atomic-session-revocation.md)                                                                                                                       |
| [f12-history-load-report](f12-history-load-report.md)               | History load report for the administrator                                   | in-progress | [ADR 0010](../adr/0010-history-load-module.md)                                                                                                                             |
| [f20-contract-from-pdf](f20-contract-from-pdf.md)                   | Contract PDF becomes a proposed record                                      | in-progress | [ADR 0015](../adr/0015-triage-customer-outside-portfolio.md), [ADR 0016](../adr/0016-document-to-draft-order-through-an-app-port.md)                                       |
| [f19-order-from-pdf](f19-order-from-pdf.md)                         | Order PDF becomes a draft checked against the ERP                           | in-progress | [ADR 0016](../adr/0016-document-to-draft-order-through-an-app-port.md), [ADR 0015](../adr/0015-triage-customer-outside-portfolio.md)                                       |
| [f18-triage-type-customer](f18-triage-type-customer.md)             | Triage: document type and customer                                          | in-progress | [ADR 0015](../adr/0015-triage-customer-outside-portfolio.md)                                                                                                               |
| [f23-agent-foundation](f23-agent-foundation.md)                     | Triage agent foundation: documents, recorded runs, and the allowed tools    | in-progress | [ADR 0014](../adr/0014-ai-agent-direct-tool-use.md)                                                                                                                        |
| [f13-dashboard-indicators](f13-dashboard-indicators.md)             | Dashboard indicators API: weekly revenue and overdue customers              | in-progress | [ADR 0013](../adr/0013-revenue-from-issued-receivables.md), [ADR 0008](../adr/0008-shared-credit-and-portfolio-rules.md)                                                   |
| [f21-contracts](f21-contracts.md)                                   | Supply contracts API: store, list, and read with the notice state           | in-progress | —                                                                                                                                                                          |
| [f26-churn-features](f26-churn-features.md)                         | Prepare the monthly churn training dataset                                  | in-progress | [ADR 0001](../adr/0001-repository-structure.md)                                                                                                                            |
| [f03-customer-refresh](f03-customer-refresh.md)                     | Refresh a customer from the ERP on demand                                   | in-progress | —                                                                                                                                                                          |
| [f27-churn-risks](f27-churn-risks.md)                               | Churn risk storage, at-risk customers, and contacts                         | in-progress | [ADR 0012](../adr/0012-churn-risk-table-contract.md)                                                                                                                       |
| [f09-order-tracking](f09-order-tracking.md)                         | Order tracking API: list, widened detail, and history                       | in-progress | —                                                                                                                                                                          |
| [f11-legacy-orders](f11-legacy-orders.md)                           | Load and clean the legacy orders, and count only ERP receivables for credit | in-progress | [ADR 0008](../adr/0008-shared-credit-and-portfolio-rules.md), [ADR 0010](../adr/0010-history-load-module.md)                                                               |
| [f07-order-submission](f07-order-submission.md)                     | Submit an order to the ERP without duplicate creation                       | in-progress | [ADR 0011](../adr/0011-persist-erp-submission-identity.md)                                                                                                                 |
| [f11-history-load](f11-history-load.md)                             | Load and clean customers and receivables from the legacy spreadsheets       | in-progress | [ADR 0010](../adr/0010-history-load-module.md)                                                                                                                             |
| [f05-order-draft](f05-order-draft.md)                               | Order draft API: create the draft and edit its items                        | in-progress | —                                                                                                                                                                          |
| [f06-credit-guard](f06-credit-guard.md)                             | Block orders above the limit or for customers who are not active            | in-progress | [ADR 0009](../adr/0009-newest-erp-data-wins.md)                                                                                                                            |
| [f04-customer-credit-api](f04-customer-credit-api.md)               | Consult customers and available credit                                      | in-progress | [ADR 0008](../adr/0008-shared-credit-and-portfolio-rules.md)                                                                                                               |
| [f05-order-model](f05-order-model.md)                               | Model the order and search active products                                  | in-progress | [ADR 0007](../adr/0007-order-data-model.md)                                                                                                                                |
| [erp-sync-schedule](erp-sync-schedule.md)                           | Schedule the ERP sync and report its status                                 | in-progress | [ADR 0006](../adr/0006-erp-sync-scheduling.md)                                                                                                                             |
| [f01-auth-api](f01-auth-api.md)                                     | Backend authentication                                                      | in-progress | [ADR 0005](../adr/0005-session-authentication.md)                                                                                                                          |
| [erp-sync-persist](erp-sync-persist.md)                             | Persist ERP data with incremental sync runs                                 | in-progress | [ADR 0004](../adr/0004-english-names-with-erp-mapping.md)                                                                                                                  |
| [f11-legacy-profile](f11-legacy-profile.md)                         | First read of the legacy spreadsheets                                       | in-progress | —                                                                                                                                                                          |
| [erp-client](erp-client.md)                                         | ERP HTTP client                                                             | in-progress | [ADR 0003](../adr/0003-required-erp-credentials.md)                                                                                                                        |
| [base-data-model](base-data-model.md)                               | Base data model for DistriLux                                               | in-progress | [ADR 0002](../adr/0002-base-data-model.md)                                                                                                                                 |
| [f15-monthly-revenue](f15-monthly-revenue.md)                       | Monthly revenue evolution with detail by seller and category                | in-progress | [ADR 0021](../adr/0021-revenue-by-category-from-origin-order-items.md), [ADR 0013](../adr/0013-revenue-from-issued-receivables.md)                                         |
| [f17-manager-alerts](f17-manager-alerts.md)                         | Manager alerts for orders awaiting finance                                  | in-progress | —                                                                                                                                                                          |
| create-backend-foundation                                           | Create the backend foundation                                               | shipped     | —                                                                                                                                                                          |

<!--
Add one row per change doc.
Possible status values: in-progress · shipped · deprecated
Leave "Related ADRs" as — when the change didn't meet the ADR trigger criteria.
-->
