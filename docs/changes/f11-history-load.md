---
change_id: f11-history-load
date: 2026-12-02
status: in-progress
owners: [Flávio Norberto Marques de Santana]
tags: [f11, us-011, rn-09, rn-16, rn-17, history-load, legacy]
related_adrs: [ADR-0010]
openspec_change: openspec/changes/f11-history-load/
---

# Load and clean customers and receivables from the legacy spreadsheets

## Objective

Bring DistriLux's history before October 2026 into the portal database: the legacy customer register, only to cross-check it with the ERP, and the receivables of `titulos.csv`, cleaned and linked to ERP customer codes, with every row explained as loaded, discarded, or pending (F11, US-011, RN-09, RN-16, RN-17).

## Change made

- **Module `src/modules/history-load`:**
  - `history-load.parsers.ts`: dates (ISO, `dd/mm/yyyy`, `dd/mm/yy`, `dd-mm-yyyy`, `dd.mm.yyyy`, spreadsheet serials) as Recife midnight; amounts as integer cents computed from the text; installments as `n/m`; statuses; customer codes; company-name normalization shared with the first-read profile (trim, lowercase, no accents, single spaces);
  - `history-load.orders-index.ts`: legacy order number → its customers, read from the orders sheet; a company name counts only when it matches exactly one ERP customer;
  - `history-load.customers.ts` and `history-load.receivables.ts`: pure planners that turn rows into mappings or receivables, load issues, and counts; the receivable rules apply in the order of design D5;
  - `history-load.readers.ts`: `exceljs` and `csv-parse` readers that check the header and return every cell as text, with spreadsheet row numbers and the original CSV line; every returned row is parsed with a Zod schema; a header error names the missing columns and only counts the unexpected ones;
  - `history-load.repository.ts`: one transaction per file (120-second timeout, batches of 1,000), never writes over a receivable from the ERP, and replaces the file's issues while keeping the ids of unchanged ones; it reports a RUNNING ERP sync and throws `ErpChangedError` (writing nothing) when a planned number is stored from the ERP or `createMany` inserts fewer rows than planned;
  - `history-load.service.ts`: reads all files, checks that the ERP sync succeeded and is not running, then loads the register and the receivables; a rejected file or `ErpChangedError` becomes a FAILURE run;
  - `history-load.output.ts`: `formatOutcome`, the only text the command prints, and `runHistoryLoad`, which runs the load and turns any unexpected error into only `history load failed` with exit code 1.
- **Command:** `scripts/load-history.ts` and `pnpm load:history [folder]`; the script only builds the service and prints what `runHistoryLoad` returns.
- **Tests:** synthetic `.xlsx` and CSV writers in `tests/support/legacy-files.ts`, shared by the reader tests and an end-to-end integration test.
- **Review fixes (2026-12-02):** Zod at the file boundary, the ERP sync lock, `Int` range and negative amounts as unreadable, total row only `TOTAL`, `erp_value_wins` naming its rows, header errors without content, generic command error, and tests for unchanged files, untouched orders, command output, and a second end-to-end run.
- **Pull request review fixes (2026-12-02):** receivable rows are compared by their converted values, so a copy written in other formats is a duplicate instead of a conflict; the receivable number alone is the conflict key (`Receivable.number` is unique, ADR 0002), so a number repeated with another installment goes to pending instead of aborting the file with a misleading `ErpChangedError`; `Estornado` rows are left out of the conflict groups, so a reversal no longer sends the receivable it reverses to pending; and "ERP wins" is checked before conflicts (RN-09). Each row is read once.
- **Database:** migration `20261202204000_history_load` (additive) with `HistoryLoadIssue`, `LegacyCustomerMapping`, `Receivable.legacyOrderNumber` and `legacyRowText`, and `SyncRun.itemsLoaded`, `itemsDiscarded`, and `itemsPending`; Prisma client regenerated; the base data model integration test lists the new columns.
- **Dependencies:** `exceljs` 4.4.0 and `csv-parse` 7.0.3, pinned (ADR 0010). The lockfile also dropped orphan `@typescript-eslint` 8.67.0 entries that nothing referenced.

## Resulting behavior

