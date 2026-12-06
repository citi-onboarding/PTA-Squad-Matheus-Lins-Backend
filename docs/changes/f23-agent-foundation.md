---
change_id: f23-agent-foundation
date: 2026-12-06
status: in-progress
owners: [thiagoac07]
tags: [F23, US-018, US-023, EP-08, RN-08, RN-14, RN-19, documents, ai]
related_adrs: [ADR-0013]
openspec_change: openspec/changes/f23-agent-foundation/
---

# Triage agent foundation: documents, recorded runs, and the allowed tools

## Objective

The API could not receive a document, call an AI model, or record what a model
did. This change adds the PDF upload, the document list and detail, and one AI
adapter that runs the triage agent within the RN-19 tools and records every run,
so the triage tasks #17 to #20 can build on it.

## Change made

- **Database:** an additive migration
  `20261206120000_documents_and_agent_runs` with `Document` (the PDF bytes in
  `content`), `AgentRun`, and `AgentStep`, and the enums `DocumentStatus`,
  `DocumentType`, and `AgentStepKind`.
- **AI adapter** (`src/shared/ai`): `createAiAgent` runs the tool-use loop on the
  Messages API with `@anthropic-ai/sdk` and an injected `fetch`. It refuses tool
  names outside the registry it receives, validates the final answer with Zod
  with one retry, and stops at 6 requests or 55 s. `ai-pricing.ts` prices
  `claude-haiku-5-5` and `claude-sonnet-5-5` with cache writes and reads.
- **Documents module** (`src/modules/documents`): the three routes, the service
  that runs the agent after the upload answers, the Prisma repository, and the
  triage prompt, answer schema, and the seven RN-19 tools. The query tools are
  scoped by `customerPortfolio` of the uploader; the proposal tools write
  nothing; `query_contracts` answers that contracts are not stored yet.
- **Startup:** `server.ts` closes documents left `RECEIVED` or `PROCESSING`
  before the API listens.
- **Configuration:** the optional `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` in
  `env.ts` and `.env.example`.
- **Tests:** real Anthropic responses recorded with fictional PDFs in
  `tests/fixtures/anthropic/` by the hand-run `scripts/record-ai-fixtures.ts`.
  The refused-tool, invalid-answer, refusal, and request-limit cases are those
  recordings with one field changed by `tests/support/anthropic-fixtures.ts`.

## Resulting behavior

- `POST /documents` with one PDF in the `file` field answers `201`
  `{ id, status: "RECEIVED" }`; the run then moves the document to `PROCESSING`
  and ends it `DONE`, `UNREADABLE`, or `FAILED`.
- A file that is not a PDF (declared type or `%PDF-` signature), a file over
  10 MB, or a request without a file answers `400` and stores nothing.
- No session answers `401`; finance and admin get `403` on the three routes.
- A seller lists and opens only the documents they uploaded; another seller's
  document answers the same `404` as an unknown one. The manager sees every
  document.
- `GET /documents/:id` returns the document and every run with model, start,
  end, duration, tokens, estimated cost, result, error, and its ordered steps
  (`READ`, `TOOL_CALL`, `TOOL_REFUSED`, `NOTE`, `CONCLUSION`).
- A tool outside the RN-19 list is refused, recorded as `TOOL_REFUSED`, and the
  run goes on.
- Customer, receivable, and product queries return only the uploader's
  portfolio; a manager's document sees every customer.
- An instruction written in the PDF is not followed and appears as a `NOTE`
  step with its text.
- Two invalid answers in a row end the run `FAILED` with the validation error;
  a corrected answer on the retry ends it normally.
- A missing key, an Anthropic API error, a refusal, the request limit, or the
  deadline end the run `FAILED` with a safe error text, never a 500 to the user.
- After a restart, documents left in progress are `FAILED` with the error
  "interrupted".

## Impact

- **API:** three new routes in `openapi.json`; no existing route changes.
- **Database:** additive migration only; applied migrations are untouched.
- **Environment:** two optional variables. Without `ANTHROPIC_API_KEY` the API
  starts and runs end `FAILED`.
- **Dependencies:** `@anthropic-ai/sdk` and `multer`.
- **Security:** only the API calls the model (RN-14); the key is sent by the SDK
  in the `Authorization` header and is redacted from stored errors. No tool
  writes, sends, or approves (RN-19).
- **Cost:** each run records its estimated cost; nothing caps spending in code.
- **Risk:** a run in progress is lost when the process stops; the user uploads
  the document again.
