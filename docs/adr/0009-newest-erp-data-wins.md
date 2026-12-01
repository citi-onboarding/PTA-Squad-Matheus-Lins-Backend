---
title: ADR-0009
status: proposed
date: 2026-12-01
owners: [Flávio Norberto Marques de Santana]
tags: [F02, F06, US-002, US-006, RN-01, RN-02, RN-09, erp, concurrency]
supersedes: null
superseded_by: null
---

# 0009: Stored ERP data is only replaced by ERP data at least as new

## Context

Until F06, the scheduled ERP sync was the only writer of customers and
receivables, and the `SyncRun` lock of ADR 0006 kept two runs from
overlapping. F06 (US-006) adds a second writer: at order submission, the
customer refresh re-reads one customer and its receivables from the ERP and
stores them before the credit decision. The refresh does not take the sync lock,
because a submission must not wait minutes for a running sync.

With two writers, the last write won, even when it carried older data. A sync
that read a customer as ACTIVE, followed by a refresh that read and stored it as
BLOCKED, could end with the sync writing ACTIVE back. The stored state could
stay wrong until the record changed again in the ERP, and later credit decisions
(RN-01, RN-02) and the customer screens would read it.

Every ERP customer and receivable carries `atualizadoEm`, stored as
`erpUpdatedAt`. Receivables loaded from the legacy spreadsheets have no ERP
update time, and the ERP must still win over them (RN-09).

## Decision

A stored customer or receivable is updated only by ERP data whose update time is
the same as or later than the stored `erpUpdatedAt`. Missing records are always
inserted. A receivable without `erpUpdatedAt` (spreadsheet source) is always
overwritten by the ERP. Equal times update, so re-running a sync keeps working.

The rule lives in the erp-sync write methods (`saveCustomers`,
`saveReceivables`, and the refresh's `saveCustomerWithReceivables`), so every
writer of ERP data goes through it. Each write stays all-or-nothing for its
batch. The refresh stores and reads back the customer and its unpaid
receivables in one transaction and decides with what is stored, so a newer row
written by a concurrent sync wins.

Future writers of ERP customers or receivables, such as the customer Refresh
button, must use these methods instead of writing the tables directly.
Products have a single writer and are not covered.

## Consequences

### Positive

- The sync and the refresh can run at the same time without putting older ERP
  data back.
- A credit decision at submission is made on exactly the data stored for it.
- No migration: `erpUpdatedAt` already exists.

### Negative

- Each write is an insert of missing records plus one conditional update per
  record, instead of one upsert per record.
- A record the ERP corrects with an older `atualizadoEm` would be ignored. The
  ERP contract does not move `atualizadoEm` backwards, so this is accepted.
- A record skipped because a newer one is stored still counts as stored in the
  sync run counts.

## Alternatives considered

### The refresh takes the SyncRun lock

It would serialize the two writers, but a submission would wait for, or fail
on, a running sync that can take minutes.

### One `INSERT … ON CONFLICT … DO UPDATE … WHERE` statement per batch

It would apply the same rule in one statement, but through raw SQL that
bypasses the Prisma client's typing for every column. The batches (one ERP page,
or one customer at refresh) do not need it.

### Keep last-write-wins

It is simpler, but it lets a stale sync undo a refresh, which is what F06 must
prevent.

## References

- OpenSpec change: `openspec/changes/f06-credit-guard/` (design D8; delta
  `specs/erp-data-synchronization/spec.md`)
- Change summary: `docs/changes/f06-credit-guard.md`
- Task: `docs/tasks/credit-guard.md`
- ADR 0004 (ERP mapping), ADR 0006 (sync lock)
- Pull request #12
