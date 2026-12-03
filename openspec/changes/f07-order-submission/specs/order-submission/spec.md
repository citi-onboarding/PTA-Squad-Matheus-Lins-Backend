## Purpose

Allows authorized sales users to submit an order to the ERP with reviewed prices
and fresh credit while creating at most one ERP order for each portal order
(F07, US-007, RN-05, RN-07, RN-12).

## ADDED Requirements

### Requirement: Submission requires an authorized sales user

`POST /orders/:id/submit` MUST require authentication. A seller MUST own the
order and still have the customer in their portfolio. Managers SHALL be allowed
to submit eligible orders in any portfolio. Finance and administrators MUST
receive 403 (RN-08).

#### Scenario: AC19 Seller loses the customer

- **WHEN** the seller who owns a draft submits it after the customer moved to another portfolio, including a reassignment discovered during the ERP refresh
- **THEN** the response is 403 and no ERP creation takes place

#### Scenario: AC20 Manager submits another seller's order

- **WHEN** a manager submits an eligible draft owned by another seller
- **THEN** submission is allowed and the history identifies the manager as the actor

#### Scenario: AC21 Finance and administrator cannot submit

- **WHEN** finance or an administrator calls the submission route
- **THEN** the response is 403 and no ERP request or order mutation occurs

#### Scenario: No session, unknown order, or another seller's order

- **WHEN** a request lacks a valid session, names a missing order, or names another seller's order with an otherwise authorized seller session
- **THEN** the response is respectively 401, 404, or 403, with no ERP request or order mutation

### Requirement: Submission requires current prices and fresh credit

Before the first ERP creation, the system SHALL look up the current ERP prices
and verify that the draft has from 1 to 50 distinct active products with
supported quantities (RN-04 through RN-06). It MUST refresh the customer's
status and credit using F06 (RN-01 through RN-03). A changed price MUST be
recorded on the draft and presented for review with the new total in a 409
`PRICE_CHANGED` Problem Details response. `confirmPrices: true` MUST authorize
the latest review stored on the order, including one issued to another user.
An optional `priceReviewId` MUST match that latest review. Any subsequent
change to the reviewed prices requires a new review.

#### Scenario: AC10 Prices changed after drafting

- **WHEN** the ERP product lookup returns a price different from the draft price
- **THEN** the response is 409 `PRICE_CHANGED` with changed items and the new total
- **AND** the draft reflects the new stored prices and total and no ERP create call occurs

#### Scenario: AC11 User confirms the reviewed prices

- **WHEN** an authorized user confirms the exact reviewed prices and the ERP still quotes them
- **THEN** the system refreshes credit after price confirmation using the updated total before it can create the order

#### Scenario: AC12 Prices changed again during review

- **WHEN** the ERP price changed again before the user confirms the prior review
- **THEN** the response is 409 `PRICE_CHANGED` with the latest prices and total and no ERP create call occurs

#### Scenario: Earlier or absent price confirmation

- **WHEN** a user retries without confirmation, or sends a `priceReviewId` that a more recent review superseded
- **THEN** the draft is not sent using that request and the latest review is returned with 409 `PRICE_CHANGED`

#### Scenario: AC16 Credit limit exceeded

- **WHEN** current receivables leave insufficient credit for the draft, including after price confirmation
- **THEN** the order becomes `CREDIT_BLOCKED` with the actor in its history and no ERP create call occurs

#### Scenario: AC17 Customer is inactive

- **WHEN** the current customer status prevents ordering
- **THEN** the order is blocked from ERP creation and remains in `DRAFT`

#### Scenario: AC18 ERP cannot confirm prices or credit

- **WHEN** the ERP cannot confirm current products or credit before the first create call
- **THEN** the response is 422 with reason `ERP_UNAVAILABLE` and no ERP create call or submission key is made

#### Scenario: Empty order or unavailable product

- **WHEN** an order is empty or a product is missing or inactive in the ERP
- **THEN** the user can adjust the draft and no ERP create call or submission key is made

