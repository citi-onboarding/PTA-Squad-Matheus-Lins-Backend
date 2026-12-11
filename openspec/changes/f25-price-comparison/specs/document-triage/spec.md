## Purpose

Document triage interprets uploaded documents and gives portal users proposals they can review against synchronized ERP data.

## ADDED Requirements

### Requirement: Compare printed and ERP item prices

The backend SHALL add `printedUnit`, `printedPriceInErpUnitCents`, `metresPerRoll`, `erpPriceCents`, and `priceDifferenceCents` to each order proposal item (Task #37, F25, US-025, RN-05, RN-13, RN-19). `printedUnit` SHALL preserve the original extracted unit, with null for an empty or whitespace-only unit. The existing `unit` SHALL continue to use the ERP unit for a linked catalog product and its existing fallback for other items. The ERP price SHALL be the current synchronized table price of the linked product, or null when no linked catalog record is available.

The backend SHALL convert the printed price to the ERP unit with the same unit rule the proposal already uses for quantities (design D3): the same normalized unit keeps the price, and a price per metre on a product sold in rolls is multiplied by the roll length, which `metresPerRoll` reports. When the units cannot be compared, `printedPriceInErpUnitCents` SHALL be null. The signed difference SHALL be `printedPriceInErpUnitCents` minus `erpPriceCents`, or null when either is null. The `PRICE_DIFFERS` alert SHALL be raised exactly when that difference is nonzero, so the alert and the difference never disagree. The web SHALL NOT repeat the unit rule (PM decision of 2026-12-11).

#### Scenario: Higher, lower, and equal printed prices

- **WHEN** proposal items have printed unit prices of 1200, 800, and 1000 cents in the ERP unit and their ERP unit prices are each 1000 cents
- **THEN** their differences are 200, -200, and 0 cents respectively, and only the first two raise `PRICE_DIFFERS`

#### Scenario: Printed unit spelled differently

- **WHEN** the PDF prints the unit as `Un.`, `pç` or `UND` for a product sold in `UN`
- **THEN** the printed price is compared in `UN` and a nonzero difference raises `PRICE_DIFFERS`

#### Scenario: Units that cannot be compared

- **WHEN** the PDF prints a price per `cx`, `kg` or `m` for a product sold in `UN`
- **THEN** `printedPriceInErpUnitCents` and `priceDifferenceCents` are null and no `PRICE_DIFFERS` alert is raised

#### Scenario: No printed price

- **WHEN** an item lacks a printed price and its linked product costs 1000 cents
- **THEN** `erpPriceCents` is 1000 and `printedPriceInErpUnitCents` and `priceDifferenceCents` are null

#### Scenario: No linked catalog product

- **WHEN** a priced line is unlinked or its linked product is absent from the synchronized catalog
- **THEN** its ERP price, converted price and difference are null

#### Scenario: No printed unit

- **WHEN** an item has an empty or whitespace-only original unit and is linked to a catalog product sold in units
- **THEN** `printedUnit` and `priceDifferenceCents` are null and `unit` still shows the ERP unit

#### Scenario: Catalog repriced after extraction

- **WHEN** the same proposal is read again after the synchronized price changes
- **THEN** the ERP unit price, difference and ERP total use the new price, the PDF values remain the same, and the read requires no model call

#### Scenario: Price per metre equal to the roll price

- **WHEN** a PDF prints 120 metres of conduit with the original unit `metros` at 149 cents per metre and the ERP sells a 50 m roll for 7450 cents
- **THEN** `printedUnit` is `metros`, `unit` is `RL`, `printedPriceCents` is 149, `printedPriceInErpUnitCents` is 7450, `metresPerRoll` is 50, the difference is 0, the printed amount is 17880 cents, the ERP amount for three rolls is 22350 cents, and no `PRICE_DIFFERS` alert is raised

#### Scenario: Price per metre above the roll price

- **WHEN** a PDF prints a cable at 210 cents per metre and the ERP sells its 100 m roll for 18990 cents
- **THEN** `printedPriceInErpUnitCents` is 21000, `metresPerRoll` is 100, the difference is 2010 cents and `PRICE_DIFFERS` is raised

### Requirement: Show the printed document total

The proposal SHALL expose `printedTotalCents` as the sum of printed unit price times original printed quantity for every extracted line, including unlinked lines. If any item lacks its printed price or lacks a positive printed quantity, the field SHALL be null. If the complete sum has a fractional cent, the backend SHALL round the sum to the nearest integer cent (RN-13).

#### Scenario: Multiple priced lines with quantities

- **WHEN** two printed lines have prices and quantities of 100 cents × 2 and 250 cents × 3, including one unlinked item
- **THEN** the printed total is 950 cents

#### Scenario: Incomplete printed amounts

- **WHEN** any line in a multi-line proposal has a missing printed price or a missing or nonpositive printed quantity
- **THEN** the printed total is null

#### Scenario: Fractional printed quantities

- **WHEN** two printed lines each have a price of 101 cents and a quantity of 1.25
- **THEN** the printed total is 253 cents after summing both amounts

### Requirement: Preserve the proposal and draft price contract

The existing proposal fields and null proposal cases SHALL retain their semantics, and alerts other than `PRICE_DIFFERS` SHALL be unchanged. `totalCents` SHALL still sum eligible proposed quantities at synchronized ERP prices. Confirmation SHALL continue to create or complete the draft with current ERP table prices (RN-05), and SHALL retain its existing request and response contract.

#### Scenario: Printed and ERP totals coexist

- **WHEN** the same product has a printed price of 1200 cents, a synchronized ERP price of 1000 cents and quantity 2
- **THEN** the existing ERP total is 2000 cents, the printed total is 2400 cents, and existing proposal fields and the `PRICE_DIFFERS` alert remain available

#### Scenario: Document without an order proposal

- **WHEN** an authorized user reads a document with no finished order proposal
- **THEN** the proposal is still null

#### Scenario: Draft uses the confirmation-time catalog price

- **WHEN** a seller confirms a valid proposal after the synchronized price changes again
- **THEN** the response is 200 and the draft item and total are calculated using the catalog price at confirmation
