## Context

See proposal.md for the motivation and specs/order-tracking/spec.md for the
behavior. The orders module already holds order access rules
(`order-access.ts`), the order read used by `GET /orders/:id` (F05), and the
status trail written by F05 and F07 (`OrderStatusHistory`, with optional user
and note). `Order` already stores `source`, `erpOrderNumber`, `createdAt`, and
the creator (`sellerUserId`, a `User` with `name`), and `Customer` stores
`legalName` and `sellerCode`; both are indexed by `customerCode` and
`sellerUserId`. Customer portfolio rules live in `src/shared/customer-portfolio.ts`.

## Goals / Non-Goals

**Goals:**

- One read rule for detail and history, so the two can never disagree.
- `canEdit` computed by the API with the same rules that editing and
  submission enforce, so the portal never re-implements permissions.
- Additive contract change only: existing `OrderDetail` consumers keep working.

**Non-Goals:**

- No change to who may edit or submit.
- No search index, accent folding, or pagination.

## Decisions

1. **Stay inside `src/modules/orders/`.** The listing and history read the same
   aggregate and reuse its access rules; a separate module could not import
   them (modules do not import modules). New files: `order-tracking.service.ts`,
   `order-tracking.repository.ts`, `order-tracking.schemas.ts`; the routes join
   the existing `/orders` router. _Alternative:_ a new `order-tracking` module
   — rejected because it would duplicate `order-access.ts`.

2. **The read rule takes the customer's seller code.** `canReadOrder` becomes
   "manager or finance; or a seller who created the order; or a seller whose
   portfolio is the customer's seller code". `canEdit` is
   `canEditOrder(principal, order) && canAccessCustomer(principal, customer)`,
   the exact pair that item edits (F05) and submission (F07) check today.
   _Alternative:_ return the raw role and creator and let the portal decide —
   rejected: RN-08 says the API enforces authorization, and the rule would be
   copied in two places.

3. **The listing scope is a query filter, not a post-filter.** The repository
   receives a scope `{ createdBy: userId, portfolio?: sellerCode }` and builds
   `OR(sellerUserId = id, customer.sellerCode = code)`, plus the `q`, `status`,
   and `customerCode` filters, ordered by `createdAt DESC, id DESC`. Managers
   get `{ createdBy }` only. Finance and admin are refused by
   `requireRole("SELLER", "MANAGER")` before the service runs. A seller with no
   seller code gets only the orders they created (same as
   `customerPortfolio`). _Alternative:_ load and filter in memory — rejected:
   it reads other portfolios' rows only to drop them.

4. **`q` uses case-insensitive `contains` on legal name and code.** Prisma's
   `mode: "insensitive"` maps to `ILIKE` in PostgreSQL. Accent folding
   (`unaccent`) is left out: it needs an extension and a migration for a gain the
   task does not ask for.

5. **Detail fields come from the existing read.** `readOrder` adds
   `source`, `erpOrderNumber`, `createdAt`, the creator's `id` and `name`, and the
   customer's `legalName` to the same single query, so create, item, and read
   responses share one serializer. The extra fields are additive.

6. **History is ordered by `at`, then `id`.** Entries written in the same
   transaction can share a timestamp; `id` keeps their write order.

7. **Responses are validated before sending.** A response that breaks its Zod
   schema becomes a logged 500, as the existing order routes do.

## Risks / Trade-offs

- [No pagination; a seller's list grows over time] → about 120 customers and
  week-scale volume; filters narrow it, and US-010 or a later change can add
  pagination without breaking the contract (an `items` array leaves room for a
  cursor).
- [Legacy spreadsheet orders (PR #17) may land as `Order` rows] → if they do,
  they follow the same rules and appear in the list; the PR #17 review decides
  whether they are portal orders.
- [Accent-insensitive search is missing ("Sao" does not find "São")] → recorded
  as a known limit; codes and unaccented fragments still match.
- [A manager sees only the orders she created in the listing] → provisional
  decision of 2026-12-03 (US-010 out of scope); she still reads any order by id.

## Migration Plan

No migration. Deploy is a normal release; rollback is the previous image, since
no data changes.
