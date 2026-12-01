## ADDED Requirements

### Requirement: Older ERP data never replaces newer stored data

The system MUST NOT overwrite a stored customer or receivable with ERP data whose ERP update time is earlier than the stored one, because the scheduled sync and the customer refresh at order submission (F06, US-006) may write the same records at the same time. ERP data with the same or a later update time SHALL update the stored record as before, and a receivable loaded from a spreadsheet, which has no ERP update time, SHALL still be overwritten by the ERP (RN-09). The other records of the same write SHALL still be stored.

#### Scenario: Older customer data is ignored

- **WHEN** customer `C0001` is stored as BLOCKED with ERP update time `2026-11-30T12:00:00Z`, and customer `C0001` as ACTIVE with ERP update time `2026-11-30T11:00:00Z` is written together with customer `C0002`
- **THEN** customer `C0001` stays BLOCKED with ERP update time `2026-11-30T12:00:00Z`
- **AND** customer `C0002` is stored

#### Scenario: Older receivable data is ignored

- **WHEN** receivable 2001 is stored as PAID with ERP update time `2026-11-30T12:00:00Z`, and receivable 2001 as OPEN with ERP update time `2026-11-30T11:00:00Z` is written
- **THEN** receivable 2001 stays PAID with ERP update time `2026-11-30T12:00:00Z`
