## MODIFIED Requirements

### Requirement: Calculate available credit in integer cents

The system SHALL expose a reusable credit calculation independent of HTTP.
It SHALL return integer `creditLimitCents`, `openAmountCents` (the sum of
stored OPEN titles), `overdueAmountCents` (the sum of stored OVERDUE titles),
and `availableLimitCents` (the limit minus both subtotals). Only titles that
came from the ERP SHALL count: a title loaded from the legacy spreadsheets
SHALL contribute zero, whatever its status, because the ERP is the system of
record and holds no title issued before 2026-10-01 to update it (RN-01, RN-09).
Each unpaid ERP title SHALL contribute once. PAID titles SHALL contribute zero.
The result SHALL retain a negative balance when debt exceeds the limit.

#### Scenario: Subtract both unpaid status buckets once

- **WHEN** a customer has 1000000 cents of credit, 500000 cents OPEN, and 250000 cents OVERDUE, all from the ERP
- **THEN** the amounts are 1000000, 500000, 250000, and 250000 cents respectively

#### Scenario: Exclude paid titles

- **WHEN** a paid title is present alongside the same unpaid titles
- **THEN** the subtotals and available limit stay the same, and the paid title is absent from the overdue list

#### Scenario: Return full credit when nothing is unpaid

- **WHEN** no title is unpaid
- **THEN** both subtotals are zero, available credit equals the total limit, and the overdue list is empty

#### Scenario: Return a negative available limit

- **WHEN** 750000 cents are unpaid in the ERP against a limit of 500000 cents
- **THEN** the available limit is -250000 cents

#### Scenario: Ignore open spreadsheet titles

- **WHEN** a customer has 5000000 cents of credit, an OPEN ERP title of 1000000 cents, and an OPEN spreadsheet title of 2000000 cents
- **THEN** the open amount is 1000000 cents and the available limit is 4000000 cents

#### Scenario: Return full credit when only spreadsheet titles are unpaid

- **WHEN** a customer's only unpaid titles came from the spreadsheets
- **THEN** both subtotals are zero and available credit equals the total limit

### Requirement: Describe overdue receivables using Recife civil days

The calculation SHALL return `overdueReceivables` containing precisely the
stored OVERDUE titles that came from the ERP; an OVERDUE title loaded from the
legacy spreadsheets SHALL NOT appear (RN-01, RN-09). Each entry SHALL contain
integer `number`, string `installment`, integer `amountCents`, `dueAt` as the
stored due instant (serialized as a UTC ISO 8601 date-time over HTTP), and
integer `daysOverdue`. Days overdue SHALL be the nonnegative difference between
the current and due civil dates in `America/Recife`, with the due date itself at
zero. Entries SHALL be ordered by due date ascending, then number ascending. The
calculation SHALL preserve the synchronized status if it disagrees with the
calendar.

#### Scenario: Count ten civil days and preserve the due instant

- **WHEN** title 9001, installment "1/2", for 250000 cents is OVERDUE with due date November 20 at midnight in Recife, and today is November 30 there
- **THEN** the entry contains number 9001, installment "1/2", amount 250000 cents, the original due instant, and 10 days overdue

#### Scenario: Cross local midnight independently of UTC midnight

- **WHEN** a title was due on November 20, 2026 in Recife and the evaluation time moves from November 21 at 02:59:59 UTC to 03:00:00 UTC
- **THEN** its days overdue changes from zero to one

#### Scenario: Keep stored statuses when the dates disagree

- **WHEN** a stored OPEN title has a past due date and a stored OVERDUE title has a future due date
- **THEN** the titles stay in their respective subtotals and only the OVERDUE title appears in the list, with zero days overdue

#### Scenario: Order multiple overdue titles

- **WHEN** overdue titles have different due dates or share a due date
- **THEN** the earliest due instant appears first and ties are ordered by receivable number

#### Scenario: Leave overdue spreadsheet titles out

- **WHEN** a customer has an OVERDUE spreadsheet title and the customer record is read
- **THEN** that title is not in the overdue list and does not add to the overdue amount
