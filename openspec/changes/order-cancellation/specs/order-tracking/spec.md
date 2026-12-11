## MODIFIED Requirements

### Requirement: The listing filters by customer text, status, and customer code

The listing SHALL accept optional `q`, `status`, and `customerCode` filters and
apply every filter given. `q` SHALL be trimmed and match, case-insensitively,
any part of the customer's legal name or code; it MUST hold from 1 to 100
characters after trimming. `status` MUST be one of `DRAFT`, `CREDIT_BLOCKED`,
`SUBMITTING`, `SENT_TO_ERP`, `SUBMIT_ERROR`, `AWAITING_FINANCE`, `APPROVED`,
`REJECTED`, or `CANCELLED`. `customerCode` SHALL match the customer code exactly. Filters never
widen what the user may see: a customer the user may not see returns an empty
list. An invalid filter MUST receive 400.

#### Scenario: Filter by part of the customer name

- **WHEN** a seller lists orders with `q` set to a lowercase fragment of one customer's legal name
- **THEN** only that customer's visible orders are returned

#### Scenario: Filter by part of the customer code

- **WHEN** a seller lists orders with `q` set to part of one customer's code
- **THEN** only the visible orders of customers whose code contains it are returned

#### Scenario: Filter by status

- **WHEN** a seller lists orders with `status=CREDIT_BLOCKED`
- **THEN** only their visible CREDIT_BLOCKED orders are returned

#### Scenario: Filter by a finance status

- **WHEN** a seller lists orders with `status=AWAITING_FINANCE`
- **THEN** only their visible orders awaiting finance are returned

#### Scenario: Filter by cancelled orders

- **WHEN** a seller lists orders with `status=CANCELLED`
- **THEN** only their visible cancelled orders are returned

#### Scenario: Filter by customer code

- **WHEN** a seller lists orders with `customerCode` set to one of their customers
- **THEN** only that customer's visible orders are returned

#### Scenario: Customer outside the user's view

- **WHEN** a seller lists orders with `customerCode` set to a customer of another portfolio for which they created no order
- **THEN** the response is 200 with an empty list

#### Scenario: Invalid filters

- **WHEN** the listing is requested with an unknown status, an empty `q` after trimming, or a `q` longer than 100 characters
- **THEN** the response is 400
