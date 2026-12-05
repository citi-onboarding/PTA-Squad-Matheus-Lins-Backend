## Purpose

Lets the manager and the sellers act on churn risk: the model's results are
stored per customer, the customers at risk are listed by portfolio, contacts
are recorded, and the customer detail shows the risk band (F27, US-004,
US-026, US-027, RN-08, RN-18, RN-20).

## ADDED Requirements

### Requirement: Churn risk results are stored per customer and calculation date

The portal database SHALL store churn risk results written by the churn model,
each with customer code, calculation time, probability, band, main reason, and
model version. The probability MUST be between 0 and 1 inclusive, the band MUST
be one of `HIGH`, `MEDIUM`, or `LOW`, the main reason MUST NOT be blank, and the
customer MUST exist. A second result for the same customer and calculation time
MUST be rejected. No API route SHALL create, change, or delete a risk result.

#### Scenario: Valid result is stored

- **WHEN** a result with probability 0.82, band `HIGH`, a main reason, and a model version is written for an existing customer
- **THEN** it is stored and can be read back with the same values

#### Scenario: Out-of-range probability is rejected

- **WHEN** a result with probability 1.2 or -0.1 is written
- **THEN** the database rejects it

#### Scenario: Blank reason is rejected

- **WHEN** a result with a blank main reason is written
- **THEN** the database rejects it

#### Scenario: Duplicate calculation is rejected

- **WHEN** a second result is written for the same customer and calculation time
- **THEN** the database rejects it

#### Scenario: Unknown customer is rejected

- **WHEN** a result is written for a customer code that does not exist
- **THEN** the database rejects it

#### Scenario: No route writes risk results

- **WHEN** an authenticated manager sends POST, PUT, PATCH, or DELETE to `/churn-risks` or to `/churn-risks/{customerCode}`
- **THEN** the response is 404 and no risk result is created, changed, or deleted

### Requirement: Users list the customers at risk they may see

`GET /churn-risks` MUST require authentication. It SHALL return, for each
customer with status `ACTIVE` that has at least one result, only the result
with the latest calculation time. A seller SHALL receive only customers whose
seller code equals theirs; manager and finance SHALL receive every customer.
Administrators and sellers without a seller code MUST receive 403. Items SHALL
be sorted by probability, highest first, then by customer code. Each item SHALL
carry customer code, legal name, segment, seller code and the name of the
seller user with that code (or null), band, probability, main reason,
calculation time, last purchase time (the latest issue date of the customer's
receivables, or null), revenue of the last 12 months in integer cents (the sum
of the customer's receivables of any source and status issued in the 12 months
before the request), and the last contact visible to the user (or null).

#### Scenario: Only the latest calculation appears

- **WHEN** a customer has a `MEDIUM` result calculated on 2026-11-24 and a `HIGH` result calculated on 2026-12-01, and the manager lists
- **THEN** the customer appears once, with band `HIGH` and the 2026-12-01 calculation time

#### Scenario: Highest risk first

- **WHEN** the manager lists and the latest results have probabilities 0.55, 0.91, and 0.74
- **THEN** the items come in the order 0.91, 0.74, 0.55

#### Scenario: Seller sees only their portfolio

- **WHEN** a seller with seller code V01 lists, and customers of V01 and V02 have `HIGH` results
- **THEN** only the V01 customers are returned

#### Scenario: Inactive and blocked customers are left out

- **WHEN** a customer with status `INACTIVE` and one with status `BLOCKED` have `HIGH` results, and the manager lists
- **THEN** neither customer is returned

#### Scenario: Item fields

- **WHEN** the manager lists, and a customer of seller V01 (user "Patrícia") has receivables issued 13 months ago, 6 months ago, and 10 days ago
- **THEN** the item carries seller code V01 and name "Patrícia", last purchase equal to the issue date of 10 days ago, and revenue equal to the sum of the receivables of 6 months and 10 days ago

#### Scenario: Customer without receivables or seller user

- **WHEN** a listed customer has no receivables and no user has its seller code
- **THEN** the item carries last purchase null, revenue 0, and seller name null

#### Scenario: Administrator and seller without code are refused

- **WHEN** an administrator or a seller without a seller code lists
- **THEN** the response is 403

#### Scenario: Nothing at risk

- **WHEN** a seller whose customers have only `LOW` results lists without filters
- **THEN** the response is 200 with an empty list

#### Scenario: No session

- **WHEN** the listing is requested without a valid session
- **THEN** the response is 401

### Requirement: The listing filters by band, seller, and segment

Without a `band` filter the listing SHALL return only customers whose latest
result is `HIGH` or `MEDIUM`. `band` SHALL accept one of `HIGH`, `MEDIUM`, or
`LOW` and return only customers whose latest result has that band. `sellerCode`
and `segment` SHALL be trimmed exact matches on the customer, combined with
every other filter and with the seller's portfolio. An invalid `band` or a
blank `sellerCode` or `segment` MUST receive 400.

#### Scenario: Default bands

- **WHEN** the manager lists without filters, and latest results are `HIGH`, `MEDIUM`, and `LOW`
- **THEN** only the `HIGH` and `MEDIUM` customers are returned

#### Scenario: An older band does not count

- **WHEN** a customer's latest result is `LOW` and an older one is `HIGH`, and the manager lists without filters
- **THEN** the customer is not returned

#### Scenario: Low band on request

- **WHEN** the manager lists with `band=LOW`
- **THEN** only the customers whose latest result is `LOW` are returned

#### Scenario: Manager filters by seller and segment