### Requirement: A single request can acquire the right to submit an order

The system MUST exclude simultaneous initial submission of the same order.
It SHALL send a committed `Idempotency-Key` with `cliente`, `itens` containing only
`produto` and `quantidade`, and the portal ID string as `referenciaPortal`.
All requests with one key MUST have identical serialized bodies. An item edit
MUST either complete before the submitted snapshot is validated or fail once
submission has acquired the order (RN-07).

#### Scenario: AC02 Sequential submissions create one ERP order

- **WHEN** a successfully submitted order is submitted again
- **THEN** no second ERP create call occurs and only one ERP order exists

#### Scenario: AC03 Concurrent requests create one ERP order

- **WHEN** two authorized requests overlap on the same eligible draft
- **THEN** exactly one request acquires initial submission and only one ERP order is created

#### Scenario: A stale preflight outlives a competing acquisition

- **WHEN** two submissions preflight the same draft or recovery state and the first request acquires it and returns it to that original status before the second can acquire it
- **THEN** the second request is rejected as stale before dispatch

#### Scenario: AC04 Active submission

- **WHEN** a second request finds a submission actively in `SUBMITTING`
- **THEN** the second request reports the order is already being sent and initiates no ERP create call

#### Scenario: AC05 Completed submission

- **WHEN** a request finds an order in `SENT_TO_ERP`
- **THEN** the API returns HTTP 409 and preserves the ERP number and status without contacting the ERP

#### Scenario: AC08 Key is durable before the ERP receives the request

- **WHEN** the ERP receives the first create request and an independent observer reads the order
- **THEN** the order is `SUBMITTING` and its committed key equals the request header

#### Scenario: AC09 Same key carries the same body

- **WHEN** the ERP receives multiple requests for a key, including after portal retries
- **THEN** the serialized request bodies match exactly even if the ERP catalog changed

#### Scenario: Concurrent item edit

- **WHEN** a draft is edited while price or credit checks are running
- **THEN** a submission based on the old draft does not reach the ERP
- **AND** edits after submission starts cannot change the submitted items

### Requirement: Acceptance records the ERP order number and amounts

After verified ERP acceptance, the portal MUST atomically transition to
`SENT_TO_ERP` and store the ERP number, the actual unit prices in
`unitPriceCents`, subtotals, and total (RN-05, RN-12). The response MUST expose
the resulting status and ERP number. Each order status transition MUST carry
the previous status, next status, time, and acting user.

#### Scenario: AC01 Successful submission

- **WHEN** the ERP returns a valid acceptance matching the order
- **THEN** the portal reports `SENT_TO_ERP` and the returned ERP number and persists both

#### Scenario: AC13 ERP applies a different actual unit price

- **WHEN** the ERP accepts the order with a price different from the prior lookup
- **THEN** the persisted unit prices, subtotals, and total match the ERP receipt

#### Scenario: AC22 Status changes identify the acting user

- **WHEN** credit blocks, initial submission, retry, success, or refusal change the order status
- **THEN** the history records each transition with date, time, and the user responsible for it

### Requirement: Ambiguous outcomes retain replay evidence

A timeout, untrustworthy receipt, or other ambiguous result MUST preserve the
order's key and body. Any subsequent attempt to create MUST reuse both within
conditions where ERP replay is known to be safe. The portal MUST preserve the pending outcome
for reconciliation when it cannot prove a replay is safe. Exhausted transient
creation attempts MUST respond with 502 `SUBMIT_ERROR` (RN-07, RN-15).

#### Scenario: ERP replays an unchanged request

- **WHEN** an unchanged request is repeated with the same key under the conditions verified in the team's 2026-12-01 ERP experiment
- **THEN** the ERP returns 201 with the original order number, items and creation date, and only one order exists for the portal reference

#### Scenario: ERP reports different content for a reused key

- **WHEN** a request would receive the ERP's 409 for a key reused with different content
- **THEN** the portal preserves the original submission identity and creates no order under a replacement key

#### Scenario: AC06 ERP accepts before a timeout

