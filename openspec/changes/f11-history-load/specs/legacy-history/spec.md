## ADDED Requirements

### Requirement: History load reads the original files without change

The system SHALL provide a history load, started by an operator command, that reads `Clientes - Comercial.xlsx`, `titulos.csv`, and `Pedidos 2025-2026 - Comercial.xlsx` from the legacy data folder, loads the customer register and then the receivables, and MUST NOT edit, convert, or rewrite the files. The orders file SHALL be read only to know the customer of each legacy order; the load MUST NOT write orders. F11 (US-011).

#### Scenario: Files are unchanged after the load

- **WHEN** the history load finishes
- **THEN** the three files have the same bytes as before the load

#### Scenario: Orders are not written

- **WHEN** the history load finishes
- **THEN** no order or order item was created or changed

### Requirement: History load stops before writing when it cannot start safely

The system MUST stop the history load before writing any customer mapping, receivable, or load issue when a file is missing, when a file does not have the expected columns, when there is no successful ERP synchronization of customers and of receivables, or while an ERP synchronization is running. A missing file or unexpected columns MUST be recorded as a FAILURE history-load run with the error naming the file; for unexpected columns the error SHALL name the missing expected columns and only the number of columns that are not expected, never their content. RN-09, RN-16.

#### Scenario: Missing file

- **WHEN** the history load starts and `titulos.csv` is not in the legacy data folder
- **THEN** no mapping, receivable, or load issue is written, and a FAILURE history-load run records that `titulos.csv` is missing

#### Scenario: Unexpected columns

- **WHEN** the history load starts and `titulos.csv` has no `data_emissao` column
- **THEN** no mapping, receivable, or load issue is written, and a FAILURE history-load run records that `titulos.csv` is missing `data_emissao`

#### Scenario: Data row instead of a header

- **WHEN** the history load starts and the first line of `titulos.csv` is a data row
- **THEN** a FAILURE history-load run names the missing columns and the number of unexpected columns, and contains none of the values of that line

#### Scenario: No previous ERP synchronization

- **WHEN** the history load starts and no ERP synchronization of receivables has ever succeeded
- **THEN** nothing is written and the load reports that an ERP synchronization must succeed first

#### Scenario: ERP synchronization running

- **WHEN** the history load starts while an ERP synchronization run is still running
- **THEN** nothing is written and the load reports that an ERP synchronization is running

### Requirement: Legacy customers are mapped to ERP customers without changing them

The system SHALL map each customer-register row to an ERP customer by its code, or, when the row has no code, by a company name equal to exactly one ERP customer's company name, recording the legacy code or name, the ERP code, the matching method, and the source row. The load MUST NOT create or change any customer; the customer's status SHALL always be the ERP status, including for legacy statuses `ok` and `Prospect` (RN-09, PRD 7.7). Blank rows and the total row (code `TOTAL`) SHALL be discarded; a `Prospect` row without an ERP customer SHALL be discarded with reason "not in ERP"; any other row without a single ERP match, including a non-blank row with neither code nor company name, SHALL go to pending with its reason. A code on several rows with different values SHALL map every row to the same ERP customer, each counted as loaded with a "corrected: ERP wins" load issue whose original value names the code and the rows that share it.

#### Scenario: Row with an ERP code

- **WHEN** a register row has code `C0098` and the ERP has customer `C0098`
- **THEN** a mapping from `C0098` to `C0098` by exact code is recorded and the row counts as loaded

#### Scenario: Legacy status does not change the customer

- **WHEN** a register row with code `C0098` has status `ok` or `Prospect`, and the ERP customer `C0098` is BLOCKED
- **THEN** the mapping points to `C0098` and the stored customer stays BLOCKED with its other data unchanged

#### Scenario: Row without code matched by company name

- **WHEN** a register row has no code and its company name equals the company name of exactly one ERP customer
- **THEN** a mapping to that ERP code by exact company name is recorded and the row counts as loaded

#### Scenario: Row without code and no single match

- **WHEN** a register row has no code and its company name matches no ERP customer, or more than one
- **THEN** no mapping is recorded and the row goes to pending with reason "no single ERP customer"

#### Scenario: Prospect without an ERP customer

