---
title: Submit an order to the ERP without duplicate creation
date: 2026-12-02
owners: []
tags:
  [
    F07,
    US-007,
    RN-01,
    RN-02,
    RN-03,
    RN-04,
    RN-05,
    RN-06,
    RN-07,
    RN-08,
    RN-12,
    RN-14,
    RN-15,
  ]
related_specs:
  - openspec/changes/f05-order-model/specs/order-records/spec.md
  - openspec/changes/f05-order-draft/specs/order-draft/spec.md
  - openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md
  - openspec/changes/erp-client/specs/erp-data-retrieval/spec.md
related_adrs: [ADR-0007, ADR-0008, ADR-0009]
---

# Submit an order to the ERP without duplicate creation

## Objective

A seller or manager can submit a draft through the portal. The portal reports the
ERP order number and actual prices, lets the user review changed prices, and
recovers ambiguous failures without creating a second ERP order (F07, US-007).

## Scope

### Included

- `POST /orders/:id/submit`, including price review, fresh credit checks, retry,
  and order status history.
- ERP product lookup and order creation, including validation of incoming ERP
  data and the idempotency header.
- Persistence of submission identity and the exact ERP request before creation.
- Backend OpenAPI and PostgreSQL integration tests with simulated ERP HTTP.

### Out of scope / Non-goals

- Finance approval (US-008), order listing (US-009 and US-010), frontend changes,
  and discounts.
- General-purpose background job infrastructure or changes to scheduled ERP sync.
- Test orders in the real ERP.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Positive order ID using the existing route schema. `confirmPrices` opts in to the prices already presented for review. The form of the review reference and complete Problem Details extensions are pending. The ERP body contains `cliente`, `itens` with `produto` and `quantidade`, and `referenciaPortal` set to the order ID as a string.                 |
| Uniqueness | A portal order creates at most one ERP order. The portal supplies the unique `Idempotency-Key` header and reuses the exact body throughout the key's lifecycle.                                                                                                                                                                                                |
| Listing    | Not applicable.                                                                                                                                                                                                                                                                                                                                                |
| Update     | Store changed prices in the draft and require review. Store accepted ERP prices and order number on success. Preserve the key after ambiguous failures. Clear it only after a definitive ERP refusal that proves absence of an accepted order for that key. Record status, time, and actor together.                                                           |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                |
| Errors     | 401 for missing session, 403 for unauthorized role, ownership, or portfolio, 404 for missing order, 409 `PRICE_CHANGED` for new prices, 422 for a definitive refusal with Portuguese detail, and 502 `SUBMIT_ERROR` after exhausted transient creation attempts. Exact status/code mappings for the other business blocks and non-submit statuses are pending. |

## Acceptance criteria

- [ ] **AC01** Given an eligible order, when the ERP accepts it, then the portal returns success and persists its number and `SENT_TO_ERP`.
- [ ] **AC02** Given one completed submission, when the same order is submitted again, then only one ERP order exists and no second create call is made.
- [ ] **AC03** Given two overlapping submissions for the same order, when both requests run against PostgreSQL, then exactly one acquires the initial submission and only one creates an ERP order.
- [ ] **AC04** Given an order in `SUBMITTING`, when another user request races the active submission, then it cannot initiate another create call.
- [ ] **AC05** Given an order in `SENT_TO_ERP`, when it is submitted again, then its ERP number and status are unchanged.
- [ ] **AC06** Given the ERP accepted and stored an order before the response timed out, when the portal repeats the request, then only the original ERP order exists.
- [ ] **AC07** Given `SUBMIT_ERROR` with an original ERP order already stored, when a user retries, then the portal recovers that order with the original key.
- [ ] **AC08** Given the first create request at the ERP boundary, when a different database connection reads the order, then the committed key already exists.
- [ ] **AC09** Given any repeated create attempts with one key, when their requests are compared, then their headers identify the same key and their serialized bodies match.
- [ ] **AC10** Given a current ERP price differs from a draft line, when the draft is submitted, then the portal updates its prices and total and returns 409 `PRICE_CHANGED` without creating an ERP order.
- [ ] **AC11** Given the presented prices are confirmed, when the draft is submitted again, then the portal re-reads current prices and checks credit against the reviewed total before any create call.
- [ ] **AC12** Given a price changed again after the previous review, when the user confirms those earlier prices, then the portal returns 409 with the new prices and makes no create call.
- [ ] **AC13** Given the ERP records a different actual price when creating the order, when the portal persists success, then its item unit prices and amounts match the ERP response.
- [ ] **AC14** Given the ERP definitively refuses a submission with 422, when the portal returns the refusal, then it includes a Portuguese message and restores `DRAFT` with no key.
- [ ] **AC15** Given an order was definitively refused and then edited, when it is submitted again, then it uses a new key and the updated body.
- [ ] **AC16** Given fresh credit is insufficient, when an order is submitted, including after price confirmation, then it becomes `CREDIT_BLOCKED` and no create call occurs.
- [ ] **AC17** Given the customer is no longer active, when the order is submitted, then the portal blocks it before ERP creation.
- [ ] **AC18** Given the ERP cannot confirm fresh prices or credit, when an initial submission is requested, then the portal blocks it before ERP creation.
- [ ] **AC19** Given the customer left a seller's portfolio, when that seller submits their draft, then the portal returns 403 and leaves the order unsent.
- [ ] **AC20** Given a manager is authenticated, when they submit an eligible order belonging to another seller, then the portal allows submission.
- [ ] **AC21** Given finance or an administrator is authenticated, when either submits an order, then the portal returns 403 without ERP calls.
- [ ] **AC22** Given a submission changes status, when history is queried, then it identifies the previous and new status, the time, and the acting user.
- [ ] **AC23** Given an ERP create attempt returns a short 429, a short 503, or times out, when the retry policy allows another attempt, then the same key and body are sent.
- [ ] **AC24** Given every transient create attempt fails, when retries are exhausted, then the portal returns 502 `SUBMIT_ERROR` and retains the key and body for recovery.

