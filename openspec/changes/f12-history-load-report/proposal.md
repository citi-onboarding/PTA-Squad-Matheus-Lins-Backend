## Why

The history load of Sprint 2 (F11) records per spreadsheet a `SyncRun` with
its counts and a `HistoryLoadIssue` for every row it discarded, corrected, or
left pending, but nobody can read that record without the database. US-012
asks the administrator to see what was read, loaded, corrected, discarded, and
left pending, by kind of problem, and to open each issue (task #32, F12,
Should).

## What Changes

- New `GET /history-load/report`: per file, the latest `HISTORY_LOAD` run
  (start, end, result) with the counts the load stored (read, loaded,
  discarded, pending), the number of corrected rows, and the issues grouped by
  treatment and reason with a Portuguese label.
- New `GET /history-load/issues`: the issues filtered by file, treatment, and
  reason, pending first, then discarded, then corrected, by spreadsheet row,
  50 per page, with the stored original and corrected values.
- One table translating each reason code into Portuguese, checked by a test
  against every code the load can write.
- Administrator only (RN-16); row contents never logged.

Non-goals: running the load from the portal; fixing an issue; changing the
load, its rules, or its tables; exporting; the screen (web repository).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `legacy-history`: adds the administrator's read-only report of the load.
  The capability is introduced by the unarchived `f11-history-load` and
  extended by `f11-legacy-orders`; this delta only adds requirements.

## Impact

- **API:** two new read-only routes; `openapi.json` regenerated.
- **Database:** none (no migration; an index only if a measurement asks).
- **Security and privacy:** administrator only; issue values are legacy row
  fields, never logged.
- **Dependencies:** none. No AI or ERP call.
- **Documentation:** `docs/tasks/history-load-report.md`,
  `docs/changes/f12-history-load-report.md`, the ADR evaluation.
