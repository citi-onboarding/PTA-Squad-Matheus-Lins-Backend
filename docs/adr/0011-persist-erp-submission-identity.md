---
title: ADR-0011
status: proposed
date: 2026-12-02
owners: []
tags: [f07, us-007, rn-07, orders, erp]
supersedes: null
superseded_by: null
---

# 0011: Persist ERP submission identity before dispatch

## Context

US-007 and RN-07 require at most one ERP order per portal order despite
concurrency and lost responses. PostgreSQL and the ERP cannot commit together.
ADR 0007 provides nullable unique submission and ERP identifiers.

The project manager reported Thiago's 2026-12-01 experiment. Identical key and
body returned 201 with the original receipt, while changed content under the
same key returned 409. The ERP listing contained one order for the portal
reference. The trial did not measure retention, concurrent POST behavior at the
ERP, or whether a 422 on replay establishes absence of prior acceptance.

## Decision

Commit SUBMITTING, the key, exact serialized payload, and actor history before
dispatch. Serialize acquisition against edits and competing instances with a
short PostgreSQL transaction and a revision check. Finalize the verified
receipt and actual prices in a separate atomic transaction.

Retain the original identity after ambiguous failures. Use the same bytes and
key on permitted retries. Clear both only when a definitive refusal returns
the order to DRAFT. If an editable sibling exists, preserve both orders and
hold the refused submission for resolution. Share F05's owner/customer lock
with draft creation when checking for that sibling.

## Consequences

### Positive

- A lost response or failed local finalization preserves evidence needed for
  recovery.
- Overlapping requests cannot acquire the same revision, even if the first
  request returns to the original status.

### Negative

- The stock automatic retry budget is a transport policy. Safe deployment
  still depends on confirming that ERP retention covers that budget and that
  instances share the same ERP team namespace.
- A later user retry follows the official same-key and same-body decision.
  A configured window is optional. Current authorization, prices, and credit
  are checked before dispatch. A replay can either recover an existing receipt or
  create for the first time. The ERP provides no price or credit reservation.
- Interrupted SUBMITTING and refused submissions with an editable sibling
  require an agreed reconciliation procedure.
- The optional price review ID identifies superseding reviews. Boolean-only
  compatibility for the first unchanged review assumes the client received it.

## Alternatives considered

### Hold a database transaction during the ERP request

This would increase lock duration. A rollback would leave any upstream
acceptance in place.

### Generate another key after a timeout

The upstream outcome is unknown. A second key could create a duplicate order.

### Automatically recover stale SUBMITTING after a timer

Elapsed time cannot establish non-acceptance or key retention. Recovery awaits
an authoritative procedure.

## References

- [ADR 0007](0007-order-data-model.md)
- [F07 design and experiment record](../../openspec/changes/f07-order-submission/design.md)
- [F07 change summary](../changes/f07-order-submission.md)
