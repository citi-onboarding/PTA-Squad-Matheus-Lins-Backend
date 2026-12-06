## Purpose

Gives managers and finance the weekly sales indicators without manual work: the revenue of the week by seller and by state compared with the previous week, and the customers with overdue receivables (F13, US-013; F14, US-014).

## ADDED Requirements

### Requirement: Restrict the dashboard indicators to managers and finance

The system SHALL serve `GET /dashboard/weekly-revenue` and `GET /dashboard/overdue-customers` only to an authenticated user with the MANAGER or FINANCE role (RN-08). A request without a valid session MUST receive 401, and a SELLER or ADMIN MUST receive 403, before any indicator is read. Error bodies MUST use the Problem Details shape without internal details.

#### Scenario: Manager reads the indicators

- **WHEN** an authenticated MANAGER requests either route with valid parameters
- **THEN** the response is 200 with the indicator

#### Scenario: Finance reads the indicators

- **WHEN** an authenticated FINANCE user requests either route with valid parameters
- **THEN** the response is 200 with the indicator

#### Scenario: Seller is denied

- **WHEN** an authenticated SELLER requests either route
- **THEN** the response is 403 Problem Details and no indicator is returned

#### Scenario: Admin is denied

- **WHEN** an authenticated ADMIN requests either route
- **THEN** the response is 403 Problem Details and no indicator is returned

#### Scenario: Request without a session

- **WHEN** a request without a valid session calls either route
- **THEN** the response is 401 Problem Details

### Requirement: Resolve the requested week in Recife time

The system SHALL accept an optional `week` query parameter in `YYYY-MM-DD` form naming any day of the wanted week. A week MUST run from Monday 00:00 to the end of Sunday in `America/Recife`. Without `week`, the system MUST use the week that contains the current instant in `America/Recife`. The response MUST carry `weekStart` (the Monday) and `weekEnd` (the Sunday) as `YYYY-MM-DD`. A `week` that is not a real calendar date in that form MUST receive 400 Problem Details.

#### Scenario: Any day selects its week

- **WHEN** a manager requests the weekly revenue with `week=2026-12-03`
- **THEN** `weekStart` is `2026-11-30` and `weekEnd` is `2026-12-06`

#### Scenario: Sunday belongs to the week that started on Monday

- **WHEN** a manager requests the weekly revenue with `week=2026-12-06`
- **THEN** `weekStart` is `2026-11-30` and `weekEnd` is `2026-12-06`

#### Scenario: Current week by default

- **WHEN** a manager requests the weekly revenue without `week` at 2026-12-07T02:00:00Z, which is Sunday 2026-12-06 23:00 in Recife
- **THEN** `weekStart` is `2026-11-30` and `weekEnd` is `2026-12-06`

#### Scenario: Impossible date

- **WHEN** a manager requests the weekly revenue with `week=2026-02-30`
- **THEN** the response is 400 Problem Details

#### Scenario: Malformed date

- **WHEN** a manager requests the weekly revenue with `week=30/11/2026`
- **THEN** the response is 400 Problem Details

### Requirement: Calculate the weekly revenue from issued receivables

The system SHALL calculate the revenue of a week as the sum, in integer cents, of the amounts of the receivables issued in that week, whatever their payment status (RN-17). Receivables loaded from the ERP MUST count only when issued on or after 2026-10-01, and receivables loaded from the legacy spreadsheets MUST count only when issued before 2026-10-01. Each receivable number MUST count once. The issue date MUST be compared in `America/Recife`.

#### Scenario: Revenue of the requested week

- **WHEN** receivables of R$ 1.000,00 and R$ 500,00 were issued on 2026-11-30 and 2026-12-04, one of R$ 700,00 on 2026-11-23, and a manager requests the week of 2026-11-30
- **THEN** `totalCents` is `150000`

#### Scenario: Paid and unpaid receivables both count

- **WHEN** the week holds an ERP receivable with status PAID of R$ 100,00 and one with status OPEN of R$ 200,00
- **THEN** `totalCents` is `30000`

#### Scenario: Issue date in Recife time

