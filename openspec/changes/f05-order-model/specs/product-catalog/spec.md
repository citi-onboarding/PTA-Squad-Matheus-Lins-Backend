## Purpose

Let a signed-in user search the active products synchronized from the ERP, with their list price, to add them to an order. F05 (US-005), RN-04, RN-14, RN-15.

## ADDED Requirements

### Requirement: Search active products

The API SHALL expose `GET /products` with an optional `q` query parameter, returning `200` with `{ "items": [...] }`, where each item has exactly `code`, `description`, `unit`, and `listPriceCents` (integer cents). It SHALL return only products marked active (RN-04). Without `q`, it SHALL return every active product; with `q`, only the active products whose code or description contains `q` regardless of letter case; accented letters SHALL be compared as written. Items SHALL be ordered by description ascending and then by code ascending. The response SHALL come from the portal database, never from a call to the ERP (RN-14, RN-15). There SHALL be no pagination.

#### Scenario: List every active product without a term

- **WHEN** a signed-in user calls `GET /products` without `q`, and there are active and inactive products
- **THEN** the response is `200` with every active product, ordered by description and then code, and no inactive product

#### Scenario: Return only active products

- **WHEN** a signed-in user searches with a term that matches an active and an inactive product
- **THEN** the response is `200` and contains only the active product

#### Scenario: Return exactly the catalog fields

- **WHEN** a signed-in user searches with a term that matches a product
- **THEN** each item has exactly `code`, `description`, `unit`, and `listPriceCents`

#### Scenario: Match part of the description in any letter case

- **WHEN** a signed-in user searches with part of a product description in a different letter case
- **THEN** the product is returned

#### Scenario: Match part of the code

- **WHEN** a signed-in user searches with part of a product code
- **THEN** the product is returned

#### Scenario: Compare accents as written

- **WHEN** a signed-in user searches for a term without an accent that appears in a description only with an accent
- **THEN** that product is not returned

#### Scenario: Treat wildcard characters literally

- **WHEN** a signed-in user searches with `%`, `_`, or `\`
- **THEN** only products whose code or description contains that character are returned

#### Scenario: Order by description, then code

- **WHEN** a signed-in user searches with a term that matches several products, two of them with the same description
- **THEN** items are ordered by description, and the two with the same description by code

#### Scenario: Return an empty list

- **WHEN** a signed-in user searches with a term that matches no active product
- **THEN** the response is `200` with `{ "items": [] }`

### Requirement: Require a session to search products

The API SHALL answer `GET /products` with `401` Problem Details when the request has no valid session. Any signed-in role — SELLER, MANAGER, FINANCE, or ADMIN — SHALL be allowed to search. ADR-0005.

#### Scenario: Search without a session

- **WHEN** `GET /products?q=cabo` is called without a token, or with an unknown, revoked, or expired token
- **THEN** the response is `401` Problem Details and no products are returned

#### Scenario: Search with any role

- **WHEN** a SELLER, MANAGER, FINANCE, or ADMIN user calls `GET /products?q=cabo`
- **THEN** the response is `200`

### Requirement: Validate the search term

`q` is optional. When `q` is present, the API SHALL trim it and answer `400` Problem Details when it is empty, made only of spaces, or longer than 100 characters after trimming. A term with surrounding spaces SHALL search with the trimmed value.

#### Scenario: Reject an empty or blank term

- **WHEN** a signed-in user calls `GET /products` with `q=` or with `q` made only of spaces
- **THEN** the response is `400` Problem Details

#### Scenario: Reject a term that is too long

- **WHEN** a signed-in user calls `GET /products` with `q` of 101 characters
- **THEN** the response is `400` Problem Details

#### Scenario: Search with the trimmed term

- **WHEN** a signed-in user searches with a matching term surrounded by spaces
- **THEN** the response is `200` with the products matching the trimmed term