- `pnpm load:history` reads `Clientes - Comercial.xlsx`, `Pedidos 2025-2026 - Comercial.xlsx`, and `titulos.csv` from `ml/data/raw/` without changing them and prints one line of counts per file.
- A missing file or unexpected columns records a FAILURE history-load run naming the file and writes nothing else; the message never contains a row value. Without a successful ERP sync of customers and receivables, or while an ERP sync is running, the load stops before writing.
- If an ERP sync stores a receivable the load planned to load while the receivables are written, nothing is written for that file and a FAILURE run says "ERP data changed during the load; run it again".
- Customer register: each row maps to an ERP customer by code or by exactly one company name; no customer is created or changed and the ERP status wins; blank rows, the `TOTAL` row, and `Prospect` rows without an ERP customer are discarded; other unmatched rows, including rows with neither code nor name, are pending; a code repeated with different values maps every row and records "ERP wins" with the rows involved, for example `C0112 (rows 71, 90)`.
- A receivable row with a number, order number, or amount outside the `Int` range, or a negative amount without `Estornado`, is pending as unreadable.
- Receivables are stored with `source = SPREADSHEET`, dates, cents, installments, and statuses in one format, the legacy order number (only up to 2026-09-30), and the original line.
- Duplicates (same values after format conversion) load once; rows repeating a number with other values, including another installment, all go to pending; `Estornado` rows are discarded without making the receivable they reverse a conflict; numbers stored from the ERP and every October 2026 row already in the ERP are discarded as "ERP wins"; an October row missing from the ERP is pending.
- A 3-digit code is zero-padded only when it matches the customer of its legacy order; an empty customer is taken from the order when it has one customer; both corrections are recorded.
- Per file, rows read = loaded + discarded + pending, stored in the `SyncRun`; a second run with the same files leaves the same data and counts.

## Safe match