- **WHEN** a register row with status `Prospect` has no code and no single ERP company-name match
- **THEN** no mapping is recorded and the row is discarded with reason "not in ERP"

#### Scenario: Code repeated with different values

- **WHEN** the register has two rows with code `C0112` and different limits
- **THEN** both rows map to `C0112`, both count as loaded, and each records a "corrected: ERP wins" load issue whose original value is `C0112 (rows 71, 90)`

#### Scenario: Blank and total rows

- **WHEN** the register has an empty separator row and a `TOTAL` row
- **THEN** both are discarded with reasons "blank row" and "total row"

#### Scenario: Row without code and company name

- **WHEN** a non-blank register row has neither code nor company name, only a limit
- **THEN** no mapping is recorded and the row goes to pending with reason "no single ERP customer"

#### Scenario: No customer is created

- **WHEN** the history load finishes
- **THEN** the number of customers and every stored customer field are the same as before the load

### Requirement: Legacy receivable values are stored in one format

The system SHALL store each loaded receivable with `source = SPREADSHEET`, its number, customer code, installment as `n/m`, amount in integer cents, issue, due, and payment dates (empty payment date stays empty) as Recife-midnight dates, and status PAID, OPEN, or OVERDUE, converted from every format listed in the first-read report: dates as ISO, `dd/mm/yyyy`, `dd/mm/yy` (read as 20yy), `dd-mm-yyyy`, or spreadsheet serial numbers (days since 1899-12-30); amounts as `R$ 325,50`, `9.346,12`, `2358,78`, or `9346.14`; installments as `1/3`, `01/03`, or `1 de 3`; statuses `pago`, `em aberto`, and `vencido` in any letter case, accents, or surrounding spaces. A loaded receivable SHALL have no ERP order number and no ERP update time. A row whose number, dates, amount, installment, or status cannot be read by any of these formats, whose number, legacy order number, or amount in cents is outside the database integer range (above 2,147,483,647 in absolute value), or whose amount is negative without the status `Estornado`, SHALL go to pending with reason "unreadable value" and SHALL NOT be stored. RN-13, RN-16.

#### Scenario: Mixed formats are converted

- **WHEN** a row has issue date `04/01/25`, due date serial `45691`, amount `R$ 1.234,56`, installment `01/03`, and status `Em Aberto`
- **THEN** the receivable is stored with issue date 2025-01-04, due date 2025-02-03, amount 123456 cents, installment `1/3`, and status OPEN

#### Scenario: Unpaid receivable keeps an empty payment date

- **WHEN** a row has status `vencido` and an empty payment date
- **THEN** the receivable is stored as OVERDUE without a payment date

#### Scenario: Unreadable value

- **WHEN** a row has the due date `31/31/2025`
- **THEN** no receivable is stored for it and the row goes to pending with reason "unreadable value"

#### Scenario: Number outside the database range

- **WHEN** a row has the receivable number `3000000000` or the amount `R$ 30.000.000,00`
- **THEN** no receivable is stored for it and the row goes to pending with reason "unreadable value"

#### Scenario: Negative amount without reversal

- **WHEN** a row with status `pago` has the amount `-150,00`
- **THEN** no receivable is stored for it and the row goes to pending with reason "unreadable value"

#### Scenario: Spreadsheet source and no ERP fields

- **WHEN** a receivable is loaded
- **THEN** its source is SPREADSHEET and it has no ERP order number and no ERP update time

### Requirement: Legacy receivables are linked to ERP customer codes

The system SHALL rewrite an off-pattern customer code as `C` plus four digits. A code with three digits (for example `C004`) SHALL be zero-padded (`C0004`) and loaded only when it equals the customer of the legacy order named in the row; otherwise the row SHALL go to pending with reason "code does not match the order's customer". A row without customer code SHALL take the customer of its legacy order when the orders file gives that order exactly one customer; otherwise it SHALL go to pending with reason "no single customer for the order". A rewritten or filled code SHALL record a "corrected" load issue with the original and the stored value. A customer code that is not an ERP customer SHALL send the row to pending.

#### Scenario: Three-digit code matches the order's customer

