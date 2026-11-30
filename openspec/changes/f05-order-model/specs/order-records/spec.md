## Purpose

Define what the portal stores for an order — its customer, seller, status, source, items with frozen prices, and the audit history of its status changes — so later order tasks build on one reliable record. F05 (US-005), RN-06, RN-07, RN-12.

## ADDED Requirements

### Requirement: Store an order for a customer and a seller

The portal SHALL store an order with a generated integer ID, a required reference to an existing customer by ERP code, a required reference to an existing user account as its seller, a status, a source, a total in integer cents, an optional ERP order number, an optional submission key, and creation and update timestamps. Supported statuses SHALL be DRAFT, CREDIT_BLOCKED, SUBMITTING, SENT_TO_ERP, SUBMIT_ERROR, AWAITING_FINANCE, APPROVED, and REJECTED. Supported sources SHALL be PORTAL and PDF. Orders SHALL be indexed by customer code and by seller. F05 (US-005), US-008.

#### Scenario: Store a new order with defaults

- **WHEN** an order is saved with only an existing customer code and an existing seller account
- **THEN** it has a generated ID, status DRAFT, source PORTAL, total 0, no ERP order number, no submission key, and populated creation and update timestamps

#### Scenario: Reject an unknown customer or seller

- **WHEN** an order is saved with a customer code absent from the customer records, or with a seller absent from the user accounts
- **THEN** the write is rejected

#### Scenario: Refresh the update timestamp

- **WHEN** a stored order is changed
- **THEN** its update timestamp is later than before and its creation timestamp is unchanged

#### Scenario: Inspect the order lookup indexes

- **WHEN** the deployed database indexes are inspected
- **THEN** the order customer code and the order seller each have an index

### Requirement: Keep order submission identifiers unique

The portal SHALL reject a second order with the submission key of another order, and a second order with the ERP order number of another order. Orders without a submission key or without an ERP order number SHALL be allowed in any number. RN-07.

#### Scenario: Reject a repeated submission key

- **WHEN** an order is saved with a submission key already stored on another order
- **THEN** the write is rejected and the original order is retained

#### Scenario: Reject a repeated ERP order number

- **WHEN** an order is saved with an ERP order number already stored on another order
- **THEN** the write is rejected and the original order is retained

#### Scenario: Allow many orders without identifiers

- **WHEN** several orders are saved without a submission key and without an ERP order number
- **THEN** every order is stored

### Requirement: Store order items with frozen prices

The portal SHALL store an order item with a generated integer ID, a required reference to its order, a required reference to an existing product by ERP code, an integer quantity, a unit price in integer cents, and a subtotal in integer cents, kept as written when the product price later changes. An order SHALL have at most one item per product. RN-05, RN-06.

#### Scenario: Store items of an order

- **WHEN** items for two different products are saved in the same order
- **THEN** both are stored with their quantity, unit price, and subtotal and are reachable from the order

#### Scenario: Reject a second line for the same product

- **WHEN** an item is saved in an order that already has an item for the same product
- **THEN** the write is rejected and the original item is retained

#### Scenario: Allow the same product in different orders

- **WHEN** two orders each receive an item for the same product
- **THEN** both items are stored

#### Scenario: Keep the item price when the product price changes

- **WHEN** the list price of a product changes after an item for it was stored
- **THEN** the item keeps its unit price and subtotal

#### Scenario: Reject an unknown product

- **WHEN** an item is saved with a product code absent from the product records
- **THEN** the write is rejected

### Requirement: Record every order status change

The portal SHALL store a status history entry with a generated integer ID, a required reference to its order, an optional previous status, a required new status, an optional reference to the user account that made the change, an optional note, and the date and time of the change, defaulting to the moment it is stored. An entry without a user SHALL represent a change made by the system. History entries SHALL be indexed by order. RN-12.

#### Scenario: Record a change made by a user

- **WHEN** a history entry is saved with an order, a previous status, a new status, and an existing user account
- **THEN** it is stored with those values and the date and time of the change

#### Scenario: Record a change made by the system

- **WHEN** a history entry is saved without a user and with a note
- **THEN** it is stored with no user, the note, and the date and time of the change

#### Scenario: Record the creation of an order

- **WHEN** a history entry is saved without a previous status
- **THEN** it is stored with no previous status and the new status

#### Scenario: Inspect the history lookup index

- **WHEN** the deployed database indexes are inspected
- **THEN** the history order reference has an index

### Requirement: Keep orders and their references as an audit trail

The portal SHALL NOT delete items or history entries together with their order. An order that has items or history entries SHALL NOT be deletable, and a customer, product, or user account referenced by an order, item, or history entry SHALL NOT be deletable. RN-12.

#### Scenario: Refuse to delete an order with items or history

- **WHEN** an order that has an item or a history entry is deleted
- **THEN** the deletion is rejected and the order, its items, and its history are retained

#### Scenario: Refuse to delete a referenced record

- **WHEN** a customer, product, or user account referenced by an order, item, or history entry is deleted
- **THEN** the deletion is rejected
