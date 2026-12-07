---
title: "Triage: document type and customer (F18, #17)"
date: 2026-12-06
owners: [FlavioNorberto]
tags: [f18, us-018, rn-08, rn-10, rn-19, documents, ai]
related_specs:
  [openspec/changes/f23-agent-foundation/specs/document-triage/spec.md]
related_adrs: [ADR-0008, ADR-0014, ADR-0015]
---

# Triage: document type and customer (F18, #17)

## Objective

The triage agent from #16 (F23) reads an uploaded PDF and records its steps, but
it only answers whether the document is readable, a short summary, and the
instructions found in it. A person still has to work out what the document is
and whose it is. This task makes the triage say what the document is (order,
contract, or other) with the reason, and which customer it belongs to, using the
CNPJ written in the document and confirming it against the customer register
synchronized from the ERP. When the customer cannot be determined with
certainty, the triage returns the candidates and the person chooses one
(US-018). Sprint 3, due 2026-12-11.

## Scope

### Included

- A classification step in the #16 agent: `type` (`ORDER`, `CONTRACT`, or
  `OTHER`) and `typeReason`, at most two sentences in Brazilian Portuguese.
- Customer lookup by CNPJ (with or without punctuation) and by name.
- Reading text PDFs and image-only (scanned) PDFs.
- Customer options when the document has no CNPJ or more than one candidate
  matches, at most 5.
- `PATCH /documents/:id/customer`: the person chooses the customer among the
  returned options.
- An unreadable or corrupted file ends with status `UNREADABLE` and the message
  "Não foi possível ler este arquivo".
- Customer from another portfolio (PM decision on 2026-12-06, option A): when a
  seller uploads a PDF of a customer outside their portfolio, the document keeps
  the customer; the answer carries `customerCode`, `legalName`,
  `outsidePortfolio = true`, and the name of the seller who owns the portfolio,
  with no credit limit, receivables, or credit. The manager sees everything.
- The customer lookup by CNPJ searches every portfolio and returns
  identification only (code, legal name, CNPJ, owning seller). The lookup by
  name offers only the uploader's portfolio (every portfolio for the manager). Receivable and
  contract queries stay scoped to the uploader's portfolio. This changes the F23
  rule that the customer query sees only the uploader's portfolio.
- `GET /documents/:id` returns `typeReason`, `customer` (identification and
  `outsidePortfolio`, never credit), and `customerOptions`. Credit stays in the
  existing `GET /customers/:code`, which already answers `403` outside the
  seller's portfolio.
- Re-recording the F23 Anthropic fixtures that break with the new answer, plus
  new recordings for this task.
- ADR 0015 recording the PM decision: context, options A and B, why A, and what
  the seller sees and does not see.
- Notify the PM (Matheus) with the pull request link once ADR 0015 is in it, so
  he reviews it before the merge.

### Out of scope / Non-goals

