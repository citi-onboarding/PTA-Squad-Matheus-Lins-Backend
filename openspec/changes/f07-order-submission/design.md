## Context

F05 stores orders, item quantities, frozen unit prices, and status history.
ADR 0007 gives `Order.submissionKey` and `Order.erpOrderNumber` unique nullable
columns. F05 edits lock the order row with `SELECT ... FOR UPDATE`. F06
`checkOrderCredit(orderId, userId)` refreshes the customer and their receivables,
then checks the total it read from a DRAFT order. F06 uses the update time of
the ERP records when choosing which data wins (ADR 0009). Its current block
write only compares status, leaving a race with edits to a draft unless
submission also binds the credit decision to an exact order version.

The public ERP OpenAPI 3.3.0 was retrieved without an API key. It describes
product lookup and order creation, including 201 with the ERP order number and
actual amounts, 409 for a key reused with different content, and 422 for invalid
parameters. It does not define key retention, replay after prior acceptance,
or error precedence. The project manager supplied the official result of Thiago's 2026-12-01
experiment in the F07 handoff. Repeating the same key and serialized body on
the team's ERP returned 201 with the original number (70002), items and
creation date. Using that key with a different body returned 409
(“Conflito de idempotência”). The ERP listing showed one order for
`teste-idem-2026-12-01`. The test used customer `C0001`, product `P00001`,
and quantity 1. The source materials are reported to be uncommitted on
Thiago's local `feat/erp-idempotency-check` branch.

The experiment establishes same-team replay in the observed conditions. It
does not establish retention, key scope beyond that team, simultaneous ERP
POST behavior, or whether a 422 after a potentially accepted attempt proves
that no order exists. A subsequent 422 must keep the key and body when prior
acceptance remains possible. The HTTP test double models the observed 201 and
409 as well as explicitly hypothetical transport and failure sequences.

## Goals / Non-Goals

**Goals**

- Make acquisition, refusal, and finalization atomic across API instances.
- Preserve enough information to reason about a failed or interrupted request.
- Reuse the existing draft rules, portfolio access, credit check, and ERP
  transport without cross-module imports.

**Non-Goals**

- Add a distributed transaction with the ERP or introduce general-purpose
  background infrastructure.
- Implement finance release or assume an approved order is submittable through
  this sales route.

## Decisions

### D1. Serialize transitions with the existing order row lock

Use short PostgreSQL transactions for checking the exact draft snapshot,
committing price review, acquiring submission, and finalizing the result.
Share the order row lock used by draft edits. Perform ERP reads and writes
outside the transactions. In the acquisition transaction, require the
expected draft version, unchanged item snapshot, current allowed ownership
and portfolio, and the credit decision for those exact prices and quantities.
Check a persisted revision or a complete snapshot, since timestamp precision
alone can allow two edits to share the same `updatedAt`.

For F06, preserve the current public behavior and reuse the refresh and credit
rules. Bind any credit-block write to the validated draft version and recheck
authorization after refresh. A condition only on DRAFT could credit-block
a newer draft, and authorization before refresh could miss reassignment. An edit
that wins the lock invalidates the in-flight checks. A submit that wins the
lock leaves subsequent edits with a non-editable order. Row locking avoids
process-local serialization and lets PostgreSQL coordinate among instances.

### D2. Persist the submission identity before sending

Under the row lock, transition to `SUBMITTING` and commit the key, the exact
canonical serialized ERP body, and the actor's history entry together.
Use a unique high-entropy key per attempt lifecycle. Prefer a durable serialized
snapshot over rebuilding JSON from the current catalog, database row order,
or application version. If the current schema cannot represent the snapshot
and recovery metadata, use additive nullable columns. The request body is
limited to `cliente`, `itens` of `produto` and `quantidade`, and
`referenciaPortal` as the portal ID string. No portal prices are sent.

A retry from `SUBMIT_ERROR` acquires the row in the same way and uses the
existing key and immutable body. A durable attempt identifier, if stale recovery
is authorized, must fence updates by earlier workers. The persistent submission
identity is independent of that identifier. The ERP order number is saved only
after verifying the receipt matches the reference, customer, products,
quantities, arithmetic, and database amount bounds. Persist the actual ERP
prices, item subtotals and total, the ERP number, status, and history in one
transaction. The key is retained on success.

