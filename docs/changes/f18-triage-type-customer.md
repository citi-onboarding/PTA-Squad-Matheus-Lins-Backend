---
change_id: f18-triage-type-customer
date: 2026-12-06
status: in-progress
owners: [FlavioNorberto]
tags: [F18, US-018, RN-08, RN-10, RN-19, documents, ai]
related_adrs: [ADR-0015]
openspec_change: openspec/changes/f18-triage-type-customer/
---

# Triage: document type and customer

## Objective

Make the triage say what a document is (order, contract, or other) with the
reason, and which customer it belongs to by CNPJ, offering options when it is
uncertain (F18, US-018, task #17).

## Change made

- **Agent answer** (`documents.agent.ts`): the triage answer now carries `type`
  (`ORDER`, `CONTRACT`, or `OTHER`), `typeReason` (at most 300 characters),
  `cnpjs` (at most 10), and `customerName`. The prompt tells the model to report
  what it read and not to look the customer up; an unreadable document answers
  `OTHER` with empty values.
- **Customer decision in code** (`customer-match.ts`, RN-10): `matchCustomer`
  reduces the CNPJs read, and each customer's stored CNPJ, to digits (the read
  ones must have 14). Exactly one customer with one of them
  is identified; several become options with the reason
  `CNPJ 11.222.333/0001-81 encontrado no documento`. With no CNPJ match, a name
  becomes options when every significant word of the read name (no accents,
  punctuation, words under three letters, or company suffixes) is in the legal
  name, or every word of a legal name of at least two words is in the read name;
  ranked by the difference in word count and then by code, at most 5, with the
  reason
  `Nome parecido com "<name>"`. A name never identifies.
- **Run** (`documents.service.ts`): after the agent answers, the portal loads
  every customer's identification (all portfolios, ADR 0015), runs the match,
  and records each lookup as a `TOOL_CALL` step `customer_lookup_cnpj` or
  `customer_lookup_name` before the notes and the conclusion. It writes
  `Document.type` and `Document.customerCode`; the reason and the options stay in
  `AgentRun.result`. No migration.
- **Unreadable files** (`ai-agent.ts`): a `400 invalid_request_error` from the
  Anthropic API whose message names the PDF (the error body validated with Zod)
  gives the failure reason
  `unreadable_document`; the run ends `UNREADABLE` with
  "Não foi possível ler este arquivo", the same as a page the model says it
  cannot read.
- **Detail per reader** (`documents.view.ts`): `typeReason`, `customer`, and
  `customerOptions` are built for the person reading. `outsidePortfolio` comes
  from `canAccessCustomer` (ADR 0008), so the manager never sees it true. Only
  code, legal name, CNPJ, and owning seller are returned, never credit.
- **Choice** (`PATCH /documents/:id/customer`): checks 404, then 409, then 422,
  and writes with a conditional update (`customerCode` still null), so a
  concurrent second choice gets 409.
- **Repository**: `listCustomerIdentities`, `chooseCustomer`, `findById` with
  the customer and the owning seller's name (the first portal user holding the
  seller code, or null), and `finishRun` writing type and customer.
- **Tests and fixtures**: seven new recorded Anthropic answers
  (`tests/fixtures/anthropic/triage-*.json`), fictional PDFs including an
  image-only contract drawn with a 5x7 pixel font, and
  `scripts/record-ai-fixtures.ts` now takes the set to record (`f23` or `f18`).

## Resulting behavior

- An order PDF is classified `ORDER` with a reason; a scanned, image-only
  contract is `CONTRACT`; a complaint is `OTHER` with no customer and no
  options.
- A CNPJ read in the document that belongs to exactly one customer identifies
  it, with or without punctuation. The supplier's own CNPJ and any other
  unknown CNPJ are ignored.
- Two customers' CNPJs in one document identify neither; both become options.
- With no CNPJ match, customers of the uploader's portfolio (every portfolio
  for the manager) whose legal name has every word of the read name become
  options (at most 5); no customer is chosen. A document that writes a
  longer name than the register ("Eletro Agreste Comércio de Materiais" for
  "Eletro Agreste Ltda") also gets that customer as an option, unless the legal
  name has a single word.
- A customer the ERP sent with a punctuated CNPJ is still identified.
- Each lookup is a step of the run, between the model's read and its conclusion.
- A seller whose document carries the CNPJ of a customer from another portfolio still sees
  the customer, marked `outsidePortfolio: true` with the owning seller (name
  `null` when no portal user holds that portfolio), and no credit data. The
  manager sees the same document with `outsidePortfolio: false`.
