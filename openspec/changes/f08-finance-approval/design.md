## Context

`OrderSubmissionService` (F07, ADR 0011) sends an order: it reads ERP prices,
refreshes the customer, then inside one locked transaction checks status,
active customer, price review, and credit (ADR 0008, `customer-credit.ts`),
and acquires the submission (`SUBMITTING`, key, exact payload) before calling
the ERP. Only `DRAFT` and `SUBMIT_ERROR` are submittable, and access is the
order's seller or the manager. `OrderStatusHistory` already has `note`.

## Goals / Non-Goals

**Goals:** reuse the F07 send for approval without duplicating its rules;
keep RN-07 (one ERP order) and RN-12 (every change recorded); never leave an
order `APPROVED` without an acquired send.

**Non-Goals:** screens (#35), expiry, maximum amount, cancellation,
notifications.

## Decisions

### D1. Approval is a mode of the existing submission service

`OrderSubmissionService` gains `approve(principal, orderId, body)` that shares
`lookupPrices`, `refreshCustomer`, `acquire`, `review`, and `dispatch`. In
approval mode `acquire` requires finance and `AWAITING_FINANCE` instead of
seller/manager and `DRAFT`/`SUBMIT_ERROR`, and treats a credit refusal as
allowed. Inactive customer, ERP unavailable, inactive product, and price review
keep their F07 answers. Rejected: a separate approval service calling the ERP
client (duplicates RN-04/05/07 rules, against ADR 0011).

### D2. Approval and acquisition commit together

In the same locked transaction the order goes `AWAITING_FINANCE` → `APPROVED`
(note: none; `financeDecisionByUserId`, `financeDecisionAt` set) →
`SUBMITTING`. Any stop before that (422, price review) throws before writing,
so the order stays `AWAITING_FINANCE`. Two concurrent approvals serialize on the
row lock; the second sees `SUBMITTING` and gets 409. Rejected: committing
`APPROVED` first and sending later (an approved order could be left unsent, and
a later call would need its own retry rules).

### D3. The credit bypass applies only to a replay of the approved send

`acquire` skips the credit-limit rule when the order is `SUBMIT_ERROR`, is
being replayed with its stored key and payload, and `financeDecisionAt` is set.
An ERP refusal returns the order to `DRAFT` (F07), so a changed order passes
the credit rule again. Rejected: skipping credit for any order with
`financeDecisionAt` (a reopened draft could change items and bypass RN-03).

### D4. History records each step's real "from"

The locked transition currently writes `from` as the status read at lock time.
With two transitions in one transaction it tracks the status after each write,
so the history reads `AWAITING_FINANCE` → `APPROVED` → `SUBMITTING`.

### D5. Forward and refusal are small locked transitions

Forward (seller owner or manager; 404 for another seller's order, as the task
asks) and refusal (finance) lock the row, check the status, write the order
fields and one history row with the note. Bodies are validated with Zod
(1–500 characters after trimming).

### D6. Queue reads the shared credit rule

`GET /finance/queue` reads awaiting orders with customer credit data and
computes the available limit with `calculateCustomerCredit` (ADR 0008), so the
queue and the credit guard never disagree. The forward time is the latest
`AWAITING_FINANCE` history row.

### D7. Additive migration

`Order` gains nullable `forwardJustification`, `refusalReason`,
`financeDecisionByUserId` (FK to `User`, restrict), and `financeDecisionAt`.
Existing rows stay valid; no applied migration changes.

## Risks / Trade-offs

- [Approval waits for the ERP call] → same as the seller's send (US-007); the
  outcome is `SENT_TO_ERP` or `SUBMIT_ERROR`, never an unsent `APPROVED`.
- [Finance sees the ERP price review] → the review is bound to the user who
  saw it, as in F07, so the seller's earlier review cannot be reused.
