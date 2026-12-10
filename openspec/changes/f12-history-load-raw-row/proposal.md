## Why

US-012 asks that an administrator opening an issue sees the original row and
the reason. The #32 report keeps only the field value (for example "C9999"),
because only loaded receivables keep their line. Task #33 (F12, US-012, RN-16)
makes the load keep the raw row of every pending and discarded row and
documents the safe-match rules for the acceptance review.

## What Changes

- New optional `HistoryLoadIssue.rawRow` column (additive migration).
- The load stores `rawRow` for PENDING and DISCARDED issues of the three files:
  the `titulos.csv` line as written; the Clientes and Pedidos cells joined by
  ";" in column order. CORRECTED issues keep no `rawRow`.
- `GET /history-load/issues` returns `rawRow` (string or null).
- Running the load again fills `rawRow` without creating issues (RN-16).
- A "Safe match" section in `docs/changes/f11-history-load.md` and a short
  Portuguese version in `docs/data/safe-match-rules.pt-BR.md`.
- Not included: changing cleaning or matching rules; resolving issues; `rawRow`
  for corrected rows.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `legacy-history`: the load record keeps the raw row of each pending and
  discarded row, and the issues list returns it. Added as new requirements,
  because the #32 requirements are not archived yet.

## Impact

- **API:** one new nullable field in `GET /history-load/issues`; OpenAPI
  regenerated. Other fields unchanged.
- **Database:** one nullable text column; issues stored before stay null.
- **Security and privacy:** `rawRow` holds a whole legacy row (customer data):
  administrator only (RN-16, RN-08), never logged, as `originalValue`.
- **Operations:** run `pnpm load:history` again after deploy to fill `rawRow`;
  the published run happens at the merge to `main`.
- **Documentation:** task file, change summary, the "Safe match" section and
  its Portuguese version. ADR evaluated at closing.