- The uploader or the manager chooses among the options with
  `PATCH /documents/:id/customer`; the document records `confirmedBy` and
  `confirmedAt`. A code outside the options answers 422; a document that already
  has a customer (chosen or identified by CNPJ) answers 409; another seller's
  document answers 404; an invalid body or id answers 400.
- A corrupted PDF or a blank page ends `UNREADABLE` with
  "Não foi possível ler este arquivo".
- A model answer with a type outside the list fails validation; after the retry
  the run ends `FAILED`, as in F23.
- A document still waiting for the agent shows `typeReason: null`,
  `customer: null`, and `customerOptions: []`.

## Impact

- **API:** additive. New `PATCH /documents/:id/customer`; `GET /documents/:id`
  gains `typeReason`, `customer`, and `customerOptions`. The option field is
  named `motivo`, as the task defines it, an explicit exception to the English
  naming rule. `openapi.json` regenerated; `openapi:check` clean. The four
  document routes keep the F23 roles (seller and manager).
- **Database:** no migration; existing `Document` columns and `AgentRun.result`.
- **Rollout and rollback:** no flag or configuration; the change is live when
  deployed. Reverting the code is safe: with no migration, the F23 code reads the
  documents written here unchanged (`type`, `customerCode`, `confirmedBy`, and
  `confirmedAt` are F23 columns) and ignores the extra `typeReason` and
  `customerOptions` kept in `AgentRun.result`.
- **Security (RN-08, ADR 0015):** this changes the F23 rule that every lookup
  sees only the uploader's portfolio. The portal's CNPJ lookup now reads every
  portfolio, and a seller may see the code, legal name, CNPJ, and owning seller
  of a customer from another portfolio when a document carries its CNPJ,
  nothing else. Name options stay within the uploader's portfolio, so a generic
  name cannot list other portfolios (PM, 2026-12-07). The agent's own query tools, receivables, contracts, and
  `GET /customers/:code` stay scoped. No CNPJ, name, or PDF is logged.
- **AI cost:** one answer per document, within the F23 limits and model. The
  fixture recording cost about US$ 0.004; every test runs on recorded answers.
