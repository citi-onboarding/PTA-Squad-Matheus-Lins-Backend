# F07 RED evidence

## Evidence from the ERP and the test double

The F07 handoff supplied the project manager's official report of Thiago's
2026-12-01 test. It established same-key, same-body replay with 201 and the
original receipt, a 409 for changed content, and one order in the ERP listing.
See [design](design.md) for the source, trial inputs, and limits. Simulated
lost responses and a later 422 are adversarial test cases. The trial did not
establish either outcome, key retention, or simultaneous behavior in the ERP.

## Focused execution

Run on Fedora with Node.js 22 and Docker Engine 29.10.1. The command drops
the real ERP configuration and any existing F07 database override. The suite
starts disposable PostgreSQL through Testcontainers and installs the simulated
ERP transport before constructing the app.

```sh
env -u ERP_API_KEY -u ERP_BASE_URL -u F07_TEST_DATABASE_URL NO_COLOR=1 \
  npm_config_manage_package_manager_versions=false \
  pnpm test:integration src/app/order-submission.integration.test.ts
```

The first attempt inside the sandbox stopped in suite setup with
`Could not find a working container runtime strategy`. With Docker socket
access, Prisma applied all four migrations and the focused suite exited 1
with **35 failing behavior tests and 2 passing controls (37 total)**.
All 35 assertion failures identified a missing
`POST /orders/:id/submit` route. For example, the successful-send case
received 404 instead of 200/201, fresh price review received 404 instead of
409, and the two concurrent tests returned 404 before their HTTP barriers.
The controls exercised a real authenticated draft read against PostgreSQL
and the fake ERP's 201 replay, 409 conflict, and single-record listing. There
were no skipped tests in the completed run.

## Scenario coverage

| Criteria                        | Assertions in the focused suite                                                                                                                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC01–AC05, AC08, AC22           | Verify the submission body and headers, save acceptance and history, prevent a second create after completion, overlap two independently constructed app instances, reject an active competing submit, and read the committed key with an independent database client at the first ERP POST. |
| AC06–AC09, AC14–AC15, AC23–AC24 | Accept upstream before losing the response, compare exact body bytes and keys through automatic and user retries, count distinct accepted orders, verify retry delays and exhaustion, and require a new key only after a definitive refusal and edit.                                        |
| AC10–AC13, AC16–AC18            | Check price review and a new price after confirmation, disable unconfirmed resubmission, re-read credit and receivables, persist the ERP's actual prices, reject inactive customers, and block on either unavailable preflight endpoint.                                                     |
| AC19–AC21                       | Check stored and freshly refreshed portfolio reassignment, seller ownership, manager submission, and rejection of finance and admin before contacting the ERP.                                                                                                                               |

Additional cases exercise item edits before and during dispatch, malformed or
mismatched acceptance receipts, uncertain 422 and 409 results, and an actual
PostgreSQL trigger that rejects the finalization write after ERP acceptance.
The RED run verifies the setup and the expected absence of behavior. The
database and ERP assertions inside the missing route need GREEN execution.

## Review before Green

The tests follow the proposed optimistic preflight in the design, so the
concurrency barrier lets both requests begin their preflight before acquisition.
The price review tests use provisional response field names
(`changes`, `newUnitPriceCents`, and `totalCents`) and can pass through a
`priceReviewId` when the review exposes one. Review that wire contract before
Green. An older tab confirming after another request has stored a newer
review needs a separate assertion once the binding is agreed.

Remaining policy decisions include the stalled `SUBMITTING` recovery path,
the supported interval for delayed replay, and the portal status mappings.
The ambiguous 422 tests expect a provisional 502 `SUBMIT_ERROR` and require
the original key and body to remain intact. The approved 502 for exhausted
transient attempts is tested separately. The PostgreSQL finalization fault
test leaves the recovery path open and requires the original key to survive.
