## ADDED Requirements

### Requirement: Legacy order lines are stored in one format

The system SHALL store each loaded line of `Pedidos 2025-2026 - Comercial.xlsx` as a legacy order line, separate from portal orders (PRD 7.1). Each line SHALL have:

- the order number as an integer;
- the order date as a date, from ISO with or without time, `dd/mm/yyyy`, or `dd.mm.yyyy`;
- the unit price in integer cents, which is the historical price; ERP list prices apply only to new orders (RN-05, RN-13);
- the quantity as a positive integer;
- the line total in integer cents, equal to quantity × unit price; the `Total` column is not used, because it is empty;
- the status INVOICED or CANCELLED, read from `Faturado` or `Cancelado` after trimming, lowercasing, and removing accents.

A quantity written as a whole number with zero decimals (`2,0`) SHALL be read as that number. A quantity followed by a unit (`19 un`) SHALL be read as that number only when the unit equals the ERP product's unit; otherwise the line SHALL go to pending. A line whose date, price, quantity, or status cannot be read SHALL go to pending with its reason. F11 (US-011), RN-16.

#### Scenario: Formats are converted

- **WHEN** a line has date `08.01.2025`, unit price `60.87`, quantity `3`, and status `faturado `
- **THEN** it is stored with date 2025-01-08, unit price 6087 cents, quantity 3, line total 18261 cents, and status INVOICED

#### Scenario: Total is recalculated

- **WHEN** a line has quantity 4, unit price `125`, and an empty `Total`
- **THEN** its line total is 50000 cents

#### Scenario: Quantity with zero decimals

- **WHEN** a line has quantity `2,0`
- **THEN** it is stored with quantity 2 and keeps its original row text

#### Scenario: Quantity with the product unit

- **WHEN** a line has quantity `19 un` and its ERP product's unit is `UN`
- **THEN** it is stored with quantity 19

#### Scenario: Quantity with another unit

- **WHEN** a line has quantity `19 cx` and its ERP product's unit is `UN`
- **THEN** the line is not stored and goes to pending with reason "unreadable quantity"

#### Scenario: Unknown status

- **WHEN** a line has status `devolvido`
- **THEN** the line is not stored and goes to pending with reason "unknown status"

### Requirement: Legacy order lines are linked to ERP customers and products

The system SHALL link each order line to an ERP customer and an ERP product:

- **Customer by code:** a `C0000` code SHALL be read through the customer mapping of the customer register, or directly when the ERP has that code.
- **Customer by name:** a company name SHALL link only when, after trimming, lowercasing, removing accents, and collapsing spaces, it equals the company name of exactly one ERP customer.
- **Product by code:** a `P00000` code SHALL link when the ERP has it.
- **Product by description:** an empty product code SHALL link only when the line's description equals, under the same comparison, the description of exactly one ERP product.

A product SHALL link even when it is inactive in the ERP, because RN-04 applies to new orders only. A link by name or by description SHALL be recorded as a "corrected" load issue with the original and stored values. A line without a single customer or product match, or whose code is not in the ERP, SHALL go to pending with its reason. RN-09, RN-16.

#### Scenario: Customer written as a company name

- **WHEN** a line names `Elétrica  Boa Vista LTDA` and exactly one ERP customer, `C0042`, is named `ELETRICA BOA VISTA LTDA`
- **THEN** the line is stored with customer `C0042` and a "corrected" load issue records the name and `C0042`

#### Scenario: Product identified by its description

- **WHEN** a line has an empty product code and a description equal to that of exactly one ERP product, `P00051`
- **THEN** the line is stored with product `P00051` and a "corrected" load issue records the description and `P00051`

#### Scenario: Description without a single match

- **WHEN** a line has an empty product code and its description matches no ERP product, or more than one
- **THEN** the line is not stored and goes to pending with reason "no single ERP product"

#### Scenario: Inactive product

- **WHEN** a line has product `P00007`, which is inactive in the ERP
- **THEN** the line is stored with product `P00007`

