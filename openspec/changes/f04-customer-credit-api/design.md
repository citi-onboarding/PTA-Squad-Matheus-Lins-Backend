## Context

See [proposal](proposal.md). `createApp` composes Express routers and injects
repositories backed by the shared Prisma client. The products module is the
closest example of an optional search query, an `items` response envelope,
Zod validation, and schema registration for OpenAPI. Its PostgreSQL
case-insensitive search compares accents as written.

The Prisma schema supplies unique customer codes and receivable numbers and
indexes customer seller codes and receivable customer codes. Customer credit
limits and receivable amounts are `Int`. The portal can hold ERP and historical
receivables under the same unique number. F02's synchronization and RN-09
resolve overlapping records upstream.

The ERP sends `limiteCreditoCentavos` and `valorCentavos` as integers. Its
`PAGO`, `EM_ABERTO`, and `VENCIDO` map to PAID, OPEN, and OVERDUE. It sends
`vencimento` as a date-only string. The sync mapper converts that date to
midnight at `-03:00`, represented by the Prisma `DateTime` field `dueAt` backed
by PostgreSQL `TIMESTAMP(3)`. For example, `2026-11-20` maps to
`2026-11-20T03:00:00.000Z`. See ADR-0002 and ADR-0004.

## Goals / Non-Goals

**Goals:** Share a single HTTP-independent credit calculation, enforce
portfolio access at the read boundary, and keep the search query count
independent of portfolio size.

**Non-Goals:** Introducing a cache, database extension, new persistence model,
or alternate session mechanism.

## Decisions

### Credit and civil time

Export a pure calculation with structural inputs and an explicit evaluation
instant. Keep reusable credit and portfolio domain logic in `src/shared` so
subsequent modules can call it without importing the customer module. Wire
the clock through app composition and evaluate it once per request.

US-004 shows open and overdue amounts separately. RN-01 and the PRD glossary
describe them as disjoint kinds of unpaid debt. Use the last synchronized
statuses for membership in the two buckets, retaining the ERP boundary and
preventing duplicate subtraction. The total considers all persisted unpaid
titles for the customer, with existing uniqueness and ERP precedence. A
date-based status rewrite could disagree with the stored ERP snapshot.
Compute calendar-day ordinals from each instant's civil year, month, and day
in `America/Recife`, using built-in `Intl`. Subtract those ordinals and floor
the result at zero for titles in the overdue list. Dividing elapsed instant
time by 24 hours can give the wrong answer near a civil date boundary.

### Portfolio authorization

Expose a pure `canAccessCustomer` function taking the authenticated principal
and the customer's seller code. Require an exact seller-code match and reject a
missing or blank seller code. The ERP currently supplies the seller name as
the seller code, so these comparisons preserve the original stored value.
Authenticate with the middleware used by `createApp` and apply
`requireRole("SELLER", "MANAGER", "FINANCE")` before validation and data access.
`requireAuth` returns 401 for invalid bearer sessions and places
`{ id, role, sellerCode }` from the authenticated user on `request.user`.
`requireRole` returns 401 without a user and 403 for a disallowed role.
Use the same portfolio rules for the list filter and the detail policy.
Detail distinguishes unauthorized existing customers from missing customers
to honor the 403/404 contract and checks portfolio membership before fetching
receivables. A lookup filtered by seller alone would collapse those outcomes.

### Search and PostgreSQL reads

Accept an optional `CustomerRepository` in `createApp` and default it to
`PrismaCustomerRepository`, following the auth, products, and ERP sync
composition patterns. Pass the selected dependency to `CustomerService`.
HTTP tests can provide an implementation of the snapshot interface and
integration tests exercise the default with PostgreSQL. Substituting Prisma
delegates alone would couple HTTP tests to persistence details.

For list, project customer
fields and apply the seller constraint in PostgreSQL before processing
candidates. At the current scale of about 120 customers, normalize those
authorized candidates in TypeScript using Unicode decomposition, removal of
combining marks and case folding. Compare literal substrings. For CNPJ
comparison, accept digits with optional dots, slash, hyphen or whitespace,
require at least one digit, and compare the digits of the term and stored
CNPJ. Return the stored values as supplied. Use a Brazilian Portuguese
collator for legal names and a stable code tie-breaker.

Fetch only the credit inputs for the matching customers in one batched
receivable query limited to OPEN and OVERDUE. Group by customer code and
apply the same credit rules as detail. Skip the receivable query for empty
matches. Detail uses the unique code lookup and fetches the authorized
customer's unpaid receivables in one query. Use a consistent PostgreSQL
read snapshot for each pair of reads so a sync can finish between requests
without mixing a customer's credit inputs across snapshots within one request.
The customer reads use at most two queries per request, excluding established
session I/O. Per-customer reads would grow with result size. SQL accent
extensions and precomputed search columns would require schema or
infrastructure changes before any measured need.

### HTTP, privacy, and OpenAPI

Follow the product catalog's HTTP shape for lists and return a single
top-level object for detail. Validate query and params with Zod and parse
serialized output against the registered schemas. Map unexpected output
validation failures to the generic 500 path so shared inbound Zod handling
does not classify bad server data as a 400. Register the two paths, bearer
security, and applicable Problem Details responses. Regenerate and check
`openapi.json` with the existing scripts.

The current request serializer records the raw URL and the shared error
handler can log raw errors. For these routes, sanitize logging at the app
boundary even when authentication or validation fails. Use request ID,
method, route template, and status for correlation, and omit raw database
error details. Keep customer values out of Problem Details instances with a
safe per-request identifier. Scope the change to these routes and preserve
existing session behavior, including its `lastSeenAt` update (ADR-0005).
For customer requests, validate the incoming `x-request-id` as a UUID before
logging and retain the supplied value verbatim when valid. Otherwise generate
one UUID. Use that effective UUID for the request and response header,
structured logs, and the Problem Details UUID URN. Retain route templates and
omit raw URLs and error context. Other routes keep their current request ID
handling. Customer and receivable records are read-only.

## Risks / Trade-offs

- ERP status can lag behind a Recife date rollover. Credit still deducts the
  title once, and the breakdown reflects the synchronized status until it changes.
- Distinguishing 403 from 404 reveals whether a code exists to a seller.
  The error carries no customer profile or financial fields.
- The candidate scan and batched reads scale with the authorized portfolio and
  its unpaid titles. Measure request p95 with a broad result set and confirm
  bounded query count before considering indexes or search extensions.
- A CNPJ in a GET query can appear in upstream access logs. Verify the
  deployment logging configuration during rollout.

## Migration Plan

Deploy the additive API and generated contract with the existing schema and
ERP sync. Roll back the API and contract together if needed. There is no data
backfill or schema rollback. Record the cross-feature credit and portfolio
invariants in a proposed ADR during Consolidation once verified.
