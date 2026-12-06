## Purpose

Lets sales users follow their orders without asking anyone: list the orders
they may see, read an order with its items, and read its status history (F09,
US-009, EP-04, RN-08, RN-12).

## ADDED Requirements

### Requirement: Sales users list the orders they may see

`GET /orders` MUST require authentication. A seller SHALL receive the orders
they created and the orders of customers whose seller code equals theirs,
whoever created them; a seller without a seller code SHALL receive only the
orders they created. A manager SHALL receive the orders she created. Finance
and administrators MUST receive 403. Orders SHALL be sorted by creation time,
newest first, and by id, highest first, when creation times are equal. Each
order SHALL carry its id, customer code, customer legal name, creation time,
total in integer cents, status, ERP order number or null, source, and creator
id and name.

#### Scenario: Seller lists own and portfolio orders newest first

- **WHEN** a seller with seller code V01 lists orders, and there are an order they created for a V01 customer, an order the manager created for a V01 customer, an order they created for a customer now in V02, and an order another seller created for a V02 customer
- **THEN** the response is 200 with the first three orders, newest first, each with customer code and name, creation time, total, status, ERP number, source, and creator, and without the fourth

#### Scenario: Seller without a seller code

- **WHEN** a seller with no seller code lists orders, and there are an order they created and an order of another customer
- **THEN** only the order they created is returned

#### Scenario: Manager-created order shows the manager as creator

- **WHEN** Patrícia lists orders and the manager created an order for a customer of Patrícia's portfolio
- **THEN** that order is listed with the manager's id and name as creator

#### Scenario: Manager lists the orders she created

- **WHEN** a manager lists orders, and she created one order while a seller created another
- **THEN** the response is 200 with only the order she created

#### Scenario: Finance and administrator cannot list

- **WHEN** finance or an administrator lists orders
- **THEN** the response is 403

#### Scenario: No orders to see

- **WHEN** a seller with no created orders and no portfolio orders lists orders
- **THEN** the response is 200 with an empty list

#### Scenario: No session

- **WHEN** the listing is requested without a valid session
- **THEN** the response is 401

### Requirement: The listing filters by customer text, status, and customer code

The listing SHALL accept optional `q`, `status`, and `customerCode` filters and
apply every filter given. `q` SHALL be trimmed and match, case-insensitively,
any part of the customer's legal name or code; it MUST hold from 1 to 100
characters after trimming. `status` MUST be one of `DRAFT`, `CREDIT_BLOCKED`,
`SUBMITTING`, `SENT_TO_ERP`, or `SUBMIT_ERROR`. `customerCode` SHALL match the
customer code exactly. Filters never widen what the user may see: a customer
the user may not see returns an empty list. An invalid filter MUST receive 400.

#### Scenario: Filter by part of the customer name

- **WHEN** a seller lists orders with `q` set to a lowercase fragment of one customer's legal name
- **THEN** only that customer's visible orders are returned

#### Scenario: Filter by part of the customer code

- **WHEN** a seller lists orders with `q` set to part of one customer's code
- **THEN** only the visible orders of customers whose code contains it are returned

#### Scenario: Filter by status

- **WHEN** a seller lists orders with `status=CREDIT_BLOCKED`
- **THEN** only their visible CREDIT_BLOCKED orders are returned

#### Scenario: Filter by customer code

- **WHEN** a seller lists orders with `customerCode` set to one of their customers
- **THEN** only that customer's visible orders are returned

#### Scenario: Customer outside the user's view

- **WHEN** a seller lists orders with `customerCode` set to a customer of another portfolio for which they created no order
- **THEN** the response is 200 with an empty list

#### Scenario: Invalid filters

- **WHEN** the listing is requested with an unknown status, a status outside the five listed, an empty `q` after trimming, or a `q` longer than 100 characters
- **THEN** the response is 400

### Requirement: Sellers read orders they created or of their portfolio

`GET /orders/:id` MUST let a seller read an order they created, and an order of
a customer in their portfolio created by someone else. Managers and finance
SHALL keep reading any order; administrators MUST receive 403. Besides the
current fields, the detail SHALL carry the customer legal name, source, ERP
order number or null, creation time, creator id and name, and `canEdit`.
`canEdit` SHALL be true for a manager, and for a seller who created the order
and still has its customer in their portfolio; it SHALL be false otherwise,
whatever the status. Reading never grants editing or submission.

#### Scenario: Seller reads a portfolio order created by the manager

- **WHEN** Patrícia reads an order the manager created for a customer of her portfolio
- **THEN** the response is 200 with the items, the manager as creator, and `canEdit` false

#### Scenario: Seller reads their own order

- **WHEN** a seller reads an order they created for a customer still in their portfolio
- **THEN** the response is 200 with customer name, source, ERP number, creation time, the seller as creator, and `canEdit` true

#### Scenario: Seller still reads an order whose customer left the portfolio

- **WHEN** a seller reads an order they created whose customer moved to another portfolio
- **THEN** the response is 200 with `canEdit` false

#### Scenario: Manager reads any order with editing allowed

- **WHEN** a manager reads an order a seller created
- **THEN** the response is 200 with `canEdit` true

#### Scenario: Finance reads without editing

- **WHEN** finance reads any order
- **THEN** the response is 200 with `canEdit` false

#### Scenario: Seller outside both creation and portfolio

- **WHEN** a seller reads an order they did not create of a customer outside their portfolio
- **THEN** the response is 403

#### Scenario: Reading does not allow editing

- **WHEN** Patrícia changes an item of an order the manager created for a customer of her portfolio
- **THEN** the response is 403 and the order does not change

### Requirement: Users read an order's status history

`GET /orders/:id/history` MUST require authentication and apply the same read
rule as the order detail. It SHALL return every status change of the order,
oldest first, each with the previous status or null, the new status, the time,
the user's id and name or null when no user is recorded, and the note or null.

#### Scenario: History with from, to, user, time, and note

- **WHEN** a seller reads the history of their order that went from creation to DRAFT, to SUBMITTING, and to SUBMIT_ERROR with a note
- **THEN** the response is 200 with three entries, oldest first, each with from, to, time, and user name, and the note on the last one

#### Scenario: Portfolio order history

- **WHEN** Patrícia reads the history of an order the manager created for a customer of her portfolio
- **THEN** the response is 200 and the creation entry names the manager

#### Scenario: History outside the seller's view

- **WHEN** a seller reads the history of an order they did not create of a customer outside their portfolio
- **THEN** the response is 403

#### Scenario: History of an unknown order or without a session

- **WHEN** the history of a missing order is requested, or any history is requested without a valid session
- **THEN** the response is respectively 404 or 401