### Requirement: Legacy order lines take the customer's ERP seller

The system SHALL store, as the seller of each order line, the seller that the ERP assigns to the line's customer (RN-09). The spreadsheet seller nickname SHALL be translated with the first-read seller table and kept as the legacy seller name for history:

| ERP seller          | Nicknames                           |
| ------------------- | ----------------------------------- |
| Patrícia Lins       | `Patricia Lins`, `Patrícia`, `Paty` |
| Juliana Freitas     | `Juliana`, `Ju Freitas`             |
| Carla Menezes       | `Carla`, `Carla M.`, `Carlinha`     |
| Rodrigo Albuquerque | `Rodrigo`, `Rodrigo A.`             |
| Marcos Viana        | `Marcos`, `Marcos V.`               |

Nicknames are compared after trimming, lowercasing, and removing accents. An unknown nickname SHALL keep the line loaded with the ERP seller, an empty legacy seller name, and a "corrected" load issue with the nickname.

#### Scenario: Nickname of another seller

- **WHEN** a line has seller `Paty` and the ERP assigns the line's customer to seller `V03`
- **THEN** the line is stored with seller `V03` and legacy seller name `Patrícia Lins`

#### Scenario: Unknown nickname

- **WHEN** a line has seller `Zé`
- **THEN** the line is stored with the customer's ERP seller and a "corrected" load issue records `Zé`

### Requirement: Suspicious legacy quantities are corrected only when receivables confirm it

The system SHALL treat a quantity as suspicious when it is above 10 times the median quantity of the same product. The median is computed over the lines of that product that would be stored: lines that are pending, discarded, or in conflict do not count. The order's receivables are its spreadsheet receivables whose legacy order number is the order number; ERP receivables are never used, even when their ERP order number is the same. The order total for this check is the sum of the line totals of the order's INVOICED lines.

The quantity SHALL be loaded without its extra zeros when both of these hold:

- the order's receivables do not confirm the typed quantity;
- they confirm the quantity divided by 10, 100, or 1000.

The receivables confirm a quantity when their total differs from the order total by at most one cent per receivable. The correction SHALL be recorded as a "corrected" load issue with the typed value, the stored value, and the reason "the order's receivables confirm the corrected quantity". In every other case, the suspicious quantity SHALL be loaded as typed. A suspicious quantity SHALL never make a line pending. RN-16.

#### Scenario: Extra zeros corrected

- **WHEN** line 2007 (order 41115, product `P00051`) has a typed quantity of 2500, and the order's receivables add up to the order total with quantity 25
- **THEN** the line is stored with quantity 25
- **AND** a "corrected" load issue records 2500, 25, and the reason "the order's receivables confirm the corrected quantity"

#### Scenario: Typed quantity confirmed

- **WHEN** a suspicious line has a typed quantity of 3500, and the order's receivables add up to the order total with quantity 3500
- **THEN** the line is stored with quantity 3500 and no quantity correction is recorded

#### Scenario: ERP receivables with the same order number are ignored

- **WHEN** a suspicious line belongs to order 40711, has no spreadsheet receivables, and an October 2026 ERP receivable has ERP order number 40711
- **THEN** the line is stored with its typed quantity

### Requirement: Duplicate legacy order lines are stored once

The system SHALL identify a legacy order line by order number and product.

- An exact copy of an earlier line SHALL be discarded with reason "exact duplicate". Two lines are copies when the values that would be stored are the same: order number, date, ERP customer, ERP product, quantity, unit price, status, and legacy seller name (the nickname text when the nickname is unknown). A copy MAY write the customer as a code or a company name, the product as a code or a description, the seller with another nickname of the same seller, or any value in another format.
- Lines that share order number and product but differ in any other value SHALL all go to pending with reason "conflicting duplicate", and none of them SHALL be stored (RN-06).
- A row with no value SHALL be discarded with reason "blank row".
- A row whose order number is not a number and that has a cell starting with `total` (any letter case) SHALL be discarded with reason "total row".

#### Scenario: Exact copy

