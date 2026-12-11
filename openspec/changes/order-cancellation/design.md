## Context

`OrderDraftService` (F05) changes items inside `editOrder`, a short transaction
holding the order row lock, after `canEditOrder` and `canAccessCustomer`
(`order-access.ts`, RN-08). `findEditableDraft` treats `DRAFT` and
`CREDIT_BLOCKED` as the customer's draft for the builder and the PDF
confirmation (#18). Item edits accept only those two statuses, and the send
(F07) only `DRAFT` and `SUBMIT_ERROR`. ADR-0007 already requires discarding a
draft through a status, never a delete. This branch is cut from
`feat/f08-finance-approval` (#34), which also edits the tracked statuses.

## Goals / Non-Goals

**Goals:** one route that cancels under the same access rules as item edits;
no new rule for the builder, the PDF confirmation, edits, or the send.

**Non-Goals:** the screens, cancelling in the ERP, reopening.

## Decisions

### D1. Cancel is an order-draft operation under the row lock

`OrderDraftService.cancel` locks the order (`editOrder`), checks access with
`canEditOrder` and `canAccessCustomer`, then the status, and writes the status
and one history row with the trimmed reason as note (null when absent). A
seller who did not create the order gets 404 instead of 403, as the task asks.
Rejected: a separate service or repository (would duplicate the access check
against the task's constraint).

### D2. Leaving the builder needs no new rule

`findEditableDraft` already selects only `DRAFT` and `CREDIT_BLOCKED`; item
edits and the send already refuse other statuses with 409. Tests prove the
cancelled order follows these existing rules.

### D3. Additive enum migration

`ALTER TYPE "OrderStatus" ADD VALUE 'CANCELLED'` in a new migration. PostgreSQL
adds enum values without rewriting rows; the existing rows stay valid.

## Risks / Trade-offs

- [A customer moved to another portfolio] → the seller who created the draft
  can no longer cancel it (403), same as item edits; the manager can.
- [Two concurrent requests, cancel and send] → both lock the row; whichever
  runs second sees the new status and gets 409.
