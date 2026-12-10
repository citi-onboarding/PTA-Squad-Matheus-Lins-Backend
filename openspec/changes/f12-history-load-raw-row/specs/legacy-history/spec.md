## ADDED Requirements

### Requirement: Each pending or discarded row keeps its raw row

When the history load records a PENDING or DISCARDED issue, it SHALL store the
row as it was in the spreadsheet as `rawRow`:

- `titulos.csv`: the line exactly as written in the file, without the line
  break;
- Clientes and Pedidos (.xlsx): the text of every cell of the row, in column
  order, joined by ";".

A CORRECTED issue SHALL store no `rawRow`. The matching and cleaning rules MUST
NOT change.

#### Scenario: Pending receivable keeps the whole line

- **WHEN** `titulos.csv` has the line "894010;C9999;40480;3/3;100,00;02/01/2025;01/04/2025;;Em aberto" and C9999 is not an ERP customer
- **THEN** its PENDING issue `customer_not_in_erp` has that whole line as `rawRow`

#### Scenario: Pending or discarded spreadsheet row

- **WHEN** a Clientes row or a Pedidos row becomes PENDING or DISCARDED
- **THEN** its issue has the row's cells joined by ";" in column order as `rawRow`

#### Scenario: Corrected row

- **WHEN** a row is loaded after a correction
- **THEN** its CORRECTED issue has no `rawRow`

### Requirement: Running the load again fills the raw rows without new issues

A load run with the same files SHALL keep one issue per file, row number and
reason, fill or update `rawRow` on the existing issues, and give the same
counts (RN-16).

#### Scenario: Second run

- **WHEN** the load runs twice with the same files
- **THEN** the report shows the same counts and no issue is duplicated
- **AND** every PENDING and DISCARDED issue has its `rawRow`

### Requirement: The issues list returns the raw row to the administrator

`GET /history-load/issues` SHALL return `rawRow` (string or null) in each item,
with the other fields unchanged. An issue stored before this change SHALL have
`rawRow` null. Only the administrator reaches it (other roles 403), and
`rawRow` MUST NOT be written to logs.

#### Scenario: Issue with a raw row

- **WHEN** the administrator lists the issues after a load
- **THEN** the pending receivable of the line above has that line as `rawRow`

#### Scenario: Issue stored before

- **WHEN** an issue has no stored raw row
- **THEN** its `rawRow` is null

#### Scenario: Other roles

- **WHEN** a MANAGER or a SELLER calls `GET /history-load/issues`
- **THEN** the response is 403