- **WHEN** row 2408 repeats row 2407 (order 41241, product `P00052`) with the same values
- **THEN** one line is stored and row 2408 is discarded as an exact duplicate

#### Scenario: Copy with another nickname of the same seller

- **WHEN** rows 300 and 301 of order 40600 with product `P00017` have the same values, and the seller is `Paty` in one and `Patrícia` in the other
- **THEN** row 300 is stored and row 301 is discarded as an exact duplicate

#### Scenario: Copy with the customer as a name and the product as a description

- **WHEN** row 310 has customer `C0042` and product `P00051`, and row 311 has the same values with the customer's company name and the product's description
- **THEN** row 310 is stored and row 311 is discarded as an exact duplicate, with no correction recorded for row 311

#### Scenario: Same order and product with different quantities

- **WHEN** two rows of order 40541 with product `P00017` have quantities 10 and 12
- **THEN** no line of order 40541 with product `P00017` is stored and both rows go to pending as a conflicting duplicate
- **AND** each load issue records the original value `40541|P00017`

#### Scenario: Total row

- **WHEN** a row has `TOTAL` in the order number column
- **THEN** it is discarded as a total row and no order line is stored for it

### Requirement: Cancelled legacy orders are kept and excluded from sales

The system SHALL store the lines of cancelled orders with status CANCELLED. Every sales figure computed from legacy order lines SHALL exclude them, starting with the sales total printed by the history load. US-011.

#### Scenario: Cancelled lines are stored but not counted as sales

- **WHEN** order 40494 has status `Cancelado` and order 40480 has status `Faturado`
- **THEN** the lines of both orders are stored, those of order 40494 with status CANCELLED
- **AND** the sales total of the load includes only the lines of order 40480

## MODIFIED Requirements

### Requirement: History load reads the original files without change

The system SHALL provide a history load, started by an operator command, that reads `Clientes - Comercial.xlsx`, `titulos.csv`, and `Pedidos 2025-2026 - Comercial.xlsx` from the legacy data folder. It SHALL load the customer register, then the receivables, then the order lines, and MUST NOT edit, convert, or rewrite the files. The load SHALL write legacy order lines only; it MUST NOT create or change portal orders or order items. F11 (US-011).

#### Scenario: Files are unchanged after the load

- **WHEN** the history load finishes
- **THEN** the three files have the same bytes as before the load

#### Scenario: Portal orders are not written

- **WHEN** the history load finishes
- **THEN** no portal order or order item was created or changed

### Requirement: History load stops before writing when it cannot start safely

The system MUST stop the history load before writing any customer mapping, receivable, legacy order line, or load issue in any of these cases:

- a file is missing;
- a file does not have the expected columns;
- there is no successful ERP synchronization of customers, of products, and of receivables;
- an ERP synchronization is running.

A missing file or unexpected columns MUST be recorded as a FAILURE history-load run with the error naming the file. For unexpected columns, the error SHALL name the missing expected columns and only the number of columns that are not expected, never their content. RN-09, RN-16.

#### Scenario: Missing file

- **WHEN** the history load starts and `titulos.csv` is not in the legacy data folder
- **THEN** no mapping, receivable, legacy order line, or load issue is written, and a FAILURE history-load run records that `titulos.csv` is missing

#### Scenario: Unexpected columns

- **WHEN** the history load starts and `titulos.csv` has no `data_emissao` column
- **THEN** no mapping, receivable, legacy order line, or load issue is written, and a FAILURE history-load run records that `titulos.csv` is missing `data_emissao`

#### Scenario: Data row instead of a header

- **WHEN** the history load starts and the first line of `titulos.csv` is a data row
- **THEN** a FAILURE history-load run names the missing columns and the number of unexpected columns, and contains none of the values of that line

#### Scenario: No previous ERP synchronization

- **WHEN** the history load starts and no ERP synchronization of receivables has ever succeeded
- **THEN** nothing is written and the load reports that an ERP synchronization must succeed first

#### Scenario: No successful product synchronization

