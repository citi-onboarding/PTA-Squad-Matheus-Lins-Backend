## Purpose

Lets sellers and managers build an order as a draft with ERP products and list prices, with no typed price and no repeated item, and always shows the total against the customer's available limit (F05, US-005, RN-02, RN-04, RN-05, RN-06, RN-08, RN-12).

## ADDED Requirements

### Requirement: A draft is created for an active customer the user may sell to

The system SHALL accept `POST /orders` with `{ customerCode }` from a seller for a customer in the seller's portfolio, or from a manager for any customer, when the customer is ACTIVE. It MUST create a DRAFT order owned by the user, MUST record a status history entry to DRAFT with the user and time, and MUST answer 201 with the order.

#### Scenario: Seller creates a draft

- **WHEN** a seller posts the code of an ACTIVE customer in their portfolio
- **THEN** the response is 201 with status DRAFT, no items, and total 0
- **AND** the status history has one entry to DRAFT with the seller and the time

#### Scenario: Manager creates a draft for any customer

- **WHEN** a manager posts the code of an ACTIVE customer of another seller's portfolio
- **THEN** the response is 201 with status DRAFT

#### Scenario: Customer not active

- **WHEN** a seller posts the code of a BLOCKED or INACTIVE customer in their portfolio
- **THEN** the response is 422

#### Scenario: Unknown customer

- **WHEN** a seller posts a customer code that does not exist
- **THEN** the response is 404

### Requirement: An open draft is reused

When the same user already has an editable order (DRAFT or CREDIT_BLOCKED) for the customer, the system MUST answer `POST /orders` with 200 and that order, and MUST NOT create another order, also when two requests arrive at the same time. This keeps one draft in progress per user and customer, because editing a CREDIT_BLOCKED order returns it to DRAFT.

#### Scenario: Draft already open

- **WHEN** a seller who has a DRAFT for a customer posts that customer again
- **THEN** the response is 200 with the existing draft
- **AND** no order is created

#### Scenario: Credit-blocked order is reused

- **WHEN** a seller who has a CREDIT_BLOCKED order for a customer posts that customer again
- **THEN** the response is 200 with that order
- **AND** no order is created

#### Scenario: Two simultaneous creations

- **WHEN** the same seller sends two creations for the same customer at the same time
- **THEN** exactly one DRAFT order exists for that seller and customer

### Requirement: Order amounts stay within the supported maximum

The system MUST reject with 422 an item change that would make a line subtotal or the order total exceed 2147483647 cents (the largest amount the order stores), and MUST leave the order unchanged.

#### Scenario: Line above the maximum amount

- **WHEN** a product with list price 214771 cents is added with quantity 9999
- **THEN** the response is 422 and the order is unchanged

#### Scenario: Total above the maximum amount

- **WHEN** an order totals 2000000000 cents and an item of 200000000 cents is added
- **THEN** the response is 422 and the order is unchanged

### Requirement: Items are added with the list price and repeated products share a line

The system SHALL accept `POST /orders/:id/items` with `{ productCode, quantity }`. It MUST copy the product's current list price to `unitPriceCents` (RN-05), MUST set the subtotal to quantity × unit price, and, when the product is already in the order, MUST add the quantity to the existing line instead of creating another. It answers 200 with the order.

#### Scenario: New item

- **WHEN** a product with list price 12345 cents is added with quantity 2
- **THEN** the order has a line for that product with quantity 2, unit price 12345, and subtotal 24690

#### Scenario: Repeated product

- **WHEN** a product already in the order with quantity 2 is added again with quantity 3
- **THEN** the same line has quantity 5 and no second line exists

#### Scenario: Price follows the list price

- **WHEN** the product's list price changed since the line was added and the item is added or changed again
- **THEN** the line uses the current list price

### Requirement: Item quantities are whole numbers from 1 to 9999

The system MUST reject with 400 a quantity that is zero, negative, decimal, or not a number, and a change that would leave a line with more than 9999 units.

#### Scenario: Invalid quantity

- **WHEN** an item is added or changed with quantity 0, -1, or 1.5
- **THEN** the response is 400 and the order is unchanged

#### Scenario: Line above the maximum

- **WHEN** a line has 9998 units and the same product is added with quantity 3
- **THEN** the response is 400 and the line keeps 9998 units

### Requirement: An order has at most 50 distinct items

The system MUST reject with 422 the addition of a 51st distinct product, with a message that states the 50-item limit (RN-06).

#### Scenario: Fifty-first item

- **WHEN** an order has 50 distinct products and another product is added
- **THEN** the response is 422 with detail `"O pedido pode ter no máximo 50 itens."`
- **AND** the order keeps 50 items

#### Scenario: Repeated product at the limit