- **WHEN** a row has customer `C004` and its legacy order belongs to `C0004` in the orders file
- **THEN** the receivable is stored with customer `C0004` and a "corrected" load issue records `C004` → `C0004`

#### Scenario: Three-digit code does not match the order's customer

- **WHEN** a row has customer `C004` and its legacy order belongs to `C0040`
- **THEN** the receivable is not stored and the row goes to pending with reason "code does not match the order's customer"

#### Scenario: Missing customer taken from the order

- **WHEN** a row has no customer code and its legacy order has only customer `C0021` in the orders file
- **THEN** the receivable is stored with `C0021` and a "corrected" load issue records the empty original value

#### Scenario: Missing customer and no single customer for the order

- **WHEN** a row has no customer code and its legacy order has two different customers, or is not in the orders file
- **THEN** the receivable is not stored and the row goes to pending with reason "no single customer for the order"

### Requirement: Duplicate legacy receivables are stored once

The system SHALL compare receivable rows by their values after format conversion: a row whose number, installment, amount, dates, status, legacy order number, and customer code (ignoring letter case and surrounding spaces) equal those of an earlier row is a duplicate, even when they are written in other formats; the first row SHALL be loaded and each further copy discarded with reason "exact duplicate". The receivable number is the receivable's unique key (ADR 0002), so rows that share the number but differ in any converted value, including the installment, SHALL all go to pending with reason "conflicting duplicate", and none of them SHALL be stored. A row with status `Estornado` SHALL NOT take part in this comparison: it is discarded as a reversed receivable and does not turn another row with its number into a conflict. A row whose values cannot be read SHALL be compared by its text. RN-16.

#### Scenario: Exact duplicate

- **WHEN** two rows are identical
- **THEN** one receivable is stored, and the second row is discarded with reason "exact duplicate"

#### Scenario: Duplicate written in other formats

- **WHEN** two rows have number `900002`, one with installment `1/3`, amount `2358,78`, and status `pago`, the other with installment `01/03`, amount `R$ 2.358,78`, and status `Pago`, and every other value equal
- **THEN** one receivable `900002` is stored, and the second row is discarded with reason "exact duplicate"

#### Scenario: Conflicting duplicate

- **WHEN** two rows have number `900001` and installments `1/3` and `01/03` with different amounts
- **THEN** no receivable `900001` is stored from the spreadsheet and both rows go to pending with reason "conflicting duplicate"

#### Scenario: Same number with another installment

- **WHEN** two rows have number `900003`, one with installment `1/3` and the other with installment `2/3`
- **THEN** no receivable `900003` is stored from the spreadsheet and both rows go to pending with reason "conflicting duplicate"

#### Scenario: Reversal of a receivable in the file

- **WHEN** a row with number `900004`, installment `1/3`, and status `pago` is followed by a row with the same number and installment, status `Estornado`, and amount `-2358,78`
- **THEN** receivable `900004` is stored from the first row, and the second row is discarded with reason "reversed receivable"

### Requirement: The ERP wins over legacy receivables

The system MUST NOT overwrite a receivable stored with `source = ERP`; a row with that number SHALL be discarded with reason "ERP wins", even when the spreadsheet repeats that number with different values, and the stored receivable SHALL stay unchanged (RN-09). When such a receivable appears after the load read the ERP numbers, the load MUST write nothing for that file and record a FAILURE run, so the counts never claim a row that was not stored. Rows issued on or after 2026-10-01 MUST NOT be loaded from the spreadsheet: when their number is an ERP receivable they SHALL be discarded with reason "ERP wins"; otherwise they SHALL go to pending with reason "October receivable not in ERP".

#### Scenario: October receivable already from the ERP

- **WHEN** a row issued on 2026-10-05 has the number of a receivable stored from the ERP
- **THEN** the stored ERP receivable is unchanged, no duplicate exists, and the row is discarded with reason "ERP wins"

#### Scenario: Older receivable already from the ERP

- **WHEN** a row issued on 2026-09-10 has the number of a receivable stored from the ERP
- **THEN** the stored ERP receivable is unchanged and the row is discarded with reason "ERP wins"

#### Scenario: ERP receivable repeated with different values in the file

- **WHEN** two rows with different amounts have the number of a receivable stored from the ERP
- **THEN** the stored ERP receivable is unchanged and both rows are discarded with reason "ERP wins"

