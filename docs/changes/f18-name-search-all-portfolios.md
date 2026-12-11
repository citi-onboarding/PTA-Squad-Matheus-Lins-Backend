---
change_id: f18-name-search-all-portfolios
date: 2026-12-09
status: in-progress
owners: [FlavioNorberto]
tags: [F18, US-018, RN-08, RN-10, card-20, documents, ai, portfolio]
related_adrs: [ADR-0022, ADR-0015]
openspec_change: openspec/changes/f18-name-search-all-portfolios/
---

# Triage: another portfolio's customer found by its whole legal name

## Objective

A seller's document of another seller's customer that carries no CNPJ, only the
company name, ended as "Cliente não identificado", because the name lookup
searched only the uploader's portfolio. This change makes the name lookup reach
every portfolio, so such a customer is offered and shown as outside the
portfolio, while the seller still gains no access to it (F18, US-018, RN-08; PM
decision of 2026-12-09). It is an addendum to web card #20 (triage screen), not
a separate card (manager decision of 2026-12-09).

## Change made

- **Customer identification** (`src/modules/documents/customer-match.ts`): the
  name lookup no longer drops the customers outside the uploader's portfolio
  before matching. It keeps its two tests, now named for the evidence they give:
  `readNameInside` (every read word is in the legal name, weak evidence) and
  `legalNameInside` (every word of a legal name of at least two words is in the
  read name, strong evidence). A customer in the uploader's portfolio is offered
  on either; any other customer only on `legalNameInside`. The third parameter
  of `matchCustomer` is now `inUploaderPortfolio`; the service still passes
  `canAccessCustomer(uploader, sellerCode)` (ADR 0008), so for the manager every
  customer is in the portfolio and nothing changes.
- Comments in `customer-match.ts` and `documents.service.ts` now cite ADR 0022.
- Tests: five unit tests in `customer-match.test.ts` and two route tests in
  `src/app/documents.test.ts` (with a `confirm` helper for
  `POST /documents/:id/order-draft`); existing test names that said "a name
  stays within the uploader's portfolio" now say "a partial name".
- ADR 0022 records the decision and supersedes ADR 0015, whose decisions that
  still hold it restates.

## Resulting behavior

- A seller's document without CNPJ that writes another portfolio's customer's
  whole legal name (for example "CONSTRUTORA SÃO FRANCISCO S.A." for
  "Construtora Sao Francisco SA") offers that customer as an option with
  `outsidePortfolio: true` and no credit data; the name lookup step lists its
  code.
- A longer name that contains another portfolio's whole legal name ("Eletro
  Agreste Comércio de Materiais" for "Eletro Agreste Ltda") offers it too.
- A partial name ("Eletro Agreste" for "Eletro Agreste Materiais Eletricos ME")
  or a generic one ("Eletro") offers no customer of another portfolio; the
  uploader's own customers are offered as before.
- Options of the uploader's portfolio and of another portfolio appear together,
  at most five, ordered as before (closest word count, then code).
- When the seller chooses such an option, the document keeps the customer with
  `outsidePortfolio: true` and its owning seller, without credit limit,
  receivables, status, or credit; confirming the order answers `404`, and the
  contract proposal stays null.
- The manager's document is unchanged: both tests for every portfolio,
  `outsidePortfolio` always false.
- A name still never chooses the customer automatically.

## Impact

- API: no contract change. `customerOptions` keeps its fields (`code`,
  `legalName`, `cnpj`, `motivo`, `outsidePortfolio`); only which options appear
  changes. `pnpm openapi:check` passes with no regeneration.
- Security (RN-08): a seller can now learn the code, legal name, CNPJ, and
  owning seller of another portfolio's customer when the document writes its
  whole legal name, as with a CNPJ since ADR 0015. Credit stays protected:
  `GET /customers/:code` keeps `403`, confirmation keeps `404`, submission keeps
  refusing the customer. Accepted by the PM (ADR 0022).
- Web: no change required; the triage screen already shows an option and a
  customer outside the portfolio (web change `f18-document-triage`).
- Database: no migration and no query change; the identification already read
  every customer. Documents triaged before this change keep their stored
  options.
- The agent's query tools are unchanged and keep the uploader's portfolio.

## Validations executed

- Red (commit `9c37b2a`):
  `pnpm exec vitest run src/modules/documents/customer-match.test.ts src/app/documents.test.ts`
  → `Test Files 2 failed (2)`, `Tests 5 failed | 71 passed (76)`. Every failure
  was an assertion: the other portfolio's customer missing from the options
  (three unit tests and one route test) and `422` instead of `200` when choosing
  it. The partial-name and generic-name tests passed already, by design (they
  guard the protection). `pnpm typecheck` clean.
