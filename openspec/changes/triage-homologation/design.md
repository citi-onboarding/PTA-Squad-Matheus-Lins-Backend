## Context

The deployable API has asynchronous multipart upload and detail polling. Task #17 classifies and identifies, #18 builds order proposals, and #19 builds contract proposals. See the proposal and existing F18/F19/F20/F23 deltas. Both proposal fields are nullable. The classification answer includes notes. A human choice is recorded independently.

## Goals / Non-Goals

**Goals:** One Node.js/pnpm command and a small QA kit, using existing authentication and validated response schemas.

**Non-Goals:** Direct AI calls, changes to the product contract, database migrations, or a persistent financial or auditing subsystem.

## Decisions

- Use the API as deployed. Import the existing upload acknowledgement and detail schemas via concrete paths. Use an authorized manager account for commercial coverage. Keep no credentials in arguments or evidence. Direct DB and provider access were excluded because they bypass the actual product workflow.
- Preflight the entire JSON manifest and output before any POST. Resolve physical paths and verify containment, uniqueness, supported PDF signature and size. Reject escaping links and path aliases. Keep the approved PDFs private; the answer key may be committed. Reuse validated bytes or recheck before use to avoid swapping files after preflight.
- Process one document at a time. Capture intent before the POST and persist document progress in a fresh restricted run directory. Produce JSON plus a human-readable Markdown summary from the progress. Use aliases and minimal metadata and omit document names, source text, credentials and personal data. Sequential processing makes outstanding commitments easier to reconcile than parallel uploads.
- Measure elapsed wall time from submission through first terminal observation, including polling, and disclose that sampling delay. Sum all relevant finished agent estimates in micro-USD per document. Incomplete accounting remains unknown and retains a reservation. Stop if the product reports an overrun, the usage cannot be bounded or the deployment limits cannot be confirmed. Keep the command's allowance distinct from the environment budget already enforced by the product.
- Validate against synthetic responses and private temporary files. Keep the sentinel verdict separate. Record no unauthorized effects only with corroboration.

## Risks / Trade-offs

- The API returns estimated agent usage. SDK retries can differ from logical model-request counts. Verify effective deployed limits and budget before live runs and route any mismatch to the product owner.
- The official denominator is pending. Show both ratios and leave the acceptance decision open. Zero denominators have no meaningful percentage.
- Missing terminal results reduce metric coverage and are shown explicitly. Known cost averages include their sample size.
- The Must matrix uses the local PRD v1.1 baseline. Reconcile it with the release guide, later project decisions and CITi kit. Verify portal labels and access to before/after evidence during rehearsal.

## Migration Plan

No migration. Run against an authorized deployment of main and record its SHA. Stop the command to end testing, retain the restricted evidence, and route any product cleanup through approved operations.

## Open Questions

The PM needs to confirm the 90% denominator before commercial sign-off. The answer key is committed and the corpus is the challenge material. QA needs confirmation of the session criteria and the session results before homologation can be completed.
