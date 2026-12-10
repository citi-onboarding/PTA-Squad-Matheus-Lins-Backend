## Purpose

Lets a credit-blocked order reach the ERP through a finance decision: the seller
or manager forwards it with a justification, finance sees the queue and approves
(sending the order to the ERP) or refuses it (F08, US-008, RN-03, RN-12).

## ADDED Requirements

### Requirement: Sellers and the manager forward a credit-blocked order to finance

The order's seller or the manager SHALL be able to forward an order in
`CREDIT_BLOCKED` to finance with a justification of 1 to 500 characters after
trimming. The order SHALL become `AWAITING_FINANCE`, keep the justification, and
record the change with from, to, user, time, and the justification as note
(RN-12). A blocked order that is not forwarded SHALL stay `CREDIT_BLOCKED`, with
no deadline and no automatic cancellation. An empty or longer justification MUST
receive 400; finance or admin MUST receive 403; another seller's order MUST
receive 404; an order in any other status MUST receive 409.

#### Scenario: Seller forwards a blocked order

- **WHEN** the seller forwards their `CREDIT_BLOCKED` order with a justification
- **THEN** the order is `AWAITING_FINANCE`, and its history shows the change with the justification, the seller, and the time

#### Scenario: Manager forwards a blocked order

- **WHEN** the manager forwards a seller's `CREDIT_BLOCKED` order with a justification
- **THEN** the order is `AWAITING_FINANCE`

#### Scenario: Invalid justification

- **WHEN** the justification is empty after trimming or longer than 500 characters
- **THEN** the response is 400 and the order stays `CREDIT_BLOCKED`

#### Scenario: Another seller's order

- **WHEN** a seller forwards an order another seller created
- **THEN** the response is 404

#### Scenario: Finance or admin forwards

- **WHEN** finance or admin forwards an order
- **THEN** the response is 403

#### Scenario: Order not blocked

- **WHEN** an order in `DRAFT` or `AWAITING_FINANCE` is forwarded
- **THEN** the response is 409

### Requirement: Finance reads the queue of orders awaiting a decision

`GET /finance/queue` SHALL return, to finance only, every order in
`AWAITING_FINANCE`, oldest forward first, each with the order id, customer code
and name, seller name, total, the customer's current available limit (RN-01),
the amount above it, the justification, and the forward time. Seller, manager,
and admin MUST receive 403.

#### Scenario: Finance opens the queue

- **WHEN** finance reads the queue with one order awaiting finance
- **THEN** the item shows the customer, the seller, the total, the available limit, the excess, and the justification

#### Scenario: Other roles

- **WHEN** a seller, the manager, or admin reads the queue
- **THEN** the response is 403

### Requirement: Finance approves an awaiting order and it is sent to the ERP

Finance SHALL be able to approve an order in `AWAITING_FINANCE`, with no maximum
amount. In the same call the order SHALL become `APPROVED` and be sent to the
ERP through the order submission of US-007, ending `SENT_TO_ERP` with the ERP
number or `SUBMIT_ERROR`, with one ERP order at most (RN-07). The approval SHALL
skip only the credit-limit rule (RN-03): an inactive customer (RN-02) MUST
receive 422, an inactive product (RN-04) MUST receive 422, and a changed ERP
price (RN-05) MUST receive the price review of US-007, confirmed by finance
with `priceReviewId`. When the approval stops before the send, the order SHALL
stay `AWAITING_FINANCE`. The decision's user and time SHALL be kept, and every
change recorded (RN-12). Seller, manager, and admin MUST receive 403; an order
in any other status MUST receive 409.

#### Scenario: Finance approves

- **WHEN** finance approves an order awaiting finance whose total exceeds the available limit
- **THEN** the order is `SENT_TO_ERP` with the ERP number, one ERP order exists, and the history shows `AWAITING_FINANCE` → `APPROVED` → `SUBMITTING` → `SENT_TO_ERP` by finance

#### Scenario: Two approvals of the same order

- **WHEN** finance approves the same order twice at the same time
- **THEN** one ERP order exists, one call succeeds, and the other receives 409

#### Scenario: Customer no longer active

- **WHEN** finance approves an order whose customer is no longer active in the ERP
- **THEN** the response is 422 and the order stays `AWAITING_FINANCE`

#### Scenario: Price changed

- **WHEN** finance approves an order whose ERP price changed
- **THEN** the response is the price review, the order stays `AWAITING_FINANCE`, and approving with that `priceReviewId` sends it

#### Scenario: Other roles approve

- **WHEN** a seller, the manager, or admin approves an order
- **THEN** the response is 403

### Requirement: A retry of an approved send is not blocked by credit

When an approved order's send ends `SUBMIT_ERROR`, a retry through
`POST /orders/:id/submit` SHALL resend the same submission (same key and items)
without applying the credit-limit rule again, while still checking the active
customer. An order that returned to `DRAFT` SHALL pass the credit rule again on
its next send.

#### Scenario: Retry after a failed approved send

- **WHEN** an approved order failed with `SUBMIT_ERROR` and its seller retries the send while the total still exceeds the available limit
- **THEN** the order is sent to the ERP and not blocked by credit

### Requirement: Finance refuses an awaiting order

Finance SHALL be able to refuse an order in `AWAITING_FINANCE` with a reason of 1
to 500 characters after trimming. The order SHALL become `REJECTED`, which is
final, keep the reason, and record the change with the reason as note. An empty
or longer reason MUST receive 400; seller, manager, and admin MUST receive 403;
an order in any other status MUST receive 409.

#### Scenario: Finance refuses

- **WHEN** finance refuses an awaiting order with a reason
- **THEN** the order is `REJECTED` and the seller sees the reason in the order detail

#### Scenario: Invalid reason

- **WHEN** the reason is empty after trimming or longer than 500 characters
- **THEN** the response is 400 and the order stays `AWAITING_FINANCE`

#### Scenario: Refusing twice

- **WHEN** finance refuses an order that is already `REJECTED`
- **THEN** the response is 409

#### Scenario: Other roles refuse

- **WHEN** a seller, the manager, or admin refuses an order
- **THEN** the response is 403

### Requirement: The order detail shows the finance justification and reason

The order detail SHALL include `forwardJustification` and `refusalReason`, each
`null` when absent. Orders in `AWAITING_FINANCE`, `APPROVED`, or `REJECTED`
SHALL NOT accept item changes (409).

#### Scenario: Detail of a forwarded order

- **WHEN** the seller reads an order awaiting finance
- **THEN** the detail shows its justification and a null refusal reason

#### Scenario: Item change while awaiting finance

- **WHEN** the seller changes an item of an order awaiting finance
- **THEN** the response is 409
