# Architecture Decision Records

Architecture Decision Records capture consequential technical choices that future contributors need to understand.

## When to create an ADR

Create an ADR when a decision changes a durable system boundary or data contract, introduces a significant dependency or infrastructure provider, establishes a security/privacy/compatibility invariant, or resolves a recurring disagreement whose context would otherwise be lost.

Skip it for routine implementation details, formatting choices, or a local and reversible change without a real trade-off — record that instead in `docs/changes/<change-id>.md`, with `Not applicable` and the rationale. Always make this evaluation explicit in the change summary before archiving an OpenSpec change.

## Creating an ADR

1. Copy `docs/templates/adr.md`.
2. Assign the next sequential four-digit number with a kebab-case title (e.g. `0001-authentication-strategy.md`).
3. Link the ADR to its OpenSpec change and change summary when applicable.
4. Complete every mandatory section; use `Not applicable` instead of removing one.

## Status and lifecycle

`Proposed` → `Accepted` (or `Rejected`). An accepted ADR can later become `Deprecated` or `Superseded`. Never rewrite an accepted ADR to erase history — create a new one and link both records instead.

## Index

| Number                                                       | Title                                                                                                                              | Status     | Superseded by                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------- |
| [0022](0022-triage-customer-by-whole-legal-name.md)          | The triage identifies a customer from any portfolio by CNPJ or by its whole legal name, and shows a seller only its identification | Accepted   | —                                                   |
| [0021](0021-revenue-by-category-from-origin-order-items.md)  | Revenue by category allocates each receivable over the items of its origin order, within its own source                            | Proposed   | —                                                   |
| [0020](0020-finance-approval-skips-only-the-credit-limit.md) | Finance approval sends the order through the US-007 submission and skips only the credit limit                                     | Proposed   | —                                                   |
| [0019](0019-churn-early-rule-with-signals.md)                | The churn model is an early rule on days without buying with payment and purchase signals                                          | Accepted   | —                                                   |
| [0018](0018-weekly-churn-scoring-in-the-api.md)              | The weekly churn scoring runs as Python inside the API image, started by the API scheduler                                         | Proposed   | —                                                   |
| [0017](0017-atomic-session-revocation.md)                    | Revoke sessions atomically with administrative account changes                                                                     | Proposed   | —                                                   |
| [0016](0016-document-to-draft-order-through-an-app-port.md)  | An order document becomes a draft order through a port that the app wires to the order rules                                       | Proposed   | —                                                   |
| [0015](0015-triage-customer-outside-portfolio.md)            | The triage identifies a customer from any portfolio and shows a seller only its identification                                     | Superseded | [0022](0022-triage-customer-by-whole-legal-name.md) |
| [0014](0014-ai-agent-direct-tool-use.md)                     | The triage agent runs its own tool-use loop on Claude Haiku 5.5, inside the API                                                    | Proposed   | —                                                   |
| [0013](0013-revenue-from-issued-receivables.md)              | Revenue counts the receivables issued in the period, from the spreadsheets before 2026-10-01 and the ERP from then on              | Proposed   | —                                                   |
| [0012](0012-churn-risk-table-contract.md)                    | The ChurnRisk table is the write contract between the churn model and the API                                                      | Proposed   | —                                                   |
| [0011](0011-persist-erp-submission-identity.md)              | Persist ERP submission identity before dispatch                                                                                    | Accepted   | —                                                   |
| [0010](0010-history-load-module.md)                          | The history load is a backend module that reads the spreadsheets with exceljs and records every row                                | Accepted   | —                                                   |
| [0009](0009-newest-erp-data-wins.md)                         | Stored ERP data is only replaced by ERP data at least as new                                                                       | Proposed   | —                                                   |
| [0008](0008-shared-credit-and-portfolio-rules.md)            | Share customer credit and portfolio rules                                                                                          | Proposed   | —                                                   |
| [0007](0007-order-data-model.md)                             | Orders keep frozen prices, optional unique ERP identifiers, and an undeletable history                                             | Accepted   | —                                                   |
| [0006](0006-erp-sync-scheduling.md)                          | The ERP synchronization runs inside the API, locked by the SyncRun table                                                           | Accepted   | —                                                   |
| [0005](0005-session-authentication.md)                       | Opaque Bearer session tokens stored as SHA-256 hashes                                                                              | Accepted   | —                                                   |
| [0004](0004-english-names-with-erp-mapping.md)               | English names in the portal, with all ERP conversion in one mapper                                                                 | Accepted   | —                                                   |
| [0003](0003-required-erp-credentials.md)                     | ERP credentials are required at startup, with placeholders in keyless local runtimes                                               | Accepted   | —                                                   |
| [0002](0002-base-data-model.md)                              | Use the ERP receivable number as the unique key                                                                                    | Accepted   | —                                                   |
| [0001](0001-repository-structure.md)                         | Three repositories from the CITi boilerplates, with the churn model inside the backend                                             | Accepted   | —                                                   |

<!--
Add one row per ADR, newest first.
Status values: Proposed · Accepted · Rejected · Deprecated · Superseded
Leave "Superseded by" as — unless the ADR was replaced.
-->