- **WHEN** a receivable was issued at 2026-12-07T02:30:00Z, which is Sunday 2026-12-06 23:30 in Recife
- **THEN** it counts in the week of 2026-11-30 and not in the week of 2026-12-07

#### Scenario: October receivable present in both sources counts once

- **WHEN** a receivable issued in October 2026 is held by the ERP and its spreadsheet copy was discarded by the history load
- **THEN** the revenue of its week includes its amount once

#### Scenario: Spreadsheet receivable from October does not count

- **WHEN** a spreadsheet receivable is stored with an issue date on or after 2026-10-01
- **THEN** it is not included in any weekly revenue

#### Scenario: ERP receivable before October does not count

- **WHEN** an ERP receivable is stored with an issue date before 2026-10-01
- **THEN** it is not included in any weekly revenue

#### Scenario: Weeks on both sides of the ERP start

- **WHEN** a spreadsheet receivable was issued on 2026-09-22 and an ERP receivable on 2026-10-06
- **THEN** each counts in the revenue of its own week

### Requirement: Compare the week with the previous week

The system SHALL return `previousTotalCents`, the revenue of the week before the requested one under the same rules, `variationCents` equal to `totalCents` minus `previousTotalCents`, and `variationPercent` equal to `variationCents` divided by `previousTotalCents` times 100, rounded to one decimal place. When `previousTotalCents` is zero, `variationPercent` MUST be `null`.

#### Scenario: Comparison with the previous week

- **WHEN** the week of 2026-11-30 has R$ 1.500,00 and the week of 2026-11-23 has R$ 1.200,00
- **THEN** `previousTotalCents` is `120000`, `variationCents` is `30000`, and `variationPercent` is `25`

#### Scenario: Revenue fell

- **WHEN** the requested week has R$ 200,00 and the previous week has R$ 300,00
- **THEN** `variationCents` is `-10000` and `variationPercent` is `-33.3`

#### Scenario: Previous week without revenue

- **WHEN** the previous week has no issued receivable
- **THEN** `previousTotalCents` is `0` and `variationPercent` is `null`

#### Scenario: Week without revenue

- **WHEN** neither week has an issued receivable
- **THEN** `totalCents` is `0`, `variationCents` is `0`, `variationPercent` is `null`, and `bySeller` and `byState` are empty

### Requirement: Break the weekly revenue down by seller and by state

The system SHALL return `bySeller`, a list of `{sellerCode, sellerName, totalCents}`, and `byState`, a list of `{state, totalCents}`, for the requested week. Each receivable MUST be attributed to the current seller and the current state of its customer. `sellerName` MUST equal `sellerCode`, because the ERP identifies a seller by name. Each list MUST add up to `totalCents`, MUST leave out groups without revenue, and MUST be ordered by `totalCents` descending, then by `sellerCode` or `state` ascending.

#### Scenario: Totals by seller and by state

- **WHEN** the week holds R$ 300,00 for customers of seller `Ana Souza` in `PE`, R$ 500,00 for customers of seller `Bruno Lima` in `PB`, and R$ 200,00 for customers of seller `Bruno Lima` in `PE`
- **THEN** `bySeller` is `Bruno Lima` 70000 then `Ana Souza` 30000, and `byState` is `PB` 50000 and `PE` 50000 in that order

#### Scenario: Seller name repeats the seller code

- **WHEN** a customer's seller code is `Ana Souza`
- **THEN** its `bySeller` entry has `sellerCode` and `sellerName` both equal to `Ana Souza`

#### Scenario: Current portfolio applies to past weeks

- **WHEN** a receivable was issued while its customer belonged to another seller and the customer now belongs to `Ana Souza`
- **THEN** the receivable counts for `Ana Souza`

### Requirement: Report when the receivables were last synchronized

The system SHALL return `lastSyncAt`, the instant when the last successful ERP receivables synchronization finished, as an ISO 8601 instant, or `null` when no such synchronization exists.

#### Scenario: Last successful synchronization