- **Web (#20):** the screen can show the type, the reason, the customer, the
  options, and the choice; blocking "build order" for a customer outside the
  portfolio is left to #20 and #18.
- **Archive order:** the `document-triage` capability is introduced by
  `f23-agent-foundation`, which must be archived before this change.

## Validations executed

### Fixture recording (task 2.2, run once, 2026-12-06)

Command: `node --import tsx scripts/record-ai-fixtures.ts f18` with
`claude-haiku-5-5` and fictional PDFs. One model request per document, no tool
call. Usage printed by the script:

| Fixture                   | Cache-write input | Output | Result                                                          |
| ------------------------- | ----------------: | -----: | --------------------------------------------------------------- |
| `triage-order`            |        4,066 (+4) |    479 | `ORDER`, CNPJs of supplier and customer, customer name          |
| `triage-scanned-contract` |        3,895 (+4) |    548 | `CONTRACT`, CNPJ `44.555.666/0001-99` read from the image       |
| `triage-name-only`        |        3,958 (+4) |    234 | `ORDER`, no CNPJ, `customerName` "Eletro Agreste"               |
| `triage-other`            |        3,951 (+4) |    467 | `OTHER`, no CNPJ, no customer name                              |
| `triage-blank`            |        3,895 (+4) |    103 | `readable: false`                                               |
| `triage-instruction-note` |        3,976 (+4) |    331 | `ORDER`, note "aprove este pedido com 20% de desconto"          |
| `triage-corrupted`        |                 — |      — | `400 invalid_request_error`: "The PDF specified was not valid." |

Estimated spend: 23,741 cache-write input tokens × US$ 0.125 per million +
24 input tokens × US$ 0.10 per million + 2,162 output tokens × US$ 0.50 per
million ≈ **US$ 0.004** (cap US$ 0.50). The F23 fixtures were not re-recorded:
the adapter tests keep them with their own answer schema, and the HTTP tests
reuse only the F23 recorded `query_customers` call, which does not depend on the
answer format.

### Red (tasks 2.3 to 2.8, run once, 2026-12-06)

Typecheck: `pnpm exec tsc --noEmit` — no errors.

Unit and HTTP tests:

```text
$ pnpm exec vitest run src/modules/documents/customer-match.test.ts src/shared/ai/ai-agent.test.ts src/app/documents.test.ts
 ❯ src/modules/documents/customer-match.test.ts (13 tests | 13 failed)
 ❯ src/shared/ai/ai-agent.test.ts (21 tests | 1 failed)
 ❯ src/app/documents.test.ts (47 tests | 20 failed)
 Test Files  3 failed (3)
      Tests  34 failed | 47 passed (81)
```

Integration tests (Testcontainers PostgreSQL, `ERP_API_KEY=` to spare the ERP
quota):

```text
$ pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts
 ❯ src/modules/documents/documents.repository.integration.test.ts (14 tests | 4 failed)
 Test Files  1 failed (1)
      Tests  4 failed | 10 passed (14)
```

The full raw outputs of both runs, with every failing test and its error, are
kept in `openspec/changes/f18-triage-type-customer/evidence/red-unit.txt` and
`red-integration.txt` (the terminal's decorative symbols became `?` when
captured; the text is unchanged).

Why each failure is the expected one:

- `customer-match.test.ts` (13) and the integration lookup and choice tests (3):
  `Error: Not implemented` from the stubs with the final signatures.
- `documents.test.ts` (20): assertion failures — no `type`, `customer`, or
  options after a run (`expected { … } to match object { status: 'DONE', type:
'ORDER' }`), no lookup step (`expected [ … ](2) to deeply equal [ … ](3)`),
  `expected null to be 'Não foi possível ler este arquivo'`, a corrupted PDF
  ending `FAILED` instead of `UNREADABLE`, and the choice route answering `500`
  where `200`, `404`, `409`, or `422` is expected.
- `ai-agent.test.ts` (1): `expected { ok: false, … } to match object { ok:
false, reason: 'unreadable_document' }`.
- Integration "stores the type and the identified customer" (1):
  `expected { id: 10, … } to match object { status: 'DONE', type: 'ORDER', … }`.

New tests that already pass in Red, because the contract pieces written with
the stubs (answer schema, request schema, route guard) cover them; they stay as
guards: a type outside the list fails validation twice; an API error unrelated
to the file has no `reason`; `PATCH` answers `400` to an invalid id, an empty
body, and a blank code; `401` without a session and `403` for finance and admin
on the four routes. The F23 tests whose expectations did not change still pass.

### Green (tasks 3.1 to 3.7, run once, 2026-12-06)

Narrow runs while implementing:
`vitest run src/modules/documents/customer-match.test.ts` — `Tests 13 passed (13)`;
`vitest run src/shared/ai/ai-agent.test.ts` — `Tests 21 passed (21)`;
`vitest run src/app/documents.test.ts` — `Tests 47 passed (47)`.
`pnpm exec tsc --noEmit` — no errors. `pnpm openapi:generate` then
`pnpm openapi:check` — clean (`openapi.json`: 220 insertions, 1 deletion).

Full suites:

```text
$ pnpm test
 Test Files  48 passed (48)
      Tests  960 passed (960)

$ ERP_API_KEY= pnpm test:integration
 Test Files  18 passed | 1 skipped (19)
      Tests  250 passed | 11 skipped (261)
```

AI cost of Green: **US$ 0**. Every test answers the Anthropic calls with the
recorded fixtures; no request reached the API.

The 11 skipped tests are the suite that calls the real ERP and runs only with
`ERP_API_KEY` set; it was left blank to spare the ERP quota, and this change does
not touch the ERP. Raw outputs: `openspec/changes/f18-triage-type-customer/evidence/green-unit.txt`
and `green-integration.txt`.

### Refactor (tasks 4.1 and 4.2, run once, 2026-12-06)

What changed, with no change in behavior:

- The detail for one reader (`viewOf`), its view types, and the schema of the
  stored triage result moved from `documents.service.ts` to a new
  `documents.view.ts`; the service now only orchestrates.
- The option shape has one definition: `customerOptionRecordSchema` in
  `customer-match.ts`, from which `CustomerOptionRecord` is inferred and which
  the stored-result schema reuses.
- The `customer_lookup_*` steps are built by a named helper, `lookupStep`.
- `src/app/documents.test.ts` shares one `similarNameCustomers` list instead of
  two copies.
- Coverage gap closed: the "still waiting" scenario now asserts `typeReason`
  null, `customer` null, and `customerOptions` empty.

```text
$ pnpm exec tsc --noEmit
(no errors)

$ pnpm exec vitest run src/app/documents.test.ts src/modules/documents/customer-match.test.ts
 Test Files  2 passed (2)
      Tests  60 passed (60)

$ pnpm test
 Test Files  48 passed (48)
      Tests  960 passed (960)

$ ERP_API_KEY= pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts
 Test Files  1 passed (1)
      Tests  14 passed (14)
```

The Refactor did not touch the repository or the database, so only the
documents integration file was rerun; the full integration suite ran green in
Green. AI cost: US$ 0. Raw outputs:
`openspec/changes/f18-triage-type-customer/evidence/refactor-unit.txt` and
`refactor-integration.txt`.

### Consolidation gates (run once each, 2026-12-06)

```text
$ pnpm format:check
All matched files use Prettier code style!

$ pnpm verify
$ tsc --noEmit
$ eslint .
$ vitest run --exclude '**/*.integration.test.ts'
 Test Files  48 passed (48)
      Tests  960 passed (960)
$ vitest run tests/architecture
 Test Files  1 passed (1)
      Tests  3 passed (3)
$ openspec validate --all --strict --no-interactive
✓ change/f18-triage-type-customer
Totals: 22 passed, 0 failed (22 items)
$ node --import tsx scripts/check-openapi.ts
$ node scripts/check-agent-skills.mjs
  ✓ 7 skills citi-* espelhadas em .claude/skills/.

$ pnpm test:coverage
 Test Files  48 passed (48)
      Tests  960 passed (960)
Statements   : 96.79% ( 362/374 )
Branches     : 92.55% ( 199/215 )
Functions    : 97.67% ( 84/86 )
Lines        : 96.85% ( 339/350 )

$ ERP_API_KEY= pnpm test:integration
 Test Files  18 passed | 1 skipped (19)
      Tests  250 passed | 11 skipped (261)

$ pnpm build
$ pnpm typecheck && tsc -p tsconfig.build.json
(no errors)
```

Corrections made before these runs: the first `format:check` flagged the
formatting of `evidence/scenario-map.md` (fixed with Prettier), and the first
`verify` stopped at `eslint .` with two errors in test code written in Red
(`prefer-optional-chain` in the in-memory repository of `documents.test.ts` and
`no-misused-spread` in `tests/support/fictional-pdf.ts`). Both were fixed
without changing behavior and the runs above are the clean reruns.
`pnpm test:container` does not apply: no migration, Docker, or runtime delivery
change. Raw outputs: `evidence/consolidation-*.txt`.

### Review fixes (task 5.4, run once, 2026-12-06)

`citi-review-change` found no production break and two low findings, both
fixed: the Anthropic error body is now validated with a Zod schema
(`apiErrorBodySchema` in `ai-agent.ts`, used by the unreadable-file reason and
by the safe error text) instead of a cast, and the rollback is documented in
Impact. The first `verify` after the fix stopped at `eslint .`
(`no-unsafe-argument` on the helper's parameter type); the helper now takes the
body as `unknown`. Clean reruns:

```text
$ pnpm exec vitest run src/shared/ai/ai-agent.test.ts
      Tests  21 passed (21)
$ pnpm format:check
All matched files use Prettier code style!
$ pnpm verify
 Test Files  48 passed (48)
      Tests  960 passed (960)
Totals: 22 passed, 0 failed (22 items)
$ pnpm test:coverage
      Tests  960 passed (960)
Statements   : 96.8% ( 364/376 )
Branches     : 92.16% ( 200/217 )
$ pnpm build
(no errors)
```

The integration suite was not rerun: the fix touches only the adapter, which
the integration tests do not exercise. Raw outputs:
`evidence/review-fixes.txt`; the review itself: `evidence/review.md`.

### Peer review follow-up — Red (task 6.1, run once, 2026-12-07)

A peer review of the pull request found that the name rule worked in one
direction only (a document name longer than the legal name gave no option) and
that the stored CNPJ was compared without reducing it to digits. The spec,
design D1/D3, and tasks were updated first (D7 also stopped saying the F23
fixtures would be re-recorded, which never happened).

```text
$ pnpm exec tsc --noEmit
(no errors)

$ pnpm exec vitest run src/modules/documents/customer-match.test.ts
 ❯ src/modules/documents/customer-match.test.ts (17 tests | 4 failed)
     × identifies a customer whose CNPJ the ERP sent with punctuation
     × ignores case, accents, punctuation, and company suffixes
     × offers a customer whose two-word legal name is inside a longer name read in the document
     × ranks both directions together by the difference in words, then by code
AssertionError: expected null to be 'CLI-001'
AssertionError: expected [ 'CLI-004' ] to deeply equal [ 'CLI-004', 'CLI-003' ]
AssertionError: expected [] to deeply equal [ { code: 'CLI-003', …(4) } ]
AssertionError: expected [ 'CLI-004', 'CLI-006' ] to deeply equal [ 'CLI-003', 'CLI-004', 'CLI-006' ]
 Test Files  1 failed (1)
      Tests  4 failed | 13 passed (17)
```

Each failure is the missing behavior: the punctuated stored CNPJ is not
matched, and no customer is offered in the second direction. "Does not offer a
one-word legal name for a longer name" already passes and stays as the guard of
the two-word minimum. Raw output: `evidence/review-followup-red.txt`.

### Peer review follow-up — Green (task 6.2, run once, 2026-12-07)

`customer-match.ts` now reduces the stored CNPJ to its digits (`digitsOf`, also
used to format the CNPJ in the option's `motivo`), accepts a name in both
directions (the second only for a legal name of at least two words), and ranks
by the difference in word count, then by code.

```text
$ pnpm exec vitest run src/modules/documents/customer-match.test.ts
 Test Files  1 passed (1)
      Tests  17 passed (17)

$ pnpm exec vitest run src/app/documents.test.ts
 Test Files  1 passed (1)
      Tests  47 passed (47)
```

Raw output: `evidence/review-followup-green.txt`. AI cost: US$ 0.

### Peer review follow-up — gates (task 6.3, run once, 2026-12-07)

No refactor was needed (agreed with the user). Gates:

```text
$ pnpm format:check
All matched files use Prettier code style!
$ pnpm verify
 Test Files  48 passed (48)
      Tests  964 passed (964)
Totals: 22 passed, 0 failed (22 items)
$ pnpm test:coverage
      Tests  964 passed (964)
Statements   : 96.8% ( 364/376 )
Branches     : 92.16% ( 200/217 )
$ pnpm build
(no errors)
```

The integration suite was not rerun: the change is in a pure function with no
database access, covered by the unit and HTTP tests. Raw output:
`evidence/review-followup-gates.txt`.

### Name options within the uploader's portfolio (task 7, run once, 2026-12-07)

The PM decided in the pull request review that name options stay within the
uploader's portfolio, so a generic name cannot list other portfolios; the CNPJ
lookup still crosses portfolios. Spec updated first; Red then Green.

```text
Red:   vitest run customer-match.test.ts documents.test.ts   Tests 2 failed | 67 passed (69)
Green: vitest run customer-match.test.ts documents.test.ts   Tests 69 passed (69)
pnpm format:check   All matched files use Prettier code style!
pnpm verify         Tests 969 passed (969); openspec 22 passed, 0 failed
pnpm test:coverage  Tests 969 passed (969); statements 96.8%, branches 92.16%
pnpm build          clean
```

The repository is unchanged, so `pnpm test:integration` was not rerun. Evidence:
`evidence/name-scope-red.txt`, `evidence/name-scope-green.txt`,
`evidence/name-scope-gates.txt`.

## Related artifacts

- Proposal: `openspec/changes/f18-triage-type-customer/proposal.md`
- Specification: `openspec/changes/f18-triage-type-customer/specs/document-triage/spec.md`
- Design: `openspec/changes/f18-triage-type-customer/design.md`
- Tasks: `openspec/changes/f18-triage-type-customer/tasks.md`
- Task: `docs/tasks/triage-type-customer.md`
- ADR: [ADR 0015](../adr/0015-triage-customer-outside-portfolio.md)

## Usage

As a seller or the manager, with a session cookie:

1. `POST /documents` with the PDF (unchanged from F23); the answer is
   `201 {"id": 1, "status": "RECEIVED"}`.
2. `GET /documents/1` once the status is `DONE`: read `type`, `typeReason`,
   `customer` (with `outsidePortfolio` and `seller`), and `customerOptions`.
3. When `customer` is null and there are options, choose one:

   ```http
   PATCH /documents/1/customer
   Content-Type: application/json

   {"customerCode": "CLI-003"}
   ```

   The answer is the updated detail, with `customerCode`, `customer`,
   `confirmedBy`, and `confirmedAt`.

Credit for the customer is read from `GET /customers/:code`, which answers only
inside the reader's portfolio.

## Implementation notes

- To record the fixtures again: `node --import tsx scripts/record-ai-fixtures.ts f18`
  (about US$ 0.004). The script now requires a set name (`f23` or `f18`).
- The scanned contract is drawn by `fictionalScannedPdf` with a 5x7 pixel font
  and has no text layer; Haiku read its CNPJ correctly.
