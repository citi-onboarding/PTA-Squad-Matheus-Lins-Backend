---
title: ADR-0007
status: accepted
date: 2026-11-29
owners: [FlavioNorberto]
tags: [orders, data-model, f05, us-005, us-008, rn-05, rn-06, rn-07, rn-12]
supersedes: null
superseded_by: null
---

# 0007: Orders keep frozen prices, optional unique ERP identifiers, and an undeletable history

## Context

F05 (US-005) starts the order flow, and every later order feature — drafts,
credit blocking (RN-03), finance approval (US-008), and sending to the ERP
(RN-07) — builds on the same tables. Once real orders exist, changing how they
are keyed, priced, or audited needs data migrations, so the shape is decided
once here.

Forces:

- The ERP sync overwrites `Product.listPriceCents` every hour, but an order must
  keep the price it was built and sent with (RN-05).
- One portal order creates at most one ERP order, even after double clicks,
  reloads, or retries (RN-07); drafts do not have an ERP number or a submission
  key yet.
- Every status change records date, time, and user, and some changes are made
  by the system, not a person (RN-12).
- Prisma's default for an optional relation is `SetNull`, which would silently
  erase the author of a history entry when the user is deleted.

## Decision

- `Order` references `Customer.code` and `User.id` (seller), and stores
  `status` (`OrderStatus`: `DRAFT`, `CREDIT_BLOCKED`, `SUBMITTING`,
  `SENT_TO_ERP`, `SUBMIT_ERROR`, `AWAITING_FINANCE`, `APPROVED`, `REJECTED`;
  default `DRAFT`), `source` (`OrderSource`: `PORTAL`, `PDF`; default `PORTAL`),
  and `totalCents`.
- `OrderItem` stores `quantity`, `unitPriceCents`, and `subtotalCents` as
  written; they never follow later product price changes. One line per product
  per order: unique (`orderId`, `productCode`) (RN-06).
- `Order.submissionKey` and `Order.erpOrderNumber` are nullable and unique; the
  database, not the application, rejects a repeated value (RN-07).
- `OrderStatusHistory` stores `from` (null on creation), `to`, `userId` (null
  means "System"), `note`, and `at`.
- Every relation of the three tables is `onDelete: Restrict`, stated
  explicitly. An order with items or history, and any customer, product, or user
  referenced by them, cannot be deleted.
- Quantity above zero and at most 50 items (RN-06) are API rules of the order
  routes, not database constraints.
- Integer cents and English names, as in ADR-0004.

## Consequences

### Positive

- Submitted orders and their history keep their values whatever the ERP sync
  later changes.
- Idempotency (RN-07) is enforced even under concurrent retries.
- The audit trail cannot be lost by deleting a user, a product, or an order.
- Later order features add behavior without migrating existing orders.

### Negative

- `totalCents` and `subtotalCents` duplicate what items could compute; the order
  features must keep them consistent and test it.
- Discarding a draft cannot be a delete; the draft task must use a status or
  another explicit rule.
- Deleting test or seed data must follow the reference order.
- A new status requires an additive enum migration.

## Alternatives considered

### Compute prices and totals on read

Read the current product price and sum the items when needed. Rejected: the
order would change with the catalog, breaking RN-05 and the audit trail.

### Cascade deletes from the order

Delete items and history with their order, which makes discarding drafts simple.
Rejected: it allows erasing audit records (RN-12).

### Uniqueness checked by the application

Look up the submission key before saving. Rejected: two concurrent requests can
both pass the check; only a unique index is safe.

### Quantity and item-count checks in the database

Rejected: Prisma cannot express them, a 50-item limit is not a row-level check,
and the API must return field errors as Problem Details anyway.

## References

- OpenSpec change `openspec/changes/f05-order-model/` (specs `order-records` and
  `product-catalog`).
- `docs/changes/f05-order-model.md`.
- Migration `prisma/migrations/20261129203149_order_model/`.
- ADR-0002 (base data model), ADR-0004 (English names with ERP mapping).
