## MODIFIED Requirements

### Requirement: Sales users list the orders they may see

`GET /orders` MUST require authentication. A seller SHALL receive the orders
they created and the orders of customers whose seller code equals theirs,
whoever created them; a seller without a seller code SHALL receive only the
orders they created. The manager and finance SHALL receive every order.
Administrators MUST receive 403. Orders SHALL be sorted by creation time,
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

#### Scenario: Manager lists every seller's orders

- **WHEN** the manager lists orders, and three sellers created orders
- **THEN** the response is 200 with every order, newest first, each with its creator

#### Scenario: Finance lists every order

- **WHEN** finance lists orders
- **THEN** the response is 200 with the same orders the manager sees

#### Scenario: Administrator cannot list

- **WHEN** an administrator lists orders
- **THEN** the response is 403

#### Scenario: No orders to see

- **WHEN** a seller with no created orders and no portfolio orders lists orders
- **THEN** the response is 200 with an empty list

#### Scenario: No session

- **WHEN** the listing is requested without a valid session
- **THEN** the response is 401

## ADDED Requirements

### Requirement: The manager and finance filter the listing by seller

The listing SHALL accept an optional `sellerUserId`, a positive integer, which
keeps only the orders that user created and combines with every other filter.
For a seller, `sellerUserId` SHALL be ignored. A `sellerUserId` that is not a
positive integer MUST receive 400.

#### Scenario: Filter by seller

- **WHEN** the manager lists orders with `sellerUserId` of one seller
- **THEN** only the orders that seller created are returned

#### Scenario: Seller filter combined with customer and status

- **WHEN** the manager lists orders with `sellerUserId`, `customerCode`, and `status`
- **THEN** only the orders matching all three are returned

#### Scenario: A seller's seller filter is ignored

- **WHEN** a seller lists orders with `sellerUserId` of another seller
- **THEN** the response equals their listing without the filter

#### Scenario: Invalid seller filter

- **WHEN** the listing is requested with `sellerUserId` that is not a positive integer
- **THEN** the response is 400

### Requirement: The manager and finance list the sellers that have orders

`GET /orders/sellers` SHALL return, to the manager and finance, every user who
created at least one order, with id and name, sorted by name. Sellers and
administrators MUST receive 403.

#### Scenario: Sellers with orders

- **WHEN** the manager reads the sellers list, and two sellers and the manager created orders while a third seller created none
- **THEN** the response lists the three creators by name and not the third seller

#### Scenario: Other roles

- **WHEN** a seller or an administrator reads the sellers list
- **THEN** the response is 403

### Requirement: Finance reads an order without acting on it

Finance SHALL read any order's detail and status history; the detail SHALL
report `canEdit` false.

#### Scenario: Finance opens an order

- **WHEN** finance reads the detail and the history of a seller's order
- **THEN** both answer 200 and the detail reports `canEdit` false
