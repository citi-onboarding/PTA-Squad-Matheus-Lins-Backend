## Summary

Task #17 (F18, US-018, Sprint 3). The F23 triage agent read an uploaded PDF but
said only whether it was readable, a summary, and the instructions found in it;
a person still had to work out what the document is and whose it is.

The triage now:

- classifies each document as `ORDER`, `CONTRACT`, or `OTHER`, with a short
  reason in Brazilian Portuguese (`typeReason`), including scanned, image-only
  PDFs;
- identifies the customer by CNPJ against the customer register synchronized
  from the ERP. The model only reports the CNPJs and the name it read; the
  portal code decides (RN-10). Exactly one customer with a read CNPJ is
  identified; several CNPJs, or a name with no CNPJ match, become at most 5
  `customerOptions` with a `motivo`, and no customer is chosen. Each lookup is
  recorded as a run step (`customer_lookup_cnpj` / `customer_lookup_name`);
- lets the uploader or the manager choose among the options with the new
  `PATCH /documents/:id/customer` (404 → 409 → 422, conditional write; records
  `confirmedBy` and `confirmedAt`);
- keeps a customer from another portfolio on a seller's document, marked
  `outsidePortfolio: true` with the owning seller, identification only and never
  credit data (ADR 0015, option A decided by the PM on 2026-12-06). The manager
  is never restricted;
- ends a corrupted PDF or a blank page `UNREADABLE` with
  "Não foi possível ler este arquivo" instead of `FAILED`.

No migration: the existing `Document` columns hold type, customer, and the
choice; the reason and the options stay in `AgentRun.result`.

### Attention points for the PM (Matheus)

1. **Please review ADR 0015 before the merge** (status `proposed`). It widens
   what a seller sees of another portfolio: code, legal name, CNPJ, and owning
   seller of a customer named by a document, nothing else.
2. **Enumeration through a generic name.** A seller could upload a PDF with a
   generic name (for example "Eletro") and receive up to 5 customers of other
   portfolios with that identification. ADR 0015 accepts the exposure in its
   negative consequences but does not name this deliberate use. Is it
   acceptable, or should name options be limited to the uploader's portfolio?
3. **"At most 2 model calls" is not enforced in code.** The adapter keeps the
   F23 `maxRequests` of 6 (design D1, no change to the adapter loop). The
   recorded fixtures use one request per document, but the real-run measurement
   (task 5.2, about US$ 0.002) was not run.
4. **The unreadable heuristic is broader than the spec text.** Any
   `400 invalid_request_error` from the Anthropic API whose message names the
   PDF becomes `UNREADABLE`, which also covers other PDF refusals (for example
   too many pages). Consistent with design D6.
5. **Archive order.** The `document-triage` capability is introduced by the
   unarchived `f23-agent-foundation`; that change must be archived before this
   one.

### Update after peer review (2026-12-07)

A peer review found two gaps in `customer-match.ts`, both fixed with a
Red → Green cycle (spec and design D1/D3 updated first):