- **WHEN** the manager lists with `sellerCode=V01` and `segment=Construtora`
- **THEN** only V01 customers of segment Construtora are returned, highest probability first

#### Scenario: Seller filters by another seller

- **WHEN** a seller with seller code V01 lists with `sellerCode=V02`
- **THEN** the response is 200 with an empty list

#### Scenario: Filters are trimmed

- **WHEN** the manager lists with `sellerCode=%20V01%20` and `segment=%20Varejo%20`
- **THEN** the filters apply as `V01` and `Varejo`

#### Scenario: Invalid filter

- **WHEN** the listing is requested with `band=CRITICAL` or a blank `segment`
- **THEN** the response is 400

### Requirement: Users record contacts with customers

`POST /churn-risks/{customerCode}/contacts` MUST require authentication and
SHALL accept an optional `note`. Sellers, managers, and finance MAY record a
contact for a customer they may see, whether or not it has a risk result. The
contact SHALL store the customer, the user, and the server time of the request
as contact time; the note SHALL be trimmed and a blank note SHALL be stored as
null. The response SHALL be 201 with the contact id, customer code, contact
time, note, and user id and name. A note that is not text, or over 500
characters, MUST receive 400.
An unknown customer, or a customer outside a seller's portfolio, MUST receive 404. Administrators and sellers without a seller code MUST receive 403.
Contacts MUST NOT be edited or deleted through the API.

#### Scenario: Seller records a contact

- **WHEN** a seller with seller code V01 records a contact with note "Ligou, vai comprar na semana que vem" for a V01 customer
- **THEN** the response is 201 with the customer code, the request time as contact time, the note, and the seller's id and name

#### Scenario: Contact without a note

- **WHEN** a manager records a contact with no note or a blank note
- **THEN** the response is 201 with note null

#### Scenario: Note too long

- **WHEN** a contact is recorded with a note of 501 characters
- **THEN** the response is 400 and nothing is stored

#### Scenario: Note that is not text

- **WHEN** a contact is recorded with a number as note
- **THEN** the response is 400 and nothing is stored

#### Scenario: Customer outside the portfolio or unknown

- **WHEN** a seller with seller code V01 records a contact for a V02 customer or for an unknown customer code
- **THEN** the response is 404 and nothing is stored

#### Scenario: Unknown customer for the manager

- **WHEN** a manager records a contact for an unknown customer code
- **THEN** the response is 404

#### Scenario: Contacts cannot be edited or deleted

- **WHEN** an authenticated manager sends PATCH or DELETE to `/churn-risks/{customerCode}/contacts/{id}`
- **THEN** the response is 404

#### Scenario: Administrator and seller without code are refused

- **WHEN** an administrator or a seller without a seller code records a contact
- **THEN** the response is 403

#### Scenario: No session

- **WHEN** a contact is recorded without a valid session
- **THEN** the response is 401

### Requirement: The listing shows the last contact the user may see

Each listing item SHALL carry the most recent contact for that customer that
the user may see, with contact time, user id and name, and note, or null when
there is none. A seller SHALL see only contacts they recorded; manager and
finance SHALL see contacts recorded by anyone.

#### Scenario: Manager sees a seller's contact

- **WHEN** seller V01 records a contact for a V01 customer at risk, and the manager lists
- **THEN** the customer's item carries that contact with its time, the seller's name, and the note

#### Scenario: Another seller does not see the record

- **WHEN** seller A recorded a contact for a customer of a shared seller code, and seller B with the same seller code lists
- **THEN** seller B's item for that customer carries last contact null

#### Scenario: Most recent contact wins

- **WHEN** the manager recorded two contacts for a customer, on 2026-12-01 and 2026-12-03
- **THEN** the item carries the 2026-12-03 contact

### Requirement: The customer detail shows the churn risk band

`GET /customers/{code}` SHALL carry `churnRisk` with the band, main reason, and
calculation time of the customer's latest risk result, or null when the
customer has no result (US-004). `POST /customers/{code}/refresh` (F03) answers
the same detail, so it SHALL carry the same `churnRisk`. Every other field and
error of the customer detail SHALL stay as it is.

#### Scenario: Customer with results

- **WHEN** a customer has a `MEDIUM` result calculated on 2026-11-24 and a `HIGH` result calculated on 2026-12-01, and an authorized user reads its detail
- **THEN** `churnRisk` carries band `HIGH`, the main reason of that result, and the 2026-12-01 calculation time

#### Scenario: Customer without results

- **WHEN** a customer has no risk result and an authorized user reads its detail
- **THEN** `churnRisk` is null

#### Scenario: Refreshed customer detail

- **WHEN** a customer has a `HIGH` result and an authorized user refreshes it from the ERP
- **THEN** the refreshed detail carries the same `churnRisk` as `GET /customers/{code}`

### Requirement: Sample risk data exists only in local environments

The project SHALL provide a command that writes sample risk results for the
active customers of a local database so screens can be built before the model
exists. Running it again MUST NOT duplicate results. With `NODE_ENV` set to
`production` it MUST stop with an error before writing anything.

#### Scenario: Local run

- **WHEN** the sample command runs on a local database with active customers
- **THEN** every active customer has two results one week apart, the latest results include `HIGH`, `MEDIUM`, and `LOW`, and every result carries the model version `local-sample`

#### Scenario: Second run

- **WHEN** the sample command runs twice
- **THEN** the number of stored results does not change on the second run

#### Scenario: Production refusal

- **WHEN** the sample command runs with `NODE_ENV=production`
- **THEN** it exits with an error and writes nothing