| From           | To               | Condition                                                                              |
| -------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `DRAFT`        | `DRAFT`          | Store changed prices and a review reference. Status history is unchanged.              |
| `DRAFT`        | `CREDIT_BLOCKED` | F06 identifies insufficient fresh credit for the checked version.                      |
| `DRAFT`        | `SUBMITTING`     | Authorized draft passes preflight and acquires a key and immutable body.               |
| `SUBMIT_ERROR` | `SUBMITTING`     | Authorized safe replay acquires the order with its existing key and body.              |
| `SUBMITTING`   | `SENT_TO_ERP`    | Verified ERP receipt and successful local finalization.                                |
| `SUBMITTING`   | `SUBMIT_ERROR`   | Creation outcome or receipt is unresolved. Keep the key and body.                      |
| `SUBMITTING`   | `DRAFT`          | Definitive refusal establishes that no ERP order was accepted. Clear the key and body. |

Active `SUBMITTING` and completed `SENT_TO_ERP` orders do not cause a new
creation. The other order states are excluded from the F07 sales entry point.
Each actual transition is persisted with the time and initiating actor. Local
finalization must use the current key and attempt identity and must never
overwrite a later outcome.

### D3. Bind confirmation to what was shown

A 409 `PRICE_CHANGED` saves the checked draft prices and total and returns the
changes for review. Saving prices without retaining a review requirement would
let an unconfirmed second request bypass consent. A bare `confirmPrices=true`
also cannot distinguish an earlier tab's prices from a review updated by another
request. The proposed design associates the boolean with a version of the
presented order lines and total. The review reference format needs approval.
An unconfirmed call or stale confirmation cannot submit. Refresh product prices
again on confirmation, issue a fresh 409 if any changed again, and run the
existing credit guard for the final checked total. If the total exceeds the
available credit, F06 records the block and creation never starts.

### D4. Separate transport errors from the outcome of an ERP order

The ERP adapter belongs to `src/shared/erp`. Reuse validated configuration,
authentication, timeout, rate-limit handling and Zod parsing. Use the existing
retry budget when the ERP idempotency contract makes replay safe. Short 429 or
503 honors `Retry-After`. Timeout and transient server failures use backoff.
Long rate limits defer recovery without discarding the key. A 422 classified
as definitive returns a Portuguese Problem Details message. Only allow safe
user-facing domain details and use a Portuguese fallback for generic invalid
data. Do not pass raw ERP responses to the HTTP boundary or logs.

| ERP result                                         | Portal handling                                                                                             |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Verified acceptance                                | Save the receipt and move to `SENT_TO_ERP`.                                                                 |
| 429 or 503                                         | Retry as allowed by delay, budget, and verified replay rules.                                               |
| Timeout, network failure, 5xx, or unusable receipt | Acceptance is unknown. Keep key and body and replay only when safe.                                         |
| Exhausted transient attempts                       | Return 502 `SUBMIT_ERROR` and keep the durable submission identity.                                         |
| 400, 401, or 409 during creation                   | Avoid immediate retry and preserve the identity for diagnosis. ERP 409 raises a key/body consistency issue. |
| 422 with definitive non-acceptance                 | Report a Portuguese refusal and clear key and body in the same transaction that returns to DRAFT.           |
| 422 after a possibly accepted attempt              | Keep the order unresolved unless the ERP contract proves the earlier attempt created nothing.               |

On the first attempt, a definitive 422 requires an authoritative guarantee of
no side effect. On a later attempt, the status code alone cannot resolve the
earlier outcome. Existing `withRetry` exposes the last failure. Order creation
must preserve whether any previous attempt could have been accepted, including
across process failure, unless the ERP contract makes this history redundant.

## Risks / Trade-offs

| Failure window                                                  | Required handling                                                                                                                                                          |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before acquisition commits                                      | No request is sent. A new preflight can proceed safely.                                                                                                                    |
| After acquisition commits, before dispatch                      | The row can remain SUBMITTING. After process failure the row alone cannot prove whether dispatch took place.                                                               |
| After dispatch, before receiving a usable response              | Treat ERP acceptance as possible. Retain key and body.                                                                                                                     |
| After receiving acceptance, before the local success commits    | Recover the original receipt with a safe replay or reconciliation. Never regenerate the key.                                                                               |
| After successful local commit, before replying to the client    | A repeated call observes the local sent status and number and makes no ERP call.                                                                                           |
| After receiving a refusal, before the local draft reset commits | Recover or verify the refusal using the same key. An interrupted local write is not permission to clear identity.                                                          |
| Stale SUBMITTING worker resumes                                 | A status check without fencing could overwrite a later result. A new worker may replay only with the same key and must fence earlier local finalization.                   |
| Retention window elapses or key scope changes                   | Stop automatic replay. `GET /v1/pedidos/{numero}` requires a number and the documented list has no reference filter. No authoritative absence test by portal ID was found. |
| ERP changes price or credit after preflight                     | The ERP applies its current prices and the receipt is authoritative for persisted amounts. The create contract offers no expected-price field or credit reservation.       |
| A new F05 draft is created while the old one is submitting      | A later 422 can restore the old draft alongside a second draft for the same owner and customer. Resolve the coordination rule with F05 before implementation.              |