- **WHEN** the ERP accepts and stores an order but the first response times out
- **THEN** a safe replay recovers the original receipt and only one ERP order exists

#### Scenario: AC07 User retries after submission error

- **WHEN** an authorized retry occurs from `SUBMIT_ERROR` and the original request was accepted
- **THEN** the same key and body recover the original ERP number once replay is confirmed safe

#### Scenario: AC23 Retry after 429, 503, or timeout

- **WHEN** the ERP replies with retryable 429 or 503 or the attempt times out
- **THEN** each permitted attempt uses the same key and body and respects the retry delay

#### Scenario: AC24 Transient attempts exhausted

- **WHEN** transient attempts end without a usable ERP receipt
- **THEN** the response is 502 `SUBMIT_ERROR` with the original key and body still persisted

#### Scenario: Process or database fails after upstream acceptance

- **WHEN** the ERP accepted the request but the portal cannot finalize it
- **THEN** the portal retains the original submission identity and any authorized recovery cannot create a duplicate

#### Scenario: Replay guarantee cannot be confirmed

- **WHEN** a previously attempted submission is outside conditions known to support replay or has an unverified key conflict
- **THEN** the portal preserves the unresolved submission and does not create an ERP order with a new key

### Requirement: A definitive refusal returns the order to draft

On a definitive ERP 422 that proves the key has no accepted order, the portal
MUST report the reason in Portuguese, restore `DRAFT` when it can do so without violating the existing one-editable-draft rule,
and then clear the old submission key and body. A later submission MUST start with a fresh key
(RN-07, RN-12).

#### Scenario: ERP reports invalid parameters

- **WHEN** the ERP definitively refuses submission with its documented invalid-parameters reason
- **THEN** the portal explains the relevant item and quantity constraints in Portuguese
- **AND** the response uses safe display text without copying upstream diagnostics

#### Scenario: AC14 Definitive 422

- **WHEN** the ERP definitively refuses creation with 422
- **THEN** the response is 422 with Portuguese detail and the order returns to `DRAFT` without the key and body

#### Scenario: AC15 Edited order after definitive refusal

- **WHEN** the user edits the refused draft and submits again
- **THEN** the ERP receives a new key and the edited quantities

#### Scenario: 422 received after a potentially accepted attempt

- **WHEN** a replay returns 422 and that response does not establish the absence of a prior acceptance
- **THEN** the portal retains the original key and body and does not make the order editable

#### Scenario: A definitive refusal overlaps another editable draft

- **WHEN** the ERP definitively refuses an order and another editable draft already exists for the same owner and customer
- **THEN** the portal reports the refusal, preserves both orders and the original submission identity, and rejects an ordinary retry of the refused submission

#### Scenario: User retry without a configured window

- **WHEN** an authorized user retries after an ambiguous outcome and current checks pass
- **THEN** the portal reuses the original key and exact body without requiring a replay window setting

#### Scenario: User retry detects a changed item price

- **WHEN** current prices differ from the stored item prices when a user retries from `SUBMIT_ERROR`
- **THEN** the portal stores the new prices, returns 409 `PRICE_CHANGED`, keeps the original key and body, and creates nothing
- **AND** after confirmation the retry replays the original key and exact body

#### Scenario: User retry encounters an updated credit block

- **WHEN** a user retries but the current customer's credit is insufficient
- **THEN** the portal reports the credit block, keeps the order in `SUBMIT_ERROR`, and sends no creation request with any key

### Requirement: Enforce submission conflicts and expose credit block details

The API SHALL return HTTP 409 for an authorized repeat submit of a SENT_TO_ERP
or SUBMITTING order. Credit block responses SHALL include reason,
availableLimitCents, totalCents, and excessCents. Amounts that depend on
unavailable credit data SHALL be null.

#### Scenario: Credit refresh fails

- **WHEN** the ERP cannot confirm available credit during submission
- **THEN** the response includes ERP_UNAVAILABLE, the known order total, and null available limit and excess
