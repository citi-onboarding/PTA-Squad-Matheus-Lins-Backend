---
change_id: f05-order-draft
date: 2026-11-30
status: in-progress
owners: [thiagoac07]
tags: [f05, us-005, rn-02, rn-04, rn-05, rn-06, rn-08, rn-12, orders]
related_adrs: []
openspec_change: openspec/changes/f05-order-draft/
---

# Order draft API: create the draft and edit its items

## Objective

Let the seller build an order with ERP products and list prices, saved as a draft, with no typed price and no repeated item, always showing the total against the available limit (F05, US-005, RN-02, RN-04, RN-05, RN-06, RN-08, RN-12).

## Change made

- **Module `src/modules/orders`:**
  - `order-draft.rules.ts`: pure item rules (`planAdd`, `planChange`, `planRemove`, subtotal, total; 50 items; 1–9999 units);
  - `order-access.ts`: role and owner access;
  - `orders.repository.ts`: `OrderRepository` and `PrismaOrderRepository`;
  - `orders.service.ts`: `OrderDraftService` and `OrderRuleError`;
  - `orders.schemas.ts`: Zod schemas registered in OpenAPI;
  - `orders.routes.ts`: the five routes and the rule-error mapping.
- **Transactions:**
  - draft creation takes `pg_advisory_xact_lock` per user and customer before looking for an open draft, so concurrent requests create one;
  - item changes lock the order row (`SELECT … FOR UPDATE`), recompute the total from the stored lines, set `updatedAt`, and return a CREDIT_BLOCKED order to DRAFT with a history entry.
- **App:** `createApp` mounts `/orders` and accepts `orderRepository?` for tests.
- **Contract:** `openapi.json` was regenerated with `/orders`, `/orders/{id}`, `/orders/{id}/items`, and `/orders/{id}/items/{productCode}`.

## Resulting behavior

- `POST /orders {customerCode}`:
  - **201** with a new DRAFT and a history entry to DRAFT with the user and time;
  - **200** with the user's open DRAFT or CREDIT_BLOCKED order for that customer; no new order is created, also on a double click, so one draft stays in progress per user and customer;
  - **422** for a customer that is not ACTIVE; **404** for an unknown one;
  - **403** for finance and admin, and for a seller outside the customer's portfolio; managers create for any customer.
- `POST /orders/:id/items {productCode, quantity}`:
  - copies the current list price (RN-05) and computes the subtotal;
  - a repeated product adds to its line;
  - **422** for a 51st distinct product, with `"O pedido pode ter no máximo 50 itens."` (RN-06);
  - **422** for an inactive product (RN-04); **404** for an unknown one;
  - **400** when a line would pass 9999 units;
  - **422** when a line subtotal or the order total would pass 2147483647 cents, the largest amount the `Int` columns store (for example 9999 units at 214771 cents), instead of a database 500.
- `PATCH /orders/:id/items/:productCode {quantity}`: sets the quantity with the current list price. `DELETE` removes the line physically. A product not in the order answers **404**; changing a product that became inactive answers **422**, and the line can still be deleted.
- **Every item change:**
  - quantity 0, negative, decimal, or not a number → **400**;
  - **409** unless the order is DRAFT or CREDIT_BLOCKED; a CREDIT_BLOCKED order returns to DRAFT with a history entry (RN-12);
  - **422** when the customer is no longer ACTIVE;
  - total, available limit, excess, and `updatedAt` are recalculated.
- `GET /orders/:id` returns:
  - the items (code, description, unit, quantity, unit price, subtotal) and the status;
  - the total and `updatedAt`;
  - the available limit (shared F04 rule over OPEN and OVERDUE receivables) and the excess `max(0, total − limit)`.
- **Stored data outside the order contract:** a generic **500** Problem Details, logged by the shared handler, never a client 400.
- **Access:**
  - sellers read and change only their own orders (otherwise **403**);
  - a seller whose draft belongs to a customer that left their portfolio still reads it, but every item change answers **403** (RN-08);
  - managers read and change any order (PRD 4.2: everything a seller can do, for every customer); finance reads any order; admins have no access;
  - **401** without a session; **404** for a missing order.

## Impact