The history load links a legacy value to an ERP record only when the link is
safe. These are the rules the code applies today (F11 `f11-history-load` and
`f11-legacy-orders`), gathered for the acceptance review (F12, task #33). A
short Portuguese version is in
[docs/data/safe-match-rules.pt-BR.md](../data/safe-match-rules.pt-BR.md).

**One candidate only.** A value is linked only when exactly one ERP record
matches it. With zero candidates, or with two or more, the row stays pending
and keeps its original value and its raw row.

**Customer code.**

- The code is trimmed and upper-cased first (`c0021 ` → `C0021`, a format
  conversion without an issue).
- The ERP format `C` + 4 digits is linked directly when the code exists in the
  ERP. A code in that format that the ERP does not have is pending
  (`customer_not_in_erp`).
- `titulos.csv` only: a 3-digit code (`C021`) gets a leading zero (`C0021`)
  only when the row's own legacy order has that single customer; the change is
  recorded as `customer_code_rewritten`. Otherwise it is pending
  (`code_order_mismatch`).
- `titulos.csv`: any other text in the customer column is pending as
  `unreadable_value`. In the customer register, a code outside the ERP format
  (including 3 digits) is pending as `customer_not_in_erp`. In the orders
  sheet, a value that is not a `C` + 4-digit code (including 3 digits) is
  read as a company name (below).

**Customer name** (customer register, orders sheet, and the order index the
receivables use).

- The name is compared normalized: trimmed, lower-cased, without accents,
  underscores read as spaces, and runs of spaces as one space.
- It is linked only when it equals the normalized name of exactly one ERP
  customer. Otherwise it is pending (`no_single_erp_customer`).
- How the link is recorded depends on the file: in the orders sheet as a
  `CORRECTED` issue `customer_by_name`; in the customer register only in the
  register mapping, with method `COMPANY_NAME` and no issue.

**Empty customer in `titulos.csv`.** The customer is taken from the row's
legacy order when that order has exactly one customer, recorded as
`customer_from_order`. Otherwise it is pending (`no_single_order_customer`).
The order's customer is taken as written when it is a `C` + 4-digit code, so
it can still end pending as `customer_not_in_erp` when the ERP lacks it.

**Product.** A typed product code must exist in the ERP (otherwise
`product_not_in_erp`). Without a code, the description is compared normalized
and linked only when it matches exactly one ERP product, recorded as
`product_by_description`; otherwise it is pending (`no_single_erp_product`).

**Suspicious quantity.** An invoiced line whose quantity is above 10 times the
product's median is corrected only when the order's spreadsheet receivables
confirm the corrected value (the quantity divided by 10, 100, or 1000), recorded
as `quantity_corrected`. Without that confirmation the quantity is kept as
written.

**Every link is recorded.** Each link in `titulos.csv` and in the orders
sheet is stored as a `CORRECTED` issue with the value before and after
(RN-16). In the customer register, a link is recorded in the register mapping
(`EXACT_CODE` or `COMPANY_NAME`), not as an issue. The ERP value always wins
(RN-09).

**What does not count as a safe match.** None of these links a row; the row
stays pending:

- a similar name, or a name that matches only after more than the
  normalization above;
- an abbreviation (for example `Constr.` for `Construtora`);
- a typing error (for example one swapped or missing letter);
- a 3-digit customer code not confirmed by the row's own order, or a code
  missing from the ERP;
- more than one candidate, even when one of them looks more likely.

## Impact

- **API:** none; no route or OpenAPI change (`pnpm openapi:check` passes).
- **Database:** one additive migration; applied migrations and `ReceivableStatus` are unchanged; ERP sync runs keep the new `SyncRun` counts null.
- **Credit and screens:** unpaid spreadsheet receivables count in the available limit and in overdue lists under the existing F04/F06 rule ("Legacy receivables still count"). On the real files that is 624 receivables (428 open, 196 overdue) issued before October, about R$ 2.9 million in 118 of 120 customers, and the ERP holds no receivable before October to ever update them. Manager decision (2026-12-02): credit and current-state screens read only ERP receivables, keeping spreadsheet receivables for history, the load report, invoicing, and churn: RN-01 computes the limit from unpaid receivables "according to the ERP" and RN-09 says the ERP wins, so the F04/F06 rule "Legacy receivables still count" is the deviation. The fix is the separate task "Credit and current customer state from ERP receivables only" (F04, F06), because it changes the limit and the overdue list of the customer record, from tasks already done. **This PR can be merged now, but the load runs on a shared database only after that task is merged**; before that, the shared database would show wrong limits. The churn variables must not treat these receivables as overdue, because their real payment delay is unknown. Whether DistriLux has real debt from before October that the ERP should show is a question for the client meeting on 2026-12-07; it does not block this change.
- **Dependencies and image:** `exceljs` (125 packages, some deprecated) and `csv-parse` ship in the production image; the container smoke test passes.
- **Privacy:** the spreadsheets stay git-ignored; logs and command output carry only counts; tests use synthetic rows only.
- **Unblocks:** the orders load (reuses parsers, customer mapping, and the order index) and the churn model variables.

## Validations executed

- `pnpm vitest run src/modules/history-load` (Red A): `Tests 81 failed | 25 passed (106)`, every failure an `AssertionError`; the 25 passing were "does not read" cases on stubs returning `undefined`.
- `pnpm vitest run src/modules/history-load` (Green A and Refactor A): `Test Files 4 passed (4)`, `Tests 106 passed (106)`.
- `pnpm vitest run src/modules/history-load` (Red B): `Test Files 2 failed | 4 passed (6)`, `Tests 17 failed | 106 passed (123)`; 12 `AssertionError` and 5 `.rejects` assertions.
- `pnpm test:integration` (Red B): `Test Files 1 failed | 9 passed (10)`, `Tests 8 failed | 121 passed (129)`, every failure an `AssertionError`.
- `pnpm vitest run src/modules/history-load` (Green B and Refactor B): `Test Files 6 passed (6)`, `Tests 123 passed (123)`.
- First gates, before the review: `pnpm verify` `Tests 457 passed (457)`; `pnpm test:integration` `Tests 129 passed (129)`; `pnpm test:container` five migrations applied, including `20261202204000_history_load`, and `Production container smoke test passed.`
- Review fixes, Red: `pnpm vitest run src/modules/history-load` `Test Files 5 failed | 2 passed (7)`, `Tests 18 failed | 124 passed (142)`, all assertions (one `.resolves`); `pnpm test:integration` failed the two new repository tests on `AssertionError`, and the end-to-end test already passed.
- Review fixes, Green and Refactor: `pnpm vitest run src/modules/history-load` `Test Files 7 passed (7)`, `Tests 142 passed (142)`.
- Command error coverage, Red: `pnpm vitest run src/modules/history-load/history-load.output.test.ts` `Tests 5 failed | 4 passed (9)`, every failure an `AssertionError` (`expected { lines: [], exitCode: +0 } to deeply equal …`). Green: `Tests 9 passed (9)`; module `Test Files 7 passed (7)`, `Tests 147 passed (147)`. No refactoring was needed.
- Pull request review fixes, Red: `pnpm vitest run src/modules/history-load/history-load.receivables.test.ts` `Tests 4 failed | 35 passed (39)`, every failure an `AssertionError`. Green and Refactor: `pnpm vitest run src/modules/history-load` `Test Files 7 passed (7)`, `Tests 151 passed (151)`; `pnpm format:check`, `pnpm verify` (`Tests 485 passed (485)`, `Totals: 12 passed, 0 failed (12 items)`), `pnpm test:coverage` (`Tests 485 passed (485)`), and `pnpm build` pass. `pnpm test:integration`: `Test Files 11 passed (11)`, `Tests 132 passed (132)`. The real-file run was repeated after these fixes (task 9.5, below).
- `pnpm format:check`: `All matched files use Prettier code style!`
- `pnpm verify` (final code): `tsc --noEmit` and `eslint .` clean; `Test Files 33 passed (33)`, `Tests 481 passed (481)`; architecture `Tests 3 passed (3)`; `openspec validate --all --strict --no-interactive` `Totals: 12 passed, 0 failed (12 items)`; OpenAPI and skills checks pass.
- `pnpm test:coverage`: `Tests 476 passed (476)`; `All files | 98.13 | 97.29 | 98.18 | 98.01` (`src/shared`).
- `pnpm test:integration`: `Test Files 1 failed | 10 passed (11)`, `Tests 1 failed | 131 passed (132)`. Every history-load test passes, including the end-to-end run; the failure is the real-ERP test `src/shared/erp/erp-client.integration.test.ts` "listReceivables returns every record reported by the ERP" (see Implementation notes), which passed when run alone (`Tests 11 passed (11)`).
- `pnpm build`: exit 0.
- `pnpm test:container` (rerun after the review fixes): five migrations applied, including `20261202204000_history_load`; `Production container smoke test passed.`
- `pnpm exec openspec validate f11-history-load --strict`: `Change 'f11-history-load' is valid`.
- Real files on a disposable Postgres (port 55432), rerun on 2026-12-02 with the code after the pull request review fixes (task 9.5). Migrations applied, then `pnpm sync:erp` (`customers: SUCCESS (read 120, rejected 0)`, `products: SUCCESS (read 60, rejected 0)`, `receivables: SUCCESS (read 513, rejected 0)`), then `pnpm load:history` run twice with the same result:
  - `legacy-customers: read 139, loaded 125, discarded 13, pending 1` (122 by code, 3 by company name; 9 blank rows, 1 total row, 3 `Prospect` not in the ERP; 1 without a single ERP customer; 4 "ERP wins" corrections for `C0068` and `C0112`), unchanged by the fixes;
  - `legacy-receivables: read 8313, loaded 7955, discarded 340, pending 18` (38 exact duplicates, 6 reversed, 296 "ERP wins"; 18 conflicting-duplicate rows in 9 groups, each the same number and installment with amounts about 10% apart; 35 codes zero-padded and confirmed by the order; 34 customers taken from the order);
  - before the fixes the same files gave `loaded 7949, discarded 340, pending 24`. The 6 rows that left pending are the receivables reversed by the 6 `Estornado` rows (numbers 893993, 895133, 898542, 898579, 899849, 900858); they now load as `PAID` and their `Estornado` rows stay discarded. On these files no row differs from another only in format, and no ERP number repeats with different values, so those two fixes change no count;
  - `Receivable` holds 513 rows with `source = ERP` and 7955 with `source = SPREADSHEET` after both runs: the ERP receivables were unchanged and the second run duplicated nothing.

## Related artifacts

- Proposal: `openspec/changes/f11-history-load/proposal.md`
- Specification: `openspec/changes/f11-history-load/specs/legacy-history/spec.md`
- Design: `openspec/changes/f11-history-load/design.md`
- Tasks: `openspec/changes/f11-history-load/tasks.md`
- Task: `docs/tasks/history-load.md`
- ADR: [ADR 0010](../adr/0010-history-load-module.md)
- First-read report: `docs/data/legacy-spreadsheets-profile.md`

## Usage

1. Copy `Clientes - Comercial.xlsx`, `Pedidos 2025-2026 - Comercial.xlsx`, and `titulos.csv` byte for byte into `ml/data/raw/` (never open and re-save them).
2. Make sure an ERP sync of customers and receivables has succeeded (`pnpm sync:erp`).
3. Run `pnpm load:history`, or `pnpm load:history <folder>` for another folder, when no ERP sync is running. The command exits with 1 when a file is rejected, the ERP sync is missing or running, or an unexpected error happens.
4. Read the result in `SyncRun` (`type = HISTORY_LOAD`) and `HistoryLoadIssue`.

## Implementation notes

- The first-read report expected 31 empty customers resolved by their order and 5 pending; the load resolved 34 and left none pending. The report compared the orders sheet's `Cliente` values as written, so an order with one line by code and another by company name looked like two customers; the load resolves the name first (design D6). All 429 name references in the orders sheet match exactly one ERP customer, so no unresolved name can hide a second customer.
- The first-read report counted 15 conflicting duplicates excluding the first row of each group: the second row of each of the 9 real conflict groups plus the 6 `Estornado` rows. The load sends every row of a conflict group to pending (18 rows in 9 groups), so no row is picked arbitrarily, and treats each `Estornado` row as a reversal, not a conflict.
- A spreadsheet receivable whose plan changes is updated; one no longer produced by the files is left as it was (deleting loaded history is out of scope).
- Docker on this machine needed `docker builder prune --filter until=24h` before `pnpm test:container` to have enough disk space.
- Pre-existing flaky test, not changed here: `src/shared/erp/erp-client.integration.test.ts:55` reads the ERP `total` right after paging through every receivable. The ERP now has 513 receivables (11 pages; 467 when the test was written), so inside the full integration run the per-minute limit answers 429 and the body has no `total`. The test does not check the status. Suggested follow-up (`fix/` branch): check the status and honor `Retry-After` before reading `total`.