- The name rule worked in one direction only: a document writing a longer name
  than the register ("Eletro Agreste Comércio de Materiais" for "Eletro Agreste
  Ltda") got no option. It now also matches when every word of a legal name of
  at least two words is in the read name; options are ranked by the difference
  in word count, then by code.
- The stored CNPJ is now reduced to digits too, as the F04 search does, so a
  format change in the ERP cannot silently break identification.

Red: `customer-match.test.ts` 4 failed | 13 passed (17). Green: 17/17;
`documents.test.ts` 47/47. Gates: `format:check` clean, `verify` 964 passed,
`test:coverage` 964 passed, `build` clean. Evidence:
`evidence/review-followup-*.txt`.

## OpenSpec, TDD, and documentation

- OpenSpec change: `openspec/changes/f18-triage-type-customer/` (proposal,
  design D1–D9, delta spec, tasks); `openspec validate f18-triage-type-customer
--strict` is valid.
- Affected business capability: `document-triage` (modified: 6 requirements
  added, 5 modified).
- Acceptance scenarios mapped to tests: every scenario of the delta spec is
  mapped in `openspec/changes/f18-triage-type-customer/evidence/scenario-map.md`.
  Test files:

  | Scenarios                                                                                                                                                                                          | Test file                                                                     |
  | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
  | Classify (order, scanned contract, other); CNPJ steps; options by name; outside portfolio; choose (200/400/404/409/422); unreadable; access on the four routes; read detail; type outside the list | `src/app/documents.test.ts` (HTTP)                                            |
  | CNPJ with and without punctuation; unknown CNPJ ignored; two customers' CNPJs; name options; at most five; neither CNPJ nor name                                                                   | `src/modules/documents/customer-match.test.ts` (unit)                         |
  | Corrupted file refused by the API; unrelated API error has no reason                                                                                                                               | `src/shared/ai/ai-agent.test.ts` (adapter)                                    |
  | Identities from every portfolio with the seller's name; stored type and customer; choice once; refusal when identified by CNPJ                                                                     | `src/modules/documents/documents.repository.integration.test.ts` (PostgreSQL) |

- Red evidence (run once, 2026-12-06; `pnpm exec tsc --noEmit` clean):

  ```text
  $ pnpm exec vitest run src/modules/documents/customer-match.test.ts src/shared/ai/ai-agent.test.ts src/app/documents.test.ts
   ❯ src/modules/documents/customer-match.test.ts (13 tests | 13 failed)
   ❯ src/shared/ai/ai-agent.test.ts (21 tests | 1 failed)
   ❯ src/app/documents.test.ts (47 tests | 20 failed)
   Test Files  3 failed (3)
        Tests  34 failed | 47 passed (81)

  $ ERP_API_KEY= pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts
   ❯ src/modules/documents/documents.repository.integration.test.ts (14 tests | 4 failed)
        Tests  4 failed | 10 passed (14)
  ```

  Failures were the expected ones: `Error: Not implemented` from the stubs, no
  `type`/`customer`/options after a run, no lookup step, a corrupted PDF ending
  `FAILED`, and the choice route answering `500`. Full output:
  `evidence/red-unit.txt`, `evidence/red-integration.txt`.

- Green evidence (run once, 2026-12-06):

  ```text
  $ pnpm exec vitest run src/modules/documents/customer-match.test.ts   Tests 13 passed (13)
  $ pnpm exec vitest run src/shared/ai/ai-agent.test.ts                 Tests 21 passed (21)
  $ pnpm exec vitest run src/app/documents.test.ts                      Tests 47 passed (47)
  $ pnpm test
   Test Files  48 passed (48)
        Tests  960 passed (960)
  $ ERP_API_KEY= pnpm test:integration
   Test Files  18 passed | 1 skipped (19)
        Tests  250 passed | 11 skipped (261)
  ```

  Full output: `evidence/green-unit.txt`, `evidence/green-integration.txt`.

- Refactor evidence (run once, 2026-12-06; detail per reader moved to
  `documents.view.ts`, one option schema, `lookupStep` helper, one shared test
  list, and the waiting-document assertion added):

  ```text
  $ pnpm exec tsc --noEmit
  (no errors)
  $ pnpm exec vitest run src/app/documents.test.ts src/modules/documents/customer-match.test.ts
        Tests  60 passed (60)
  $ pnpm test
        Tests  960 passed (960)
  $ ERP_API_KEY= pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts
        Tests  14 passed (14)
  ```

  Full output: `evidence/refactor-unit.txt`, `evidence/refactor-integration.txt`.

- Change summary: `docs/changes/f18-triage-type-customer.md` (status
  `in-progress`; includes the fixture recording, Red, Green, Refactor,
  consolidation gates, and review fixes).
- ADR: [ADR 0015](docs/adr/0015-triage-customer-outside-portfolio.md) — the
  triage identifies a customer from any portfolio and shows a seller only its
  identification (status `proposed`, awaiting the PM's review).
- Archive status: active (the PM archives; `f23-agent-foundation` first).

## Impact

- API/OpenAPI compatibility: additive. New `PATCH /documents/:id/customer`
  (200/400/401/403/404/409/422); `GET /documents/:id` gains `typeReason`,
  `customer`, and `customerOptions`. The option field is `motivo`, as the task
  defines it, an explicit exception to the English naming rule. `openapi.json`
  regenerated; `pnpm openapi:check` clean.
- Database migration and rollback: no migration. Reverting the code is safe: the
  F23 code reads the same `Document` columns and accepts any object in
  `AgentRun.result`, ignoring `typeReason` and `customerOptions`.
- Security and privacy: the portal's identification lookups read every
  portfolio (ADR 0015), returning only code, legal name, CNPJ, and owning seller;
  tests assert no credit field reaches the document answer. The agent's own query
  tools, receivables, contracts, and `GET /customers/:code` stay scoped (RN-08).
  The Anthropic error body is now validated with Zod. No CNPJ, name, or PDF is
  logged.
- Observability and operations: each customer lookup is a run step; the choice
  is recorded as `confirmedBy`/`confirmedAt`. AI cost: one answer per document
  within the F23 limits; the fixture recording cost about US$ 0.004; all tests
  run on recorded answers (US$ 0). `scripts/record-ai-fixtures.ts` now takes the
  set to record (`f23` or `f18`).
- Documentation: ADR 0015 (+ index row), `docs/changes/f18-triage-type-customer.md`
  (+ index row), task `docs/tasks/triage-type-customer.md`, OpenSpec change with
  evidence.

## Verification

Final clean runs after the review fixes (2026-12-06; `evidence/review-fixes.txt`,
`evidence/consolidation-*.txt`):

- [x] `pnpm format:check` — `All matched files use Prettier code style!`
- [x] `pnpm verify` — typecheck, lint, `Tests 960 passed (960)`, architecture
      `3 passed`, `openspec validate --all --strict` `22 passed, 0 failed`,
      openapi check, skills check
- [x] `pnpm test:coverage` — `Tests 960 passed (960)`; statements 96.8%,
      branches 92.16%
- [x] `pnpm test:integration`, when database behavior changes —
      `ERP_API_KEY= pnpm test:integration`: `250 passed | 11 skipped` (the 11
      are the real-ERP suite, skipped without the key; this change does not touch
      the ERP). Run before the review fix, which touched only the AI adapter.
- [ ] `pnpm test:container`, when delivery behavior changes — not applicable: no
      migration, Docker, health check, or runtime delivery change.

`pnpm build` also ran clean (`tsc -p tsconfig.build.json`).

## Checklist

- [x] OpenSpec artifacts were reviewed before implementation.
- [x] Every applicable specification scenario has automated test coverage.
- [x] Dependencies follow `app → modules → shared` and modules remain isolated.
- [x] Inputs and serialized responses are validated with Zod.
- [x] `openapi.json` matches the executable contract.
- [x] Logs contain no bodies, credentials, tokens, cookies, or personal data.
- [ ] Migrations are additive and safe for deployed environments. — Not
      applicable: no migration.
- [x] Compatibility, rollout, and rollback are documented.
- [x] The change summary follows `docs/templates/change.md`, when archiving.
- [x] The ADR follows `docs/templates/adr.md`, when applicable.
- [x] Archive prerequisites passed: applicable tests, typecheck, and strict OpenSpec validation.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
