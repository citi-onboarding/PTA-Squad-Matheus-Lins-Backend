## Purpose

Prepare reproducible monthly purchase and payment features for DistriLux churn training and chronological benchmarking (F26, US-026, RN-17, RN-18, RN-20).

## ADDED Requirements

### Requirement: AC1 Monthly customer features

The dataset SHALL contain one row per eligible customer and reference month with every dictionary column. Eligibility SHALL begin with the first observed invoiced purchase. The dataset SHALL use Recife calendar dates and include the reference day. It SHALL count distinct invoiced orders and sum their line totals in 3, 6 and 12 complete calendar-month windows, calculate recency in days and compare value with the immediately preceding window of equal size. Cancelled orders SHALL be excluded. Incomplete windows and undefined ratios SHALL produce null.

#### Scenario: Order lines and rolling windows

- **WHEN** two lines belong to the same invoiced order, a cancelled order lies within the window and an invoiced order lies one day before the window starts
- **THEN** the two lines contribute one order and both amounts, and the other two orders contribute neither count nor value to that window

#### Scenario: Conflicting statuses across items of one order

- **WHEN** an order in the covered history contains both invoiced and cancelled items, including on the inclusive last day of a target window
- **THEN** the export rejects the snapshot with a sanitized diagnostic and emits no dataset
- **AND** the diagnostic omits customer, order and item identifiers

#### Scenario: Eligibility and baseline

- **WHEN** customers have no past invoiced purchase or last purchased 60 or 61 days ago
- **THEN** the first group has no row, and the baseline is 0 at 60 days and 1 at 61 days

#### Scenario: Missing or empty history

- **WHEN** a window has incomplete coverage, a complete window contains no purchases, or a complete comparison window has zero value
- **THEN** incomplete-window metrics are null, the complete empty window has count and value zero, and the ratio with zero denominator is null

### Requirement: AC1 Payment delays without future information

The dataset SHALL use one receivable per number under RN-17 and RN-09. Delay metrics SHALL use payments dated within the trailing 12 calendar months through the reference date and titles already issued by that date. Each paid title contributes max(0, payment date minus due date) days. The denominator of the average delay and late-payment percentage SHALL be the count of eligible paid titles.

#### Scenario: Deduplication and the source boundary

- **WHEN** sources overlap by title number and include titles issued September 30 and October 1, 2026
- **THEN** a title number contributes at most once, with the source boundary applied by issue date and ERP precedence for the same identity under RN-09

#### Scenario: Future duplicate title version

- **WHEN** an October ERP title shares the number of a September spreadsheet title and both versions are supplied for a September reference
- **THEN** the future-issued ERP version does not replace the eligible spreadsheet title for that reference

#### Scenario: Payment delays and empty denominators

- **WHEN** a complete window includes payments two days late and on time, plus one unpaid title and one paid after reference
- **THEN** the average is 1 day, maximum is 2 days, and late percentage is 50
- **AND** a window without eligible paid titles has null delay metrics

#### Scenario: Events added after reference

- **WHEN** future orders and payments are added to the same historical snapshot inputs
- **THEN** the purchase and payment variables and baseline for the earlier reference remain identical

### Requirement: AC2 Observed churn target

For customers with an invoiced purchase through reference date R, the target SHALL be 1 if no invoiced order occurs on days R+1 through R+H inclusive and 0 otherwise. H SHALL be configurable as a positive number of days, default 90, and apply uniformly across segments. A reference SHALL enter the dataset only when its entire target window is covered by the invoiced-order source.

#### Scenario: Boundary days and segments

- **WHEN** eligible customers from different segments next buy on day 89, 90 or 91 after reference
- **THEN** their respective targets are 0, 0 and 1 with the default horizon for every segment

#### Scenario: An elapsed inactivity streak followed by a purchase

- **WHEN** a customer's prior purchase was 61 days before reference and their next purchase is 40 days after reference
- **THEN** the target is 0 even though the interval between purchases exceeds 90 days

#### Scenario: Configurable horizon

- **WHEN** H is 89 and the first future invoiced purchase is on day 90
- **THEN** the target is 1 if the 89 days are fully covered

#### Scenario: Right-censored reference

- **WHEN** only 89 future days are covered for a 90-day horizon
- **THEN** the reference is excluded, even if a purchase is already known within the observed portion

### Requirement: AC3 Chronological split without target overlap

The export SHALL assign validation to eligible months from the configured first validation month. Training SHALL include only earlier months whose target ends before the start of that validation month. References in the intervening gap SHALL be excluded.

#### Scenario: Training target reaches validation

- **WHEN** an earlier reference's target ends on or after the first day of the validation month
- **THEN** that reference is excluded from training and all exported training months precede validation months

#### Scenario: Insufficient coverage

- **WHEN** verified coverage and the requested parameters cannot produce both splits
- **THEN** generation reports the insufficiency and emits no dataset represented as ready for training and validation

### Requirement: AC4 Reproducible export

The dataset SHALL have a fixed CSV schema, sorted by reference date and customer code, with deterministic numeric and null serialization. Database extraction SHALL be read-only.

#### Scenario: Repeat and reorder input

- **WHEN** the snapshot and parameters are identical and equivalent input rows arrive in a different order
- **THEN** output bytes are identical
