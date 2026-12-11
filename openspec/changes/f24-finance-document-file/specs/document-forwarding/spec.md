## ADDED Requirements

### Requirement: Finance reads the documents forwarded to it

Finance SHALL be able to read the detail (`GET /documents/:id`) and the
original PDF (`GET /documents/:id/file`) of a document forwarded to FINANCE.
For any other document, including one forwarded to the manager and one never
forwarded, finance MUST receive 404, the same answer as a missing document.
Sellers and the manager SHALL keep their current access; admin MUST receive 403.

#### Scenario: Document forwarded to finance

- **WHEN** finance reads the detail and the PDF of a document forwarded to FINANCE
- **THEN** both answer 200 and the PDF is the stored file

#### Scenario: Document forwarded to the manager

- **WHEN** finance reads the PDF of a document forwarded to the manager
- **THEN** the response is 404

#### Scenario: Document never forwarded

- **WHEN** finance reads the detail or the PDF of a document that was not forwarded
- **THEN** the response is 404

#### Scenario: Admin

- **WHEN** admin reads the detail or the PDF of a document forwarded to FINANCE
- **THEN** the response is 403

#### Scenario: Seller keeps no inbox

- **WHEN** a seller reads Documentos recebidos
- **THEN** the response is 403
