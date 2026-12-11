## Purpose

Lets the seller or the manager cancel an order that has not left yet (draft or
credit-blocked), recorded as final in the history (F08, RN-12, DistriLux
request of 2026-12-02).

## ADDED Requirements

### Requirement: The seller or manager cancels a draft or credit-blocked order

The order's seller or the manager SHALL be able to cancel an order in `DRAFT`
or `CREDIT_BLOCKED` with an optional reason of at most 500 characters after
trimming. The order SHALL become `CANCELLED` and the change SHALL be recorded
with from, to, user, time, and the reason as note (RN-12). `CANCELLED` SHALL be
final. A reason longer than 500 characters MUST receive 400; finance or admin
MUST receive 403; another seller's order MUST receive 404; an order in any other
status, including `CANCELLED`, MUST receive 409.

#### Scenario: Seller cancels a credit-blocked order with a reason

- **WHEN** the seller cancels their `CREDIT_BLOCKED` order with a reason
- **THEN** the order is `CANCELLED` and its history shows the change with the seller, the time, and the reason

#### Scenario: Manager cancels a seller's draft without a reason

- **WHEN** the manager cancels a seller's `DRAFT` order without a reason
- **THEN** the order is `CANCELLED` and the history note is empty

#### Scenario: Reason too long

- **WHEN** the reason is longer than 500 characters
- **THEN** the response is 400 and the order keeps its status

#### Scenario: Finance or admin cancels

- **WHEN** finance or admin cancels an order
- **THEN** the response is 403

#### Scenario: Another seller's order

- **WHEN** a seller cancels an order another seller created
- **THEN** the response is 404

#### Scenario: Order already left or already cancelled

- **WHEN** an order `SENT_TO_ERP`, `AWAITING_FINANCE`, or `CANCELLED` is cancelled
- **THEN** the response is 409

### Requirement: A cancelled order is final and leaves the order builder

A cancelled order SHALL NOT be the customer's draft: opening an order for the
same customer SHALL create a new empty draft, and the PDF confirmation SHALL
not reuse it. Adding or changing an item of a cancelled order, or sending it,
MUST receive 409.

#### Scenario: New order after cancelling the draft

- **WHEN** the seller cancels their draft and opens an order for the same customer
- **THEN** a new empty draft is created

#### Scenario: Changing or sending a cancelled order

- **WHEN** someone adds an item to a cancelled order or sends it
- **THEN** the response is 409
