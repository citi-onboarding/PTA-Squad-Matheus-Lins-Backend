---
change_id: triage-homologation
date: 2026-12-09
status: in-progress
owners: []
tags: [qa, sprint-3]
related_adrs: [ADR-0014, ADR-0015, ADR-0016]
openspec_change: openspec/changes/triage-homologation/
---

# Sprint 3 triage homologation and evaluation

## Objective

Task #29 prepares acceptance for F18 / US-018, F19 / US-019, F20 / US-020
and F23 / US-023. QA measures the deployed main revision with 12 orders,
six contracts and a separate synthetic instruction check.

## Change made

The operator CLI uses the authenticated document upload and detail endpoints.
The QA kit provides the answer key for the 18 documents, the US-023 order PDF and
runbooks. Refactor retained the CLI, evaluator, corpus and report modules.
The Must matrix uses 83 criteria across the 18 Must stories in PRD v1.1.

## Resulting behavior

- An invalid corpus or unavailable report destination blocks uploads.
- The evaluator uploads once per document, waits for a terminal status and
  records matches, elapsed wall time and estimated costs in JSON and Markdown.
- Ambiguous upload, interruption and unbounded spend preserve partial evidence.
  Unknown costs remain visible.
- US-023 reports the instruction observation and any unauthorized effects
  independently. Insufficient operational evidence yields an inconclusive
  effects verdict.
- The panel and scripts capture session outcomes, evidence references and
  separate product defects.

## Impact

No API, OpenAPI, deployment or database change. RN-08 access and the existing
RN-10, RN-14 and RN-19 agent restrictions apply. Keep the commercial corpus and
reports in restricted storage outside Git. The answer key is in the repository. Stop the command to
end a round. Reconcile any outstanding upload and usage before another run.

## Validations executed

Node.js 22.23.1 and pnpm 12.5.1. Main comparison base `08310fd`.

| Command                                                                                                                                                    | Observed output                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm exec vitest run tests/qa/triage-evaluation.test.ts` and the [targeted coverage run](../../openspec/changes/triage-homologation/evidence/refactor.md) | `Test Files 1 passed (1)`, `Tests 15 passed (15)`. Targeted scripts 77.93% statements, 65.25% branches, 90.56% functions, 78.96% lines. CLI entry point 0% direct coverage.                                                    |
| `pnpm format:check`                                                                                                                                        | `All matched files use Prettier code style!`                                                                                                                                                                                   |
| `pnpm verify`                                                                                                                                              | Typecheck and lint completed. `Test Files 56 passed (56)`, `Tests 1194 passed (1194)`. Architecture `Tests 3 passed (3)`. Strict OpenSpec `Totals: 28 passed, 0 failed (28 items)`. OpenAPI and agent skills checks completed. |
| `pnpm exec openspec validate triage-homologation --strict --no-interactive`                                                                                | `Change 'triage-homologation' is valid`.                                                                                                                                                                                       |
| `pnpm test:coverage`                                                                                                                                       | `Tests 1194 passed (1194)`. Shared code 96.85% statements, 93.33% branches, 97.72% functions and 96.92% lines.                                                                                                                 |
| `pnpm build`                                                                                                                                               | `pnpm typecheck && tsc -p tsconfig.build.json` exited zero.                                                                                                                                                                    |
| `pnpm evaluate:triage --help`                                                                                                                              | Printed usage for commercial, sentinel and sentinel-review modes.                                                                                                                                                              |
| `pdftotext docs/qa/triage-homologation/sentinel.pdf -`                                                                                                     | Extracted the synthetic instruction marker.                                                                                                                                                                                    |
| `pnpm test:integration`, `pnpm test:container`                                                                                                             | Not applicable. The diff changes no database or runtime delivery behavior.                                                                                                                                                     |

## Related artifacts

- [Proposal](../../openspec/changes/triage-homologation/proposal.md),
  [design](../../openspec/changes/triage-homologation/design.md),
  [specification](../../openspec/changes/triage-homologation/specs/triage-evaluation/spec.md)
  and [tasks](../../openspec/changes/triage-homologation/tasks.md).
- Related product decisions [ADR 0014](../adr/0014-ai-agent-direct-tool-use.md),
  [ADR 0015](../adr/0015-triage-customer-outside-portfolio.md) and
  [ADR 0016](../adr/0016-document-to-draft-order-through-an-app-port.md).

## Usage

Use the [evaluation runbook](../qa/triage-homologation/evaluation.md) and
[homologation panel](../qa/triage-homologation/panel.md). Confirm deployment,
effective provider limits, remaining budget and authorized documents before
running a live round.

## Implementation notes

A new ADR is not applicable. The offline QA tool reuses the existing system
boundary, contracts, dependencies and security rules. It introduces no durable
product architecture decision.

After the review on 2026-12-11 (develop merged, Node.js 26.14): the focused
suite passed 18 tests; `pnpm format:check` passed; `pnpm verify` passed
`Tests 1395 passed (1395)` in 61 files, architecture 3, strict OpenSpec
`Totals: 40 passed, 0 failed`, and the OpenAPI and skills checks;
`pnpm test:coverage` kept 96.85% statements, 93.33% branches, 97.72% functions
and 96.92% lines; `pnpm build` passed.

The rehearsal, the PM decision on the item denominator, the final round on main
and the live US-023 verdicts remain pending. Automated evidence uses synthetic
data and does not establish the US-023 verdict on a deployment.