- Green (commit `bc59cee`): the route test no longer expects `seller` on an
  option, which the specification does not define (the Red test asked more than
  the spec). `pnpm exec vitest run src/modules/documents src/app/documents.test.ts`
  → `Test Files 6 passed (6)`, `Tests 168 passed (168)`; `pnpm test` →
  `Test Files 54 passed (54)`, `Tests 1172 passed (1172)`; `pnpm typecheck` and
  `pnpm lint` clean.
- Refactor (commit `f3faec4`): `pnpm typecheck` and `pnpm lint` clean;
  `pnpm test` → `Test Files 54 passed (54)`, `Tests 1172 passed (1172)`.
- Consolidation, on `f3faec4`:
  - `pnpm format:check`: `All matched files use Prettier code style!`
  - `pnpm verify`, exit 0: `Tests 1172 passed (1172)`; `pnpm test:architecture`
    `Tests 3 passed (3)`; `pnpm spec:validate`
    `Totals: 27 passed, 0 failed (27 items)`; `pnpm openapi:check` passed;
    `pnpm skills:check`: 7 `citi-*` skills mirrored, 6 `openspec-*` skills in
    both targets.
  - `pnpm test:coverage`: all files 96.85 % statements, 93.33 % branches,
    97.72 % functions, 96.92 % lines.
  - `pnpm build`: `tsc --noEmit` and `tsc -p tsconfig.build.json` succeeded.
  - `pnpm exec openspec validate f18-name-search-all-portfolios --strict`:
    `Change 'f18-name-search-all-portfolios' is valid` (after the ADR edits).
  - `pnpm test:integration`: Not applicable; no database behavior changed (the
    identification already read every customer).
  - `pnpm test:container`: Not applicable; no runtime delivery, migration, or
    Docker change.
- After merging `origin/main` (PR #30, stored PDF download) into this branch
  (merge commit `6b2c049`; conflicts in `docs/changes/README.md` and
  `src/app/documents.test.ts`, resolved by keeping both sides):
  - `pnpm format:check`: `All matched files use Prettier code style!`
  - `pnpm verify`, exit 0: `Test Files 55 passed (55)`,
    `Tests 1186 passed (1186)`; `pnpm test:architecture` `Tests 3 passed (3)`;
    `pnpm spec:validate` `Totals: 28 passed, 0 failed (28 items)`;
    `pnpm openapi:check` passed; `pnpm skills:check` ok.
  - `pnpm test:coverage`: `Tests 1186 passed (1186)`; all files 96.85 %
    statements, 93.33 % branches, 97.72 % functions, 96.92 % lines.
  - `pnpm build`: succeeded.
- Manual check against the local database: not run. The client spreadsheet
  shows `C0086` as "Construtora São Francisco S.A.", the same significant words
  as the `PC-2026-1187.pdf` header, so the rule matches it; the ERP legal name
  in the local database was not checked (Docker was off), and the check would
  spend the AI key.

## Related artifacts

- Proposal: `openspec/changes/f18-name-search-all-portfolios/proposal.md`.
- Specification: `openspec/changes/f18-name-search-all-portfolios/specs/document-triage/spec.md`
  (modifies two requirements of `f18-triage-type-customer`).
- Design: `openspec/changes/f18-name-search-all-portfolios/design.md`.
- Tasks: `openspec/changes/f18-name-search-all-portfolios/tasks.md`.
- ADR: [0022](../adr/0022-triage-customer-by-whole-legal-name.md), which
  supersedes [0015](../adr/0015-triage-customer-outside-portfolio.md). The
  trigger: the decision changes a security and privacy invariant (what a seller
  may learn of another portfolio, RN-08) and reverses a recorded PM decision.
- Task document: Not applicable; the demand came from the browser check of the
  web triage screen and was bounded in the proposal.

## Usage

Upload, as a seller, a PDF without CNPJ that writes the whole legal name of a
customer of another portfolio: the result offers that customer among the
options, marked outside the portfolio. Choosing it keeps the customer on the
document, and the order cannot be confirmed by that seller.

## Implementation notes

- Archive order: this change modifies requirements that
  `f18-triage-type-customer` adds, so it must be archived after that change.
- A legal name that differs from the read name by one word (an abbreviation or a
  missing word) is not offered across portfolios; this is the intended limit.
- Older code comments and change documents that cite ADR 0015 keep their
  references; ADR 0015 points to ADR 0022 through `superseded_by`.
- ADR number: written as 0018 on 2026-12-09, renumbered 0022 on 2026-12-11
  when `develop` was merged, because 0018 to 0021 had been taken there (F26,
  F08, F15). Only the number changed.
