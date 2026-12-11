## ADDED Requirements

### Requirement: Restrict the monthly revenue to managers and finance

The system SHALL serve `GET /dashboard/monthly-revenue` and `GET /dashboard/monthly-revenue/:month` only to an authenticated user with the MANAGER or FINANCE role (RN-08). A request without a valid session MUST receive 401, and a SELLER or ADMIN MUST receive 403, before any revenue is read. Error bodies MUST use the Problem Details shape without internal details.

#### Scenario: Manager reads the monthly revenue

- **WHEN** an authenticated MANAGER requests either route with valid parameters
- **THEN** the response is 200 with the revenue

#### Scenario: Finance reads the monthly revenue

- **WHEN** an authenticated FINANCE user requests either route with valid parameters
- **THEN** the response is 200 with the revenue

#### Scenario: Seller is denied

- **WHEN** an authenticated SELLER requests either route
- **THEN** the response is 403 Problem Details and no revenue is returned

#### Scenario: Admin is denied

- **WHEN** an authenticated ADMIN requests either route
- **THEN** the response is 403 Problem Details and no revenue is returned

#### Scenario: Request without a session

- **WHEN** a request without a valid session calls either route
- **THEN** the response is 401 Problem Details

### Requirement: Resolve the requested months in Recife time

The system SHALL accept months in `YYYY-MM` form: the optional `from` and `to` query parameters of `GET /dashboard/monthly-revenue`, and the `:month` path parameter of `GET /dashboard/monthly-revenue/:month`. A month MUST run from the first day 00:00 to the start of the next month in `America/Recife`, compared with half-open bounds. Without `from`, the system MUST use `2025-01`; without `to`, the month that contains the current instant in `America/Recife`. A month that is malformed or not a real month, a parameter supplied more than once, `from` after `to`, a month before `2025-01`, or a month after the current month MUST receive 400 Problem Details.

#### Scenario: Default range

- **WHEN** a manager requests the monthly revenue without `from` and `to` at an instant in December 2026 in Recife
- **THEN** the response lists every month from `2025-01` to `2026-12`

#### Scenario: Current month at the turn of the month in UTC

- **WHEN** a manager requests the monthly revenue without `to` at 2027-01-01 01:00 UTC, which is still 2026-12-31 in Recife
- **THEN** the last month listed is `2026-12`

#### Scenario: Explicit range

- **WHEN** a manager requests the monthly revenue with `from=2026-08` and `to=2026-11`
- **THEN** the response lists `2026-08`, `2026-09`, `2026-10`, and `2026-11`

#### Scenario: Malformed month

- **WHEN** a manager requests either route with a month such as `2026-13`, `2026-1`, or `10/2026`
- **THEN** the response is 400 Problem Details

#### Scenario: Range in the wrong order

- **WHEN** a manager requests the monthly revenue with `from=2026-11` and `to=2026-08`
- **THEN** the response is 400 Problem Details

#### Scenario: Month before the history

- **WHEN** a manager requests either route with the month `2024-12`
- **THEN** the response is 400 Problem Details

#### Scenario: Future month

- **WHEN** a manager requests either route with a month after the current month in Recife
- **THEN** the response is 400 Problem Details

#### Scenario: Repeated parameter

- **WHEN** a manager requests the monthly revenue with `from` supplied twice
- **THEN** the response is 400 Problem Details

### Requirement: Calculate the revenue of each month from issued receivables

The system SHALL calculate the revenue of a month as the sum, in integer cents, of the amounts of the receivables issued in that month, whatever their payment status (RN-17, ADR 0013). Receivables loaded from the ERP MUST count only when issued on or after 2026-10-01, and receivables loaded from the legacy spreadsheets MUST count only when issued before 2026-10-01. Each receivable number MUST count once. The response MUST list every month of the range in ascending order as `{month, totalCents, source}`, including months without revenue with `totalCents` 0. `source` MUST be `SPREADSHEET` for months before `2026-10` and `ERP` from `2026-10` on.

#### Scenario: Revenue of each month

- **WHEN** receivables were issued in 2026-08 and 2026-09 and a manager requests that range
- **THEN** each month carries the sum of the amounts of its receivables

#### Scenario: Paid and unpaid receivables both count

- **WHEN** a month has a PAID, an OPEN, and an OVERDUE receivable
- **THEN** the month total includes the three amounts

#### Scenario: Month without revenue

- **WHEN** a month of the range has no receivable
- **THEN** that month is listed with `totalCents` 0

#### Scenario: Issue date in Recife time

- **WHEN** a receivable was issued on 2026-08-31 at 23:30 in Recife (2026-09-01 02:30 UTC)
- **THEN** it counts in `2026-08` and not in `2026-09`

#### Scenario: October receivable present in both sources counts once

- **WHEN** a receivable of 2026-10 is stored from the ERP and its spreadsheet copy was discarded by the history load
- **THEN** the total of `2026-10` counts it once

#### Scenario: Months on both sides of the ERP start

- **WHEN** a manager requests `from=2026-09` and `to=2026-10`
- **THEN** `2026-09` has source `SPREADSHEET` with the spreadsheet receivables and `2026-10` has source `ERP` with the ERP receivables

#### Scenario: Receivable of the wrong source for its month does not count

