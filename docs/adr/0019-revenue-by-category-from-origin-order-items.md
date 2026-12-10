---
title: ADR-0019
status: proposed
date: 2026-12-09
owners: [Flávio Norberto Marques de Santana]
tags: [F15, US-015, RN-09, RN-17, revenue, dashboard]
supersedes: null
superseded_by: null
---

# 0019: Revenue by category allocates each receivable over the items of its origin order, within its own source

## Context

Revenue is the sum of the receivables issued in a period, from the spreadsheets
before 2026-10-01 and from the ERP from then on (ADR 0013). The month detail of
the dashboard (F15, US-015) also has to show which product categories the
revenue came from. A receivable carries no product: it has only an amount and,
depending on its source, the number of the order it was issued for.

The portal stores the origin orders without a foreign key to the receivable:

- a spreadsheet receivable has `legacyOrderNumber`, which matches the legacy
  order lines (`LegacyOrderLine`), unique by order number and product, with a
  line total and an `INVOICED` or `CANCELLED` status;
- an ERP receivable has `erpOrderNumber`, which matches at most one portal order
  (`Order.erpOrderNumber` is unique) and its items with their subtotals.

Two facts of the real data make a naive match wrong. October 2026 ERP order
numbers coincide with April 2025 legacy order numbers, and the same ERP order
number belongs to two customers in 16 of 265 cases (F26 change summary). The
portal does not synchronize the items of ERP orders, so in the 2026-12-01 data
no ERP receivable had a portal order.

Without one stated rule, each consumer that splits revenue by category could
match orders differently, round differently, and show category totals that do
not add up to the revenue.

## Decision

The revenue of a receivable is split over the product categories of the items
of its origin order:

- a spreadsheet receivable uses the `INVOICED` legacy lines with its legacy
  order number and its customer; cancelled lines are left out;
- an ERP receivable uses the items of the portal order with its ERP order number
  and its customer;
- a receivable is never matched with an order of the other source or of another
  customer.

The amount is split in proportion to the item value (the legacy line total, the
portal item subtotal), each share rounded down to whole cents, computed without
floating point. The remaining cents go to the item of largest value; on a tie,
to the lowest product code by code point. The category is the current category
of the product.

A receivable without such items, or whose items add up to zero, goes to the
category `"Sem categoria identificada"`. The categories of a set of receivables
therefore always add up to its revenue.

The rule lives in the pure function `allocateReceivable` of the dashboard
module (`src/modules/dashboard/dashboard.allocation.ts`) and the matching in the
dashboard repository. A later consumer in another module must follow this
decision and move the function to `src/shared` instead of copying it.

## Consequences

### Positive

- Category totals always equal the revenue, to the cent, whatever the item
  values are.
- The October/April number collision and the repeated ERP order numbers can
  never move revenue to the wrong order or customer.
- The result does not depend on the order of the items or on the server locale.
- Each installment of an order is split by the same proportions as the order.

### Negative

- Until ERP order items are synchronized, almost all revenue from 2026-10 on
  falls under `"Sem categoria identificada"`. Bringing those items is a
  separate task; when it lands, this rule applies to them without change.
- The current product category is used for past revenue, as the current seller
  is (ADR 0013): a product moved to another category moves its history too.
- A legacy order whose lines are all cancelled but still has a receivable shows
  that revenue without a category.
- The remainder rule gives at most a few cents per receivable to the largest
  item instead of distributing them by largest fractional part.

## Alternatives considered

### Largest remainder method

Distribute the remaining cents one by one to the items with the largest
fractional parts. It is slightly fairer, but harder to explain to the manager
and to test by hand, and the difference is at most a few cents per receivable.
The card fixed the remainder on the largest item.

### Allocate by quantity instead of value

Categories with many cheap items would receive revenue they did not bring.

### Match receivables to orders by number only

October ERP numbers would pick April legacy orders, and a repeated ERP number
would pick another customer's order. Matching by source and customer avoids
both.

### Store the allocation in the database

Precomputing category totals needs a table, a migration, and a refresh after
every sync and load. The measured response time with the full history (at most
291 ms for the whole range, 59 ms for a month) does not justify it.

### A Prisma relation between receivables and orders

It needs a migration for a link that is not a real foreign key, since order
numbers alone are not unique, and it would hide the matching rule in the schema.

## References

- [F15 change summary](../changes/f15-monthly-revenue.md)
- [OpenSpec design, D4 and D5](../../openspec/changes/f15-monthly-revenue/design.md)
- [Sales dashboard delta specification](../../openspec/changes/f15-monthly-revenue/specs/sales-dashboard/spec.md)
- [ADR 0013: revenue from issued receivables](0013-revenue-from-issued-receivables.md)
- [ADR 0010: history load module](0010-history-load-module.md)
- [F26 change summary: ERP order numbers](../changes/f26-churn-features.md)