- **WHEN** an order has 50 distinct products and one of them is added again
- **THEN** the line's quantity grows and the response is 200

### Requirement: Only active products and active customers are accepted

The system MUST reject with 422 the addition of an inactive product (RN-04) and any item change on an order whose customer is no longer ACTIVE (RN-02), and with 404 a product code that does not exist.

#### Scenario: Inactive product

- **WHEN** an inactive product is added
- **THEN** the response is 422

#### Scenario: Unknown product

- **WHEN** a product code that does not exist is added
- **THEN** the response is 404

#### Scenario: Product inactivated after it was added

- **WHEN** a product became inactive after it was added to the order and its quantity is changed
- **THEN** the response is 422 and the line is unchanged
- **AND** the line can still be deleted

#### Scenario: Customer blocked after the draft

- **WHEN** the customer of a draft became BLOCKED and an item is added
- **THEN** the response is 422

### Requirement: Items can be changed and removed

The system SHALL accept `PATCH /orders/:id/items/:productCode` with `{ quantity }` to set a line's quantity with the current list price, and `DELETE /orders/:id/items/:productCode` to remove the line. Both answer 200 with the order, and a product not in the order answers 404.

#### Scenario: Change quantity

- **WHEN** a line with quantity 5 is changed to quantity 2
- **THEN** the line has quantity 2 and the subtotal is recalculated

#### Scenario: Remove item

- **WHEN** a line is deleted
- **THEN** the order no longer has that product

#### Scenario: Item not in the order

- **WHEN** a product that is not in the order is changed or deleted
- **THEN** the response is 404

### Requirement: Only draft or credit-blocked orders are editable

The system MUST allow item changes only on DRAFT or CREDIT_BLOCKED orders and MUST answer 409 for any other status. A change to a CREDIT_BLOCKED order MUST return it to DRAFT and record a history entry from CREDIT_BLOCKED to DRAFT with the user and time.

#### Scenario: Editing a credit-blocked order

- **WHEN** an item of a CREDIT_BLOCKED order is changed
- **THEN** the order becomes DRAFT
- **AND** the status history has an entry from CREDIT_BLOCKED to DRAFT with the user and time

#### Scenario: Order not editable

- **WHEN** an item of an order in AWAITING_FINANCE or SENT_TO_ERP is added, changed, or removed
- **THEN** the response is 409 and the order is unchanged

### Requirement: The order shows totals against the available limit

The system SHALL answer `GET /orders/:id` with the items (product code, description, unit, quantity, unit price, subtotal), the total, the customer's available limit (credit limit minus OPEN and OVERDUE receivables, RN-01), the excess (`max(0, total − available limit)`), the status, and `updatedAt`. Every item change MUST recalculate the total, the available limit, and the excess, and MUST update `updatedAt`.

#### Scenario: Totals after a change

- **WHEN** a customer with an available limit of 250000 cents has an order whose items total 300000 cents and the order is read
- **THEN** the total is 300000, the available limit is 250000, and the excess is 50000

#### Scenario: Stored data outside the order contract

- **WHEN** the stored order cannot be serialized within the order contract
- **THEN** the response is a generic 500 Problem Details, not a 400

#### Scenario: Auto-save time

- **WHEN** an item is added to an order
- **THEN** the order's `updatedAt` is the time of that change

### Requirement: Order access follows the role and the owner

Every order route MUST require a session (401 without one). Only sellers and managers MAY create or change orders; finance and admins MUST receive 403. A seller MUST receive 403 on an order of another user, on reads and changes, and on item changes to their own order when the customer is no longer in their portfolio (RN-08); they MAY still read that order. Managers MAY read and change any order; finance MAY read any order. A missing order MUST answer 404.

#### Scenario: Finance tries to create an order

- **WHEN** a finance user posts `POST /orders`
- **THEN** the response is 403

#### Scenario: Seller touches another seller's order

- **WHEN** a seller reads or changes an order owned by another seller
- **THEN** the response is 403

#### Scenario: Finance reads an order

- **WHEN** a finance user reads any order
- **THEN** the response is 200

#### Scenario: Seller outside the portfolio

- **WHEN** a seller posts the code of a customer outside their portfolio
- **THEN** the response is 403

#### Scenario: Customer moved out of the seller's portfolio

- **WHEN** a seller's draft belongs to a customer that moved to another seller's portfolio and the seller adds, changes, or removes an item
- **THEN** the response is 403 and the order is unchanged
- **AND** the seller can still read the order

#### Scenario: No session

- **WHEN** any order route is called without a token
- **THEN** the response is 401

#### Scenario: Missing order

- **WHEN** an order id that does not exist is read or changed
- **THEN** the response is 404