- **Web:** no change in this repository; the screens are #20.

## Validations executed

- Red: `vitest run` on the five new or changed unit files:
  `Test Files 4 failed | 1 passed (5)`, `Tests 44 failed | 20 passed (64)`.
  `pnpm test:integration` on the repository file: `Tests 8 failed (8)`.
- Green: `pnpm test`: `Test Files 39 passed (39)`, `Tests 681 passed (681)`.
  `pnpm test:integration`: `Test Files 15 passed (15)`,
  `Tests 213 passed (213)`.
- Refactor: `pnpm test`: `Tests 681 passed (681)`; `pnpm test:integration`:
  `Test Files 15 passed (15)`, `Tests 213 passed (213)`; `eslint .` and
  `tsc --noEmit` with no errors.
- Review follow-up: the uploaded file name moved to the Zod schema
  `uploadedFileNameSchema`. Four tests pin the name rule (accents kept, spaces
  trimmed, cut at 255, blank becomes `document.pdf`); they passed on the
  previous code, and two mutations proved them: without the trim
  `Tests 2 failed | 2 passed`, without the fallback `Tests 1 failed | 3 passed`.
- F23 unit files: `ai-agent.test.ts` 12, `ai-pricing.test.ts` 4,
  `documents.agent.test.ts` 6, `documents.test.ts` 26, and `env.test.ts` 20. Integration: `documents.repository.integration.test.ts` 8.
- `prettier --check` on the changed files: `All matched files use Prettier code
style!` (`schema.prisma`, `migration.sql`, `.env.example`, and the generated
  client have no Prettier parser or are not checked).
- `pnpm verify` (after the review follow-up): typecheck, lint,
  `Tests 685 passed (685)`, architecture
  `Tests 3 passed (3)`, `openspec validate --all --strict`
  `Totals: 16 passed, 0 failed (16 items)`, `openapi:check` and `skills:check`
  clean.
- `pnpm test:coverage`: `Tests 685 passed (685)`; all files 96.83 % statements,
  92.78 % branches, 97.53 % functions, 96.93 % lines; `ai-agent.ts` 94.73 %
  statements.
- `pnpm build`: `tsc --noEmit` and `tsc -p tsconfig.build.json` with no errors
  (the top-level `await` in `server.ts` builds).
- `pnpm test:container`: the production image applied every migration,
  `20261206120000_documents_and_agent_runs` included (`All migrations have been
successfully applied.`), and printed `Production container smoke test passed.`
- Real measured run of the adapter with the triage prompt, tools, and answer
  schema on a fictional 3-page PDF (1,622 bytes), `claude-haiku-5-5`: `ok: true`,
  `durationMs: 3576`, `inputTokens: 13783`, `outputTokens: 321`,
  `estimatedCostMicroUsd: 1103` (US$ 0.0011), steps `READ` and
  `TOOL_CALL:query_customers`, `readable: true`, no notes. The 60 s target is met.
- Fixture recording against the real API (Haiku 5.5): four recordings, total
  spend about US$ 0.006.

## Related artifacts

- Proposal: `openspec/changes/f23-agent-foundation/proposal.md`
- Specification: `openspec/changes/f23-agent-foundation/specs/document-triage/spec.md`
- Design: `openspec/changes/f23-agent-foundation/design.md`
- Tasks: `openspec/changes/f23-agent-foundation/tasks.md`
- Task: `docs/tasks/agent-foundation.md`
- ADR: [ADR 0013](../adr/0013-ai-agent-direct-tool-use.md)

## Usage

1. Set `ANTHROPIC_API_KEY` in `.env` (and optionally `ANTHROPIC_MODEL`).
2. Sign in as a seller or the manager and send
   `POST /documents` as `multipart/form-data` with the PDF in `file`.
3. Poll `GET /documents/:id` until the status is `DONE`, `UNREADABLE`, or
   `FAILED`, and read the runs and steps.

To record new fixtures, run `node --import tsx scripts/record-ai-fixtures.ts`
by hand; it spends a few tenths of a cent.

## Implementation notes

- The SDK sends the key as `Authorization: Bearer`, not `x-api-key`.
- `inputTokens` stores uncached, cache-write, and cache-read tokens together;
  the cost prices each kind separately and rounds up once.
- `query_contracts` must be wired to the `Contract` table once F21 is merged.
- The task reserved ADR 0012, but PR #21 merged its own ADR 0012 first, so
  this change uses ADR 0013.