- **API:** five new authenticated routes; existing routes are unchanged.
- **Database:** no migration. Uses the F05 order model (ADR 0007): `Order`, `OrderItem`, and `OrderStatusHistory`.
- **Other changes:**
  - complements F06 (PR #12), which moves DRAFT to CREDIT_BLOCKED at submission and never unblocks; editing here returns the order to DRAFT;
  - both changes add files under `src/modules/orders/` with different names, and only the `docs/changes/README.md` index row may need a trivial merge.
- **Rollout and rollback:** deploy and roll back with the code and `openapi.json`. There is no migration and the routes are new, so reverting removes them; drafts created meanwhile stay as inert rows of the existing order tables.
- **Risks:**
  - the available limit uses stored receivables (up to one hour old); F06 re-checks the ERP at submission;
  - advisory locks are PostgreSQL-specific, which matches ADR 0001.

## Validations executed

| Command                                                                                                 | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec openspec validate f05-order-draft --strict`                                                  | `Change 'f05-order-draft' is valid`                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Red: `pnpm test`, integration suite                                                                     | 46 new unit and HTTP tests failed on assertions (for example `expected 201 "Created", got 404 "Not Found"`), and 6 repository integration tests failed with `Not implemented`; the tests that passed on stubs were refusal cases                                                                                                                                                                                                                                                 |
| Green: order unit and HTTP tests                                                                        | `Tests 53 passed (53)`; repository integration `Tests 6 passed (6)`, including two simultaneous creations producing one draft                                                                                                                                                                                                                                                                                                                                                    |
| Self-review fixes (Red → Green)                                                                         | Before the fixes, 5 new tests failed: two maximum-amount rule tests, the HTTP 422 for 9999 × 214771 cents, the 500 for a response outside the contract (answered 400), and the repository reuse of a CREDIT_BLOCKED order. After the fixes: order tests `62 passed` (63 after the second review added the inactive-product PATCH test), repository integration `7 passed`. The list-price, repeated-at-50, SENT_TO_ERP 409, and item-route 401 tests passed on existing behavior |
| `pnpm verify` (typecheck, lint, tests, architecture, `openspec validate --all --strict`, OpenAPI check) | exit code 0; `Tests 331 passed (331)`; architecture `3 passed`; `Totals: 10 passed, 0 failed (10 items)`                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm test:coverage`                                                                                    | `Tests 331 passed`; all files 98.13% statements, 97.29% branches                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm test:integration` (Testcontainers Postgres, Docker)                                               | `Test Files 8 passed (8)`, `Tests 99 passed (99)`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm build`                                                                                            | exit code 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm openapi:check`                                                                                    | exit code 0 after `pnpm openapi:generate`                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm format:check`                                                                                     | All files of this change pass `prettier --check`. On this Windows checkout the full command lists 54 pre-existing files that are CRLF only in the working tree; none belong to this change.                                                                                                                                                                                                                                                                                      |

`pnpm test:container` was not run: no delivery, migration, or container behavior changed.

## Related artifacts

- Proposal: `openspec/changes/f05-order-draft/proposal.md`
- Specification: `openspec/changes/f05-order-draft/specs/order-draft/spec.md`
- Design: `openspec/changes/f05-order-draft/design.md`
- Tasks: `openspec/changes/f05-order-draft/tasks.md`
- ADR: Not applicable. The change applies the existing order model (ADR 0007) and the shared credit and portfolio rules (ADR 0008). The locks are local implementation choices inside the repository, and there is no new boundary, dependency, or hard-to-reverse decision.

## Usage

```http
POST /orders                      { "customerCode": "C0016" }
POST /orders/12/items             { "productCode": "P0101", "quantity": 3 }
PATCH /orders/12/items/P0101      { "quantity": 5 }
DELETE /orders/12/items/P0101
GET /orders/12
```

Every request sends `Authorization: Bearer <token>`. Item routes answer 200 with the same detail as `GET /orders/:id`.

## Implementation notes

- The quantity range is checked twice:
  - at the HTTP boundary (Zod), which rejects 0, negative, decimal, and non-number values with 400;
  - in `planAdd`, which rejects a line sum above 9999 with 400.
- `changeItem` answers 404 for a product that is not in the order before looking up its price, so an inactive product absent from the order is 404, not 422.
- The HTTP tests use an in-memory `OrderRepository`; the Prisma behavior (locks, upserts, totals, history) is covered by `orders.repository.integration.test.ts`.
- The portfolio is checked again on every item change, not only at creation. The ERP submission task must check it too: otherwise a seller could still send the order of a customer that left their portfolio.
