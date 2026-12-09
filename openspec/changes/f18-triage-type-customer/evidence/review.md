# Review (task 5.4, citi-review-change, 2026-12-06)

Base: `main` (ae3ae2d), full diff plus untracked files. Rerun during the review:
`vitest run src/modules/documents src/app/documents.test.ts src/shared/ai`
(5 files, 91 tests passed), `pnpm openapi:check` (clean),
`openspec validate f18-triage-type-customer --strict` (valid). Other gates taken
from `consolidation-*.txt`, recorded after the last code edit.

No production break and no architecture-boundary violation found.

## Findings

1. **Anthropic error body read without Zod** (maintenance, low).
   `src/shared/ai/ai-agent.ts` `reasonOf` casts `error.error` instead of
   validating it; a change in the body's shape would silently turn a corrupted
   PDF into `FAILED`. Fix: a Zod schema of the error envelope with `safeParse`,
   reused by `describe`. AGENTS.md Code Review Rules, rule 3.
2. **Rollback not documented** (PR contract, low). `docs/changes` §Impact
   describes compatibility but not rollback. PR checklist item 8.

Both findings were fixed on 2026-12-06 with the user's OK; reruns in
`review-fixes.txt` and in `docs/changes` "Review fixes".

## Observations for the PR and the PM

- The task's "at most 2 model calls" is not enforced by code (`maxRequests`
  stays 6, design D1); only the real-run measurement (5.2) would show it.
- The unreadable heuristic (`\bpdf\b` on a 400 `invalid_request_error`) also
  covers other PDF refusals, such as too many pages; consistent with design D6,
  wider than the spec text.
- ADR 0015: a seller could upload a PDF with a generic name and learn up to 5
  customers of other portfolios (identification only). Accepted in the ADR's
  Negative consequences, but this deliberate use is not named.
- Readability: literal combining marks in `customer-match.ts`; `sa` and `me` in
  `COMPANY_SUFFIXES` are already removed by the 3-letter minimum.

## PR checklist

Met: OpenSpec before implementation; every scenario tested; dependency
direction; `openapi.json` in sync; no personal data in logs; change summary and
ADR follow the templates; archive prerequisites. Partial: Zod on external data
(finding 1); compatibility/rollout/rollback (finding 2). Not applicable:
migrations.