#### Scenario: October receivable missing from the ERP

- **WHEN** a row issued on 2026-10-05 has a number that is not an ERP receivable
- **THEN** no receivable is stored and the row goes to pending with reason "October receivable not in ERP"

#### Scenario: ERP receivable appears while the file is written

- **WHEN** a receivable from the ERP is stored with a number the load planned as loaded, after the load read the ERP numbers and before it wrote the file
- **THEN** nothing is written for that file, the stored ERP receivable is unchanged, and a FAILURE history-load run records that the ERP data changed during the load

### Requirement: Reversed legacy receivables are discarded

The system SHALL discard rows with status `Estornado` (any letter case or spacing) with reason "reversed receivable" and MUST NOT store them, because a reversed receivable is not customer debt (RN-01), not invoicing (RN-17), and not a purchase.

#### Scenario: Reversed receivable

- **WHEN** a row has status `Estornado` and amount `-1200,00`
- **THEN** no receivable is stored for it and the row is discarded with reason "reversed receivable"

### Requirement: Legacy receivables keep their legacy order number only up to September 2026

The system SHALL store the row's order number as the receivable's legacy order number when the receivable was issued up to 2026-09-30, and SHALL keep the ERP order number empty. A receivable issued from 2026-10-01 MUST NOT be linked to any legacy order, because October receivables use ERP order numbers that coincide with April 2026 legacy orders.

#### Scenario: September receivable keeps its legacy order

- **WHEN** a row issued on 2026-09-30 has order number `41241`
- **THEN** the receivable is stored with legacy order number `41241` and no ERP order number

#### Scenario: October receivable is not linked to a legacy order

- **WHEN** a row issued on 2026-10-01 is processed
- **THEN** no receivable from that row has a legacy order number

### Requirement: Every legacy row is accounted for

The system SHALL end every row of each loaded file as loaded, discarded, or pending, and SHALL record each discard, pending row, and problem correction as a load issue with the file, the spreadsheet row number, the treatment, the reason, and the original value (plus the stored value for corrections). Each loaded receivable SHALL keep the original text of its row; a conversion of format alone SHALL NOT create a load issue. Each file SHALL produce a history-load run with rows read, loaded, discarded, and pending, where rows read = loaded + discarded + pending and rejected rows = discarded + pending. RN-16.

#### Scenario: Counts close per file

- **WHEN** the history load finishes
- **THEN** for each file its history-load run shows rows read equal to loaded plus discarded plus pending

#### Scenario: Format conversion keeps the original text only

- **WHEN** a loaded row had its issue date written as `04/01/25`
- **THEN** the receivable keeps the original row text and no load issue exists for that row

#### Scenario: Discard is recorded with its reason

- **WHEN** a row is discarded as an exact duplicate
- **THEN** a load issue records the file, the spreadsheet row number, treatment "discarded", reason "exact duplicate", and the original value

#### Scenario: Each run is recorded

- **WHEN** the history load finishes successfully
- **THEN** there is one SUCCESS history-load run for the customer register and one for the receivables, each with its counts

### Requirement: History load is idempotent

The system SHALL leave the same mappings, receivables, load issues, and counts when it runs again with the same files and the same ERP data; a load issue SHALL be identified by file, row, and reason, and a re-run SHALL update it instead of adding another. RN-16.

#### Scenario: Second run changes nothing

- **WHEN** the history load runs twice with the same files
- **THEN** the second run's counts equal the first run's, and the number of mappings, spreadsheet receivables, and load issues is unchanged

### Requirement: History load never exposes row contents

The system MUST NOT write row contents, company names, CNPJs, or contact names to logs or command output; the command SHALL print only per-file counts and errors that name the file. An unexpected error SHALL be reported as a generic failure message without its details. Test data MUST be synthetic. RN-16.

#### Scenario: Command output has only counts

- **WHEN** the history load finishes
- **THEN** the output lists, per file, rows read, loaded, discarded, and pending, and contains no company name, CNPJ, or row content

#### Scenario: Unexpected error

- **WHEN** the database rejects a write during the history load
- **THEN** the command output says only that the history load failed, without the error details or any row content