## Technical constraints

- Preserve the F05 draft behavior, reuse F06 credit and customer refresh, and
  enforce the existing order ownership and `canAccessCustomer` portfolio rules.
- Validate the portal and ERP contracts with Zod and generate OpenAPI from the
  route schemas. Use RFC 9457 Problem Details.
- Test HTTP through the running app and simulate only the ERP HTTP boundary. Use
  disposable PostgreSQL and independent connections for concurrency scenarios.
- Serialize submission acquisition against draft edits using PostgreSQL. Keep
  external HTTP outside database transactions.
- Keep credentials and raw ERP bodies out of logs.

## Context and references

- User-provided F07 brief and PRD US-007 (EP-03), with RN-05, RN-07, and RN-12.
  F05 and F06 supply draft behavior and the credit precondition.
- [ERP OpenAPI 3.3.0](https://pta-erp-api.onrender.com/openapi.json), especially
  `GET /v1/produtos/{codigo}`, `POST /v1/pedidos` and
  `GET /v1/pedidos/{numero}`.
- [F05 order model](../adr/0007-order-data-model.md),
  [F05 draft](order-draft.md) and [F06 credit guard](credit-guard.md).
- Official ERP experiment performed by Thiago on 2026-12-01, as reported by the
  project manager in the F07 handoff. The trial used ERP order 70002, customer
  `C0001`, product `P00001`, quantity 1 and portal reference
  `teste-idem-2026-12-01`. Replaying the same key and body returned HTTP 201
  with the original order number, items and creation date. The same key with
  a different body returned HTTP 409 (“Conflito de idempotência”).
  `GET /v1/pedidos` showed one order with that portal reference.
- The script, record, OpenSpec change and change document are reported to be
  uncommitted on Thiago's local `feat/erp-idempotency-check` branch. The official
  result was supplied through the manager; the raw artifacts were unavailable.
  The original DocuData entry and Sprint 2 answers were also unavailable.

## Decisions and limitations

- **Resolved.** Reuse the same key and exact serialized body for recovery in
  conditions compatible with the observed same-team replay. The ERP returned
  the original receipt in that experiment.
- **Unverified.** The trial does not establish key retention, namespace across
  teams or credentials, simultaneous POST behavior at the ERP, or the precedence
  of replay over validation after a timeout or another ambiguous outcome. A
  422 in that situation must preserve the key and body unless authoritative
  evidence establishes there was no earlier acceptance.

## Pending decisions for release

- [ ] **ERP replay and reconciliation.** Confirm retention and team scope.
      Agree on recovery for interrupted `SUBMITTING` and possible acceptance
      when current price, credit, or catalog checks stop replay.
- [ ] **Price confirmation proof.** Review the optional `priceReviewId`,
      compatibility with an unsuperseded first review for the same actor, and the
      repeated review response before portal adoption.
- [ ] **Portal responses and F05 coordination.** Confirm the proposed Problem
      Details mappings and how an operator should reopen a definitively refused
      order when a second editable order for that owner and customer exists.
      Consult the F07 DocuData entry and “Respostas às dúvidas da Sprint 2” when
      available.

## Official task checklist

1. [x] Preencher o template de task e abrir a OpenSpec change.
2. [x] Acrescentar createOrder com Idempotency-Key no adaptador.
3. [x] Escrever o teste de envio repetido que gera um único pedido (Red).
4. [x] Checar com quem revisa e implementar o mínimo até os testes passarem (Green).
5. [x] Checar com quem revisa e refatorar com os testes verdes (Refactor).
6. [ ] Implementar a conferência de preço com confirmação.
7. [x] Escrever o ADR de idempotência.
8. [ ] Escrever o resumo em docs/changes e abrir o PR com o CI verde.
9. [ ] Depois do merge: openspec archive, docs/changes como shipped e índices de changes e ADRs atualizados.

## Compatibility limits

- **Price confirmation.** The original request uses only `confirmPrices: true`.
  It works for the first current review presented to the same user. After a
  newer review supersedes it, requests from two tabs that saw different prices
  can be identical. The API returns the current review with 409 until the
  client confirms its `priceReviewId`. An order revision or user session on
  the server cannot distinguish old and new confirmations from two tabs
  sharing that session. An explicit reference to the shown review carries
  that distinction. The team needs to agree on this binding
  with the portal to preserve consent across revisions.
- **Key retention and retry.** Retry reuses the original key and exact body
  without a required setting. An explicitly configured replay window limits
  dispatch. Fresh authorization, catalog, and credit checks still apply. A
  known item price change stops dispatch and preserves the original identity
  because the same POST could create the order for the first time. Confirm
  retention and team scope with the ERP and agree on reconciliation.
- **Definitive refusal.** After a definitive 422, the original flow returns the
  order to DRAFT. If an editable order already occupies the F05 slot for the
  same owner and customer, the refused order stays in `SUBMIT_ERROR` with
  reconciliation required. Returning both to an editable state would violate
  F05. The team needs to decide how to reopen the refused order while
  preserving both records. An ambiguous outcome retains its submission
  identity independently of this draft conflict.

### Official replay decision recorded on 2026-12-01

The team approved Try again with the original key and exact body. For order
70002, the same request returned HTTP 201 with the original receipt, a
different body with the same key returned HTTP 409, and the ERP listing
showed one order. The replay window is an optional operational limit. Key
retention and scope remain external risks. If the ERP forgets the
key or a retry reaches a different namespace, the same POST may create a
second order after an earlier acceptance. The experiment did not measure
either boundary.

## Official acceptance criteria

The matrix follows the original DocuData order confirmed by the task owner.
Criteria 6 and 7 reproduce the wording supplied by the task owner. Test evidence is in
[order-submission.integration.test.ts](../../src/app/order-submission.integration.test.ts).

| #   | Criterion                                                                                                                              | Backend conformity and evidence                                                                                                                                                                                                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Submit an eligible order and show the ERP number and sent status                                                                       | Met. AC01 and AC22 assert the response, receipt persistence, status and actor history.                                                                                                                                                 |
| 2   | Double click or reload creates a single ERP order                                                                                      | Met for concurrent and repeated portal submissions. AC02–AC05 verify one create, one success and one conflict for concurrent requests. ERP retention during transport retries remains an external risk.                                |
| 3   | Retry after failure or timeout without duplication, with a manual retry after exhaustion                                               | Met within the approved same-key contract and current preflight checks. AC06, AC07, AC09 and AC24 verify recovery without a window setting and byte-for-byte replay. Retention, key scope and reconciliation remain open.              |
| 4   | Show changed items and total and send only after confirmation                                                                          | Met with the review extension. AC10–AC13 cover the pricing flow. The superseded-review and replay-price tests protect against dispatch without valid confirmation. The portal contract for superseded reviews remains a team decision. |
| 5   | Show the refusal reason in Portuguese and return to editing                                                                            | Partial. The refusal tests verify Portuguese guidance for documented invalid parameters, specific public reasons, and a safe fallback. AC14 verifies return to DRAFT. An editable F05 sibling requires reconciliation.                 |
| 6   | Dado um pedido recusado (422) e alterado, quando é enviado de novo, então sai com chave nova e não recebe 409.                         | Met when the refused order can be edited. AC14 and AC15 verify clearing the original identity, editing and a successful ERP create with a different key.                                                                               |
| 7   | Dado um pedido de um cliente que saiu da carteira do vendedor, quando ele tenta enviar, então recebe 403 e nenhuma chamada vai ao ERP. | Met when the move is already recorded locally. AC19 asserts 403, zero ERP traffic and unchanged order. If the move is first discovered during refresh, AC19 permits ERP reads and asserts 403 with zero ERP creates.                   |