A PostgreSQL transaction spanning external HTTP would hold write locks during
retries and still could not roll back an ERP order. A new key on each attempt
would relocate the failure to duplicate orders. A fixed key based only on the
portal order ID would prevent retry with an edited body after a definitive
refusal. A timer that resets `SUBMITTING` without checking the replay window
would allow a stale or interrupted request to create a duplicate.

## Migration Plan

If persistent submission data and a draft revision are added, create a new
additive migration and apply it before deploying the application that needs
them. Existing drafts remain usable. Treat any existing key without a proven
matching snapshot as unresolved. An application rollback disables the new
route and retains submitted orders, submission evidence, and history. Preserve
the added persistence while any outcome is unresolved.

## Decisions required before release

- **Recovery policy.** The observed replay supports the same-key retry
  behavior. A verified retention policy or an authoritative reconciliation
  path is still needed for stale orders and arbitrary delayed retries.
  Reconcile fresh credit with a replay that might return an existing order or
  create one for the first time.
- **Portal contract.** Confirm the review reference and error payloads,
  including the already-sent response. Determine what the F05 create-draft
  route should do while an existing order might return to DRAFT. The original
  Sprint 2 answers and DocuData entry were unavailable.
- **ADR numbering.** ADRs 0008 and 0009 already exist. The repository's next
  number is 0010. Proposed ADR title for review is “Persist ERP order
  submission identity before dispatch.”

## GREEN implementation boundaries

- **Price confirmation.** The optional `priceReviewId` identifies the exact
  persisted review and draft revision. The server continues accepting the
  existing boolean-only confirmation for an unsuperseded first review issued
  to the same actor. After repricing, a draft edit, or a different reviewer
  supersedes it, ambiguous confirmations return the current review with 409.
  A client can submit the optional ID alongside `confirmPrices: true`. Review
  this additive contract before relying on it in the portal.
- **User retry.** Application retries inside the original request follow the
  confirmed same-key behavior and the ERP client's retry budget. A later
  request may replay only within an operator-configured, externally verified
  window measured from the start of the original submission. Without a
  configured window, or if it expires, the route preserves `SUBMIT_ERROR`
  and the original identity for reconciliation. No retention interval is
  inferred from the December experiment. The service refreshes the customer's
  portfolio, active status, and credit before a user retry and checks credit
  against the greater of the original total and the current ERP quote. This
  check prevents dispatch when fresh credit is insufficient and keeps the
  original identity. Preserve the same ERP team namespace across instances and
  configuration changes while replay is enabled. The elapsed-time check bounds
  local dispatch. It cannot verify when the ERP receives the request. The
  stock in-request retry budget includes up to four 60-second attempts
  separated by up to three 300-second waits, depending on the errors. It does
  not substitute for an ERP retention commitment. The ERP POST can either replay or create for the first
  time, and its actual price is authoritative. Reconciliation of an already
  accepted order when current credit or catalog blocks replay remains open.
- **Definitive refusal with another editable draft.** Take the same seller and
  customer advisory lock as draft creation. If another DRAFT or CREDIT_BLOCKED
  order exists, retain both orders, record `SUBMIT_ERROR` with a definitive
  refusal marker, and preserve the submission identity. Ordinary retry cannot
  send it. The first request still reports the ERP refusal in Portuguese.
  Resolution of the extra draft remains a product decision.
- **Interrupted worker.** Ordinary submit always rejects `SUBMITTING`.
  A caught local finalization failure attempts to persist `SUBMIT_ERROR` with
  the same identity. If that write fails or the process stops, the existing
  persisted state requires reconciliation. A timer cannot prove non-acceptance.

A successful transition into `SUBMITTING` advances the same order revision
used by the F05 draft edits. If a competing request restores `DRAFT` or
`SUBMIT_ERROR` before a preflight finishes, the stale snapshot cannot
acquire again even if the status and key match its original read.