- Extracting order items (#18) and contract data (#19).
- Summary and forwarding of an `OTHER` document (F24, Should).
- Screens (#20).
- Blocking "build order" for a customer outside the portfolio on the screen
  (#20) and when confirming the proposal (#18): this task only returns
  `outsidePortfolio`. Order submission already answers `403` for a customer
  outside the portfolio (`docs/tasks/order-submission.md`).
- Credit data in the document answer.
- Measuring accuracy on the client's 18 sample documents (#29).
- Changing the model, the cost limits, or the adapter loop from ADR 0014.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | `type`: `ORDER`, `CONTRACT`, or `OTHER` (existing `Document.type`). `typeReason`: Brazilian Portuguese, at most two sentences. `customer`: `{ code, legalName, cnpj, outsidePortfolio, seller: { code, name } }` or null, never credit. `customerOptions`: at most 5 of `{ code, legalName, cnpj, motivo, outsidePortfolio }`; the field name `motivo` follows this task as written (user, 2026-12-06), an explicit exception to the English naming rule. |
| Uniqueness | A customer is identified only when a CNPJ in the document, digits only, equals `Customer.cnpj`. A name match always becomes an option, never an automatic choice. More than one CNPJ match becomes options.                                                                                                                                                                                                                                               |
| Listing    | Not applicable: `GET /documents` keeps the F23 rules; `customerCode` and `type` are already in the summary.                                                                                                                                                                                                                                                                                                                                               |
| Update     | `PATCH /documents/:id/customer` with `{ customerCode }`: the person may only choose among the returned options; the choice records who chose and when.                                                                                                                                                                                                                                                                                                    |
| Deletion   | Not applicable: documents and runs stay recorded (PRD 7.3).                                                                                                                                                                                                                                                                                                                                                                                               |
| Errors     | `422` for a customer code outside the options; `409` when the document already has a confirmed customer; `404` for an unknown document and for another seller's document; `401` without a session; `403` for finance and admin; `400` for an invalid id or body. Problem Details for every error.                                                                                                                                                         |

## Acceptance criteria

- [ ] Given an order PDF with the customer's CNPJ, when the triage ends, then the type is `ORDER`, the reason appears, and the customer is the one with that CNPJ.
- [ ] Given a scanned (image-only) contract, when the triage ends, then the type is `CONTRACT` and the customer is identified.
- [ ] Given a document without a CNPJ whose name resembles two customers, when the triage ends, then no customer is chosen and both options appear.
- [ ] Given the options, when the person chooses one, then the document keeps that customer and the choice records who chose it.
- [ ] Given the options, when the person sends a customer code outside them, then the answer is `422` and nothing changes.
- [ ] Given a document that already has a confirmed customer, when the person sends a choice, then the answer is `409`.
- [ ] Given another seller's document, when a seller sends a choice, then the answer is `404`.
- [ ] Given a corrupted file, when the triage ends, then the status is `UNREADABLE` and the message is "Não foi possível ler este arquivo".
- [ ] Given a finished triage, when the user opens it, then they see each step: what was read, the queries, and the conclusion.
- [ ] Given a seller who uploads the PDF of a customer from another portfolio, when the triage ends, then the document keeps the customer, `outsidePortfolio` is true, the owning seller appears, and no limit, receivable, or credit is returned.
- [ ] Given the manager, when she opens the same document, then she sees the customer and `outsidePortfolio` restricts nothing.
- [ ] Given the task's pull request, when it is opened, then it has ADR 0015 with the decision and the PM was notified with the link.

## Technical constraints

- Builds on #16: no new Anthropic call outside the adapter in `src/shared/ai` (ADR 0014).
- AI cost (PM, 2026-12-04): `claude-haiku-5-5`; `max_tokens` 1,024 for classification; at most 30,000 input tokens per call; classification and customer identification in at most 2 model calls per document; manual tests with the real key up to US$ 0.50 in total, checked in the run records.
- Automatic tests never call the Anthropic API: only recorded responses, with the project's own fictional PDFs (text and image), never the client's 18 documents.
- The portfolio rule comes from the shared `src/shared/customer-portfolio.ts` (`canAccessCustomer`, ADR 0008), without duplication. The task text cites `src/shared/customer-credit.ts`, but the portfolio rule lives in `customer-portfolio.ts`.
- Credit, status, and matching decisions are made by code, not by the model (RN-10, RN-19).
- Zod validates the request, the response, and the model output; `openapi.json` is regenerated.
- Modules do not import other modules (ADR 0001); applied migrations are not changed.
- After the Red phase, a checkpoint with the PM before Green.

## Context and references

- PRD: US-018, RN-08, RN-10, RN-19.
- #16 (F23): `docs/changes/f23-agent-foundation.md`, `openspec/changes/f23-agent-foundation/`, ADR 0014.
- `Customer.cnpj` comes from the ERP sync (Sprint 1).
- Sample documents: 12 orders and 6 contracts in `Materiais-desafio-DistriLux.zip` (measured in #29, not used in tests).
- PM decision on 2026-12-06 (option A), following the client's prototype: the triage identifies the customer by CNPJ, shows whose portfolio it is, and blocks the order (RN-08).
- Depends on #16; unblocks no task in this sprint.

## Pending decisions

- [x] Document answer: identification and `outsidePortfolio` only; credit stays in `GET /customers/:code` (user, 2026-12-06).
- [x] Customer lookup by CNPJ and by name crosses portfolios, returning identification only (user, 2026-12-06). Revised in the pull request review: name options stay within the uploader's portfolio, so a generic name cannot list other portfolios; the PM will confirm the case of a document without CNPJ with the client (user, 2026-12-07).
- [x] Anthropic key: already in the developer's `.env`; new fixtures are recorded within the US$ 0.50 cap (user, 2026-12-06). The recording ran once and cost about US$ 0.004; the F23 fixtures did not need re-recording.
- [x] Option field name: `motivo`, as written in this task (user, 2026-12-06).
- [x] How the customer is decided: the model returns the CNPJs and the customer name it read; code runs the lookups, applies the CNPJ and name rules, and builds at most 5 options; the lookups are recorded as steps (RN-10) (user, 2026-12-06).
- [x] Where `typeReason` and `customerOptions` are stored: in the run's `AgentRun.result`, with no migration; `PATCH` checks the choice against the options of the latest run (user, 2026-12-06).
- [x] How the choice records who chose: the existing `Document.confirmedBy` and `confirmedAt`, already returned by `GET /documents/:id`; run steps stay the agent's own record (user, 2026-12-06).
- [x] A document that already has a customer, identified by CNPJ or chosen before, answers `409` to `PATCH`; checks run in the order `404`, `409`, `422` (user, 2026-12-06).
- [x] The message "Não foi possível ler este arquivo" is the run's `error` for every `UNREADABLE` document, corrupted or blank; no new field (user, 2026-12-06).
- [x] Owning seller without a portal user: `seller: { code, name: null }`, as the churn list does (user, 2026-12-06).
