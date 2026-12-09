## ADDED Requirements

### Requirement: Only the administrator reads the history load report

`GET /history-load/report` and `GET /history-load/issues` SHALL answer 401
without a valid session and 403 to any role but `ADMIN` (RN-16). Neither route
SHALL write row contents to the logs.

#### Scenario: No session

- **WHEN** a request without a session calls either route
- **THEN** the answer is 401

#### Scenario: Not the administrator

- **WHEN** a manager, a seller, or finance calls either route
- **THEN** the answer is 403 and no issue content is returned

### Requirement: The report shows each file's latest run and its problems

`GET /history-load/report` SHALL return `files` with one entry per file that
has a `HISTORY_LOAD` run, in the order customers, orders, receivables: `file`
(`CUSTOMERS`, `ORDERS`, `RECEIVABLES`), `fileName` (`Clientes -
Comercial.xlsx`, `Pedidos 2025-2026 - Comercial.xlsx`, `titulos.csv`), the
latest run's `runId`, `startedAt`, `finishedAt`, and `result`, the counts
`read`, `loaded`, `discarded`, and `pending` exactly as the load stored them,
`corrected` (spreadsheet rows with at least one `CORRECTED` issue), and
`byProblem`: one entry per treatment and reason with `reasonLabel` in Portuguese
and `count`, pending first, then discarded, then corrected, and within a
treatment the most frequent reason first, then by code. When no load has run,
`files` SHALL be empty.

#### Scenario: A load that ran

- **WHEN** the administrator reads the report after a load of the three files
- **THEN** each file shows read, loaded, corrected, discarded, and pending, and read equals loaded plus discarded plus pending

#### Scenario: Problems by kind

- **WHEN** a file has two exact duplicates discarded and one customer found by name corrected
- **THEN** its `byProblem` has `DISCARDED` `exact_duplicate` "Linha repetida" with count 2 and `CORRECTED` `customer_by_name` "Cliente identificado pelo nome" with count 1

#### Scenario: Most frequent problem first

- **WHEN** a file has four exact duplicates and one blank row, both discarded
- **THEN** `exact_duplicate` comes before `blank_row` in its `byProblem`

#### Scenario: Latest run only

- **WHEN** a file was loaded twice
- **THEN** the report shows the counts and times of the second run

#### Scenario: No load yet

- **WHEN** no history load has ever run
- **THEN** the report answers 200 with `files` empty

### Requirement: The issues list is filtered and paged

`GET /history-load/issues` SHALL accept the optional filters `file`,
`treatment`, and `reason` and a `page` from 1, and SHALL return `items`
(`id`, `file`, `rowNumber`, `treatment`, `reason`, `reasonLabel`,
`originalValue`, `correctedValue`), `page`, `pageSize` 50, and `total`, ordered
pending first, then discarded, then corrected, and within a group by file and
spreadsheet row. A filter outside its list, or a page below 1, SHALL answer 400. The original value SHALL be the one the load stored for the issue, for
every file (task owner's decision, 2026-12-07).

#### Scenario: Filters

- **WHEN** the administrator lists the issues of `RECEIVABLES` with treatment `PENDING`
- **THEN** only pending receivable issues are returned, ordered by row

#### Scenario: Pages of 50

- **WHEN** 60 issues match and the administrator asks for page 2
- **THEN** the answer has 10 items, `page` 2, `pageSize` 50, and `total` 60

#### Scenario: An issue with its values

- **WHEN** the administrator lists a pending issue
- **THEN** it shows the spreadsheet row, the reason in Portuguese, and the original value stored by the load

#### Scenario: Invalid filter

- **WHEN** the administrator filters by a file, treatment, or reason outside the lists, or asks for page 0
- **THEN** the answer is 400 in the problem format, with the invalid field in `errors`

### Requirement: Every reason code has a Portuguese label

Each reason code the load can record SHALL have one Portuguese label in a single
table, and a test SHALL fail when a code has none. A reason stored without a
label SHALL be shown as its code.

#### Scenario: Every code translated

- **WHEN** the reason codes of the load are checked against the table
- **THEN** every code has a non-empty label

#### Scenario: Unknown stored reason

- **WHEN** an issue has a reason code the table does not know
- **THEN** its `reasonLabel` is the code itself
