## Purpose

Let authenticated sellers, managers, and finance users search and consult
customers within their authorized portfolios. F04 (US-004), RN-01, RN-08, RN-13.

## ADDED Requirements

### Requirement: Enforce portfolio access from the active session

Both customer endpoints SHALL require a valid bearer session. SELLER SHALL
access only customers whose seller code exactly equals the nonblank seller
code from the authenticated session. MANAGER and FINANCE SHALL access all
portfolios. Other roles and sellers without a nonblank seller code SHALL
receive 403. The system SHALL disregard client-provided role and portfolio
claims. Errors SHALL use RFC 9457 Problem Details.

#### Scenario: Reject an invalid or absent session

- **WHEN** either customer endpoint receives a missing, malformed, unknown, revoked, or expired bearer token
- **THEN** it returns 401 before input or portfolio checks

#### Scenario: Reject roles and seller sessions without portfolio access

- **WHEN** ADMIN or a SELLER with a missing or blank seller code calls either endpoint
- **THEN** it returns 403 without returning customer data

#### Scenario: Ignore client-supplied identity

- **WHEN** a SELLER submits another seller code or an elevated role in the request
- **THEN** any successful result remains limited to the authenticated seller's portfolio

#### Scenario: Give manager and finance users all portfolios

- **WHEN** a MANAGER or FINANCE user searches for customers across portfolios or consults a known customer
- **THEN** matching customers and requested details are returned regardless of seller assignment

### Requirement: Search the authorized customer portfolio

`GET /customers` SHALL return 200 with `{ "items": [...] }`. Each item SHALL
contain exactly `code`, `legalName`, `cnpj`, `city`, `state`, `sellerCode`,
`status`, and integer `availableLimitCents` as defined by customer credit.
The first six fields are strings. Status is ACTIVE, BLOCKED, or INACTIVE.
An omitted `q` SHALL return the whole authorized portfolio across all statuses,
without pagination. A supplied `q` SHALL be a single nonblank string after
trimming. The search SHALL match literal substrings of legal name or code
regardless of letter case and accents, or a substring of the CNPJ digits with
or without CNPJ punctuation. Items SHALL sort by legal name ascending in
Brazilian Portuguese and then by code ascending. Customer and credit data SHALL
come from the local database. Search p95 SHALL be strictly below two seconds
with representative dataset and request volumes.

#### Scenario: List the full ordered portfolio

- **WHEN** a SELLER calls the endpoint without q and the database contains multiple portfolios, customer statuses, and a legal name tie
- **THEN** only that seller's customers are returned, including blocked and inactive customers, ordered by legal name and code, with their own available limits

#### Scenario: Search by legal name or code

- **WHEN** a SELLER searches by part of a legal name or code with surrounding spaces, different casing, or accents, and there are matches in two portfolios
- **THEN** only matching customers in that seller's portfolio are returned, with the specified item fields

#### Scenario: Search by CNPJ with or without punctuation

- **WHEN** a SELLER searches with all or some CNPJ digits in plain or punctuated form
- **THEN** both forms return the same matching customers in the seller's portfolio

#### Scenario: Reject invalid search terms

- **WHEN** an authorized request supplies empty, whitespace-only, or multiple q values
- **THEN** it returns 400 Problem Details

#### Scenario: Return no match

- **WHEN** an authorized search has no match or the authorized portfolio is empty
- **THEN** it returns 200 with an empty items array

#### Scenario: Compare search text literally

- **WHEN** an authorized request uses a term containing percent, underscore, or letters mixed with digits
- **THEN** those characters are matched literally in legal name or code, and the term does not match a CNPJ by discarding its letters or wildcard characters

#### Scenario: Meet the search response time target

- **WHEN** authorized searches by name, code, CNPJ, and omitted q run against representative customer and receivable volumes
- **THEN** end-to-end response time at the 95th percentile is less than two seconds

### Requirement: Return authorized customer detail and credit

`GET /customers/:code` SHALL look up the exact ERP code. A whitespace-only
path parameter SHALL return 400. A successful response SHALL return 200 with
the search item fields at the top level plus string `segment`, `registeredAt`
as a UTC ISO 8601 date-time, `creditLimitCents`, `openAmountCents`,
`overdueAmountCents`, and `overdueReceivables` from customer credit. It SHALL
return 403 for an existing customer of a different portfolio requested by a
seller and 404 if the customer does not exist and the caller is allowed to
consult customers. Customer and credit data SHALL come from the local database.

#### Scenario: Consult a customer in the seller's portfolio

- **WHEN** a SELLER requests their customer's exact code and the customer has open, overdue, and paid titles
- **THEN** the response returns the specified customer fields, four cent amounts, and only the overdue titles with civil days overdue

#### Scenario: Consult a blocked or inactive customer

- **WHEN** an authorized caller requests a blocked or inactive customer by exact code
- **THEN** the response is 200 and carries the stored status

#### Scenario: Deny a customer from another portfolio

- **WHEN** a SELLER requests the exact code of an existing customer assigned to a different seller
- **THEN** the response is 403 Problem Details without customer fields

#### Scenario: Return not found for an unknown code

- **WHEN** an authorized caller requests a code that does not exist, including a casing variant with no exact match
- **THEN** the response is 404 Problem Details

#### Scenario: Reject a blank customer code

- **WHEN** an authorized caller requests a code consisting of encoded whitespace
- **THEN** the response is 400 Problem Details

### Requirement: Protect customer lookup values in logs

The API SHALL preserve request correlation and status for customer lookups and
MUST omit customer codes, search terms, customer data, and credentials from its
logs, including when requests fail. Client errors MUST omit internal errors
and stack traces.

#### Scenario: Log customer lookups without customer values

- **WHEN** a customer search includes a CNPJ or a detail request includes a customer code, including on unsuccessful requests
- **THEN** request logs contain the request ID and status without the CNPJ, customer code, response fields, or bearer token

#### Scenario: Return a safe error on an internal failure

- **WHEN** customer data cannot be read or an outgoing payload fails validation
- **THEN** the response is generic 500 Problem Details without internal error content and logs omit sensitive inputs and error context

### Requirement: Correlate customer requests using a UUID

For customer lookups, the API SHALL preserve a valid UUID supplied in
`x-request-id` and generate a fresh UUID when the header is invalid or absent.
The effective UUID SHALL identify the request in its logs, appear in the
response `x-request-id` header, and appear as `urn:uuid:<id>` in Problem
Details `instance` when an error occurs. Invalid header values MUST be omitted
from logs and responses.

#### Scenario: Preserve a valid portal request ID

- **WHEN** a customer lookup supplies a valid UUID in `x-request-id`
- **THEN** its response header and log entry use that UUID, and any Problem Details instance uses its UUID URN

#### Scenario: Replace an invalid request ID

- **WHEN** a customer lookup supplies an invalid `x-request-id`
- **THEN** the API generates a UUID and uses it consistently in logs and the response, including any Problem Details instance, without exposing the invalid value

#### Scenario: Generate a request ID when absent

- **WHEN** a customer lookup omits `x-request-id`
- **THEN** the API generates a UUID and uses it consistently in logs and the response, including any Problem Details instance