- **WHEN** a spreadsheet receivable was issued in 2026-10 or an ERP receivable was issued in 2026-09
- **THEN** neither counts in its month

### Requirement: Report when the receivables were last synchronized in the monthly revenue

The monthly revenue SHALL carry `lastSyncAt`: the end of the last successful ERP receivables synchronization as an ISO instant, or `null` when there is none.

#### Scenario: Last successful synchronization

- **WHEN** the receivables were synchronized successfully and a later synchronization failed
- **THEN** `lastSyncAt` is the end of the successful one

#### Scenario: Never synchronized

- **WHEN** no ERP receivables synchronization has succeeded
- **THEN** `lastSyncAt` is `null`

### Requirement: Break the revenue of one month down by seller

The detail of a month SHALL return `{month, totalCents, bySeller, byCategory}`, where `totalCents` equals the month's revenue in the monthly list. `bySeller` MUST list `{sellerCode, sellerName, totalCents}` using each customer's current seller (ADR 0013), with `sellerName` equal to `sellerCode`. Its sum MUST equal `totalCents`. It MUST be ordered by `totalCents` descending, then `sellerCode` ascending, and leave out sellers with zero.

#### Scenario: Totals by seller

- **WHEN** a month has receivables of customers of two sellers
- **THEN** `bySeller` has one entry per seller, largest first, and the entries add up to `totalCents`

#### Scenario: Current portfolio applies to past months

- **WHEN** a customer moved to another seller after a month
- **THEN** that month's revenue of the customer is attributed to the current seller

#### Scenario: Month without revenue

- **WHEN** a manager requests the detail of a month without receivables
- **THEN** the response is 200 with `totalCents` 0 and empty `bySeller` and `byCategory`

### Requirement: Break the revenue of one month down by category through its origin order items

The detail of a month SHALL allocate each receivable over the product categories of the items of its origin order and return `byCategory` as `{category, totalCents}`. The origin order items MUST be:

- for a spreadsheet receivable, the legacy order lines with the receivable's legacy order number and customer, excluding cancelled lines;
- for an ERP receivable, the items of the portal order with the receivable's ERP order number and customer.

A receivable MUST never be matched with an order of the other source or of another customer. The amount MUST be split in proportion to the item value (the line total of a legacy line, the subtotal of a portal item), each share rounded down to whole cents, and the remaining cents MUST go to the item of largest value, the lowest product code winning a tie. The category of an item is the current category of its product. A receivable without origin order items, or whose items add up to zero, MUST go to the category `"Sem categoria identificada"`. The sum of `byCategory` MUST equal `totalCents`. `byCategory` MUST be ordered by `totalCents` descending, then `category` ascending, and leave out categories with zero.

#### Scenario: Proportional split

- **WHEN** a receivable of R$ 100,00 comes from an order with an item of R$ 30,00 in category A and an item of R$ 70,00 in category B
- **THEN** category A gets R$ 30,00 and category B gets R$ 70,00

#### Scenario: Remainder of cents on the largest item

- **WHEN** a receivable of R$ 0,10 comes from an order with an item of R$ 2,00 in category A and two items of R$ 1,00 in categories B and C
- **THEN** B and C get R$ 0,02 each and A gets R$ 0,06 (R$ 0,05 rounded down plus the remaining R$ 0,01), adding up to R$ 0,10

#### Scenario: Tie on the largest item

- **WHEN** the two largest items of an order have the same value
- **THEN** the remaining cents go to the item with the lowest product code

#### Scenario: Installments split like their order

- **WHEN** two installments of the same order are issued in the month
- **THEN** each installment is split over the same items and both shares count

#### Scenario: Receivable without origin order items

- **WHEN** an ERP receivable has no portal order with its ERP order number and customer
- **THEN** its amount goes to `"Sem categoria identificada"`

#### Scenario: Cancelled legacy lines are left out

- **WHEN** a legacy order has an invoiced line in category A and a cancelled line in category B
- **THEN** the whole receivable goes to category A

#### Scenario: Legacy order with only cancelled lines

- **WHEN** every line of a spreadsheet receivable's legacy order is cancelled
- **THEN** its amount goes to `"Sem categoria identificada"`

#### Scenario: ERP order number equal to a legacy order number

- **WHEN** an ERP receivable has an ERP order number that is also the number of a legacy order of the same customer, and no portal order matches it
- **THEN** its amount goes to `"Sem categoria identificada"` and is not split over the legacy lines

#### Scenario: ERP order number used by two customers

- **WHEN** two customers have receivables with the same ERP order number and the portal order with that number belongs to one of them
- **THEN** that customer's receivable is split over the order items and the other customer's receivable goes to `"Sem categoria identificada"`

#### Scenario: Categories add up to the month total

- **WHEN** a manager requests the detail of a month with receivables of both allocated and unallocated orders
- **THEN** the entries of `byCategory` add up to `totalCents`

### Requirement: Answer the monthly revenue within the dashboard time budget

The system SHALL answer `GET /dashboard/monthly-revenue` for the default range and `GET /dashboard/monthly-revenue/:month` for any month in less than 3 seconds with the full history loaded.

#### Scenario: Full history

- **WHEN** the ERP receivables and the spreadsheet receivables of the whole history are loaded and a manager requests the monthly revenue and the detail of a month
- **THEN** each response arrives in less than 3 seconds