- **WHEN** the history load starts, the ERP synchronizations of customers and receivables have succeeded, and no ERP synchronization of products has ever succeeded
- **THEN** nothing is written and the load reports that an ERP synchronization of products must succeed first

#### Scenario: ERP synchronization running

- **WHEN** the history load starts while an ERP synchronization run is still running
- **THEN** nothing is written and the load reports that an ERP synchronization is running

### Requirement: Every legacy row is accounted for

The system SHALL end every row of each loaded file as loaded, discarded, or pending. It SHALL record each discard, pending row, and problem correction as a load issue with the file, the spreadsheet row number, the treatment, the reason, and the original value, plus the stored value for corrections. Each loaded receivable and each loaded order line SHALL keep the original text of its row; a conversion of format alone SHALL NOT create a load issue. Each file SHALL produce a history-load run with rows read, loaded, discarded, and pending, where rows read = loaded + discarded + pending and rejected rows = discarded + pending. RN-16.

For a pending order line, the original value SHALL be:

- for an unreadable value, the text of the first cell that cannot be read, in the order: order number, date, quantity, unit price;
- for a value outside the database integer range, the quantity and unit price texts, written as `<quantity> × <unit price>`;
- for a conflicting duplicate, the order number and the product code, written as `<order number>|<product code>`;
- for every other reason, the cell that caused it.

#### Scenario: Counts close per file

- **WHEN** the history load finishes
- **THEN** for each file its history-load run shows rows read equal to loaded plus discarded plus pending

#### Scenario: Format conversion keeps the original text only

- **WHEN** a loaded row had its issue date written as `04/01/25`
- **THEN** the receivable keeps the original row text and no load issue exists for that row

#### Scenario: Discard is recorded with its reason

- **WHEN** a row is discarded as an exact duplicate
- **THEN** a load issue records the file, the spreadsheet row number, treatment "discarded", reason "exact duplicate", and the original value

#### Scenario: Unreadable order line keeps the cell that failed

- **WHEN** an order line has a readable order number and the date `31/31/2025`
- **THEN** the line goes to pending with reason "unreadable value" and the original value `31/31/2025`

#### Scenario: Order line outside the integer range

- **WHEN** an order line has quantity `3000000` and unit price `1000.00`, whose line total is above the database integer range
- **THEN** the line goes to pending with reason "unreadable value" and the original value `3000000 × 1000.00`

#### Scenario: Each run is recorded

- **WHEN** the history load finishes successfully
- **THEN** there is one SUCCESS history-load run for each of the customer register, the receivables, and the orders, each with its counts

### Requirement: History load is idempotent

The system SHALL leave the same mappings, receivables, legacy order lines, load issues, and counts when it runs again with the same files and the same ERP data. A load issue SHALL be identified by file, row, and reason, and a re-run SHALL update it instead of adding another. RN-16.

#### Scenario: Second run changes nothing

- **WHEN** the history load runs twice with the same files
- **THEN** the second run's counts equal the first run's, and the number of mappings, spreadsheet receivables, legacy order lines, and load issues is unchanged

#### Scenario: Corrected quantity is stable

- **WHEN** the history load runs twice and line 2007 was corrected to quantity 25 in the first run
- **THEN** after the second run line 2007 still has quantity 25 and exactly one quantity correction is recorded for it

### Requirement: History load never exposes row contents

The system MUST NOT write row contents, company names, CNPJs, or contact names to logs or command output. The command SHALL print only per-file counts, the sales total of the legacy order lines without cancelled lines, and errors that name the file. An unexpected error SHALL be reported as a generic failure message without its details. Test data MUST be synthetic. RN-16.

#### Scenario: Command output has only counts

- **WHEN** the history load finishes
- **THEN** the output lists, per file, rows read, loaded, discarded, and pending, plus the sales total of the orders, and contains no company name, CNPJ, or row content

#### Scenario: Unexpected error

- **WHEN** the database rejects a write during the history load
- **THEN** the command output says only that the history load failed, without the error details or any row content