- **WHEN** the last successful receivables synchronization finished at 2026-12-04T12:00:00Z and a later one failed
- **THEN** `lastSyncAt` is `2026-12-04T12:00:00.000Z`

#### Scenario: Never synchronized

- **WHEN** no receivables synchronization has succeeded
- **THEN** `lastSyncAt` is `null`

### Requirement: List the customers with overdue receivables

The system SHALL return, from `GET /dashboard/overdue-customers`, one entry per customer that has at least one overdue receivable, with `code`, `legalName`, `sellerCode`, `sellerName`, `overdueCents` (sum of its overdue amounts in integer cents), `overdueCount` (number of overdue receivables), and `maxDaysLate` (largest number of days late). A receivable MUST be overdue under the same rule as the credit: loaded from the ERP with the stored status OVERDUE (RN-01, ADR 0008). Days late MUST compare civil dates in `America/Recife` and MUST NOT be negative. Customers MUST be listed whatever their customer status. The list MUST be ordered by `maxDaysLate` descending, then `overdueCents` descending, then `code` ascending. `sellerName` MUST equal `sellerCode`.

#### Scenario: Largest delay first

- **WHEN** customer `C0001` has receivables 10 days late and customer `C0002` has receivables 40 days late
- **THEN** the list starts with `C0002` and then `C0001`

#### Scenario: Customer totals

- **WHEN** customer `C0001` has overdue ERP receivables of R$ 100,00 due 5 days ago and R$ 250,00 due 12 days ago, and an open one of R$ 900,00
- **THEN** its entry has `overdueCents` `35000`, `overdueCount` `2`, and `maxDaysLate` `12`

#### Scenario: Tie on days late

- **WHEN** two customers have the same `maxDaysLate`
- **THEN** the one with the larger `overdueCents` comes first, and on a further tie the smaller `code` comes first

#### Scenario: Spreadsheet receivables are not overdue

- **WHEN** a customer's only receivables with status OVERDUE were loaded from the legacy spreadsheets
- **THEN** the customer is not listed

#### Scenario: Paid and open receivables are not overdue

- **WHEN** a customer has only PAID or OPEN ERP receivables
- **THEN** the customer is not listed

#### Scenario: Blocked customer with overdue receivables

- **WHEN** a BLOCKED customer has an overdue ERP receivable
- **THEN** the customer is listed

#### Scenario: Nobody is late

- **WHEN** no customer has an overdue ERP receivable
- **THEN** the response is 200 with an empty list

### Requirement: Filter the overdue customers by portfolio

The system SHALL accept an optional `sellerCode` query parameter on `GET /dashboard/overdue-customers` and, when present, MUST return only customers whose current seller code equals it exactly. An unknown seller code MUST return 200 with an empty list. A blank `sellerCode` MUST receive 400 Problem Details.

#### Scenario: One portfolio

- **WHEN** customers of `Ana Souza` and `Bruno Lima` are late and a manager requests `sellerCode=Ana Souza`
- **THEN** only the customers of `Ana Souza` are listed

#### Scenario: Unknown seller

- **WHEN** a manager requests `sellerCode=Nobody`
- **THEN** the response is 200 with an empty list

#### Scenario: Blank seller

- **WHEN** a manager requests `sellerCode=` with only spaces
- **THEN** the response is 400 Problem Details

### Requirement: Answer within the dashboard time budget

The system SHALL answer `GET /dashboard/weekly-revenue` in less than 3 seconds with the full receivable history loaded (ERP synchronization plus legacy spreadsheets).

#### Scenario: Full history

- **WHEN** the database holds the full receivable history and a manager requests a week
- **THEN** the response arrives in less than 3 seconds

### Requirement: Keep personal data out of dashboard logs

The system MUST NOT write the `sellerCode` filter value, customer names, CNPJs, or per-customer amounts to the logs of the dashboard routes. The request log MUST record the route path without its query string.

#### Scenario: Filtered request is logged without the seller

- **WHEN** a manager requests `GET /dashboard/overdue-customers?sellerCode=Ana Souza`
- **THEN** the request log records the path `/dashboard/overdue-customers` and does not contain `Ana Souza`
