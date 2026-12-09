## ADDED Requirements

### Requirement: Download the stored PDF

`GET /documents/:id/file` SHALL answer 200 with the stored PDF exactly as
uploaded, with `Content-Type: application/pdf`, `Content-Disposition: inline`
carrying the file name (a UTF-8 `filename*` and an ASCII fallback), and
`Cache-Control: private, no-store`, in every document status. Only sellers and
the manager SHALL use it: a seller only for documents they uploaded, the manager
for every document (RN-08). Another seller's document MUST answer 404, the same
as an unknown id. Finance and administrators MUST receive 403, a request without
a valid session 401, and an invalid id 400. The listing and the detail MUST keep
leaving the file out. Neither the file content nor its name SHALL be logged.

#### Scenario: The uploader downloads the file

- **WHEN** a seller who uploaded a PDF requests `GET /documents/1/file`
- **THEN** the answer is 200 with the same bytes, `Content-Type: application/pdf`, `Content-Disposition` inline with the file name, and `Cache-Control: private, no-store`

#### Scenario: The manager downloads a seller's file

- **WHEN** the manager requests the file of a document a seller uploaded
- **THEN** the answer is 200 with that file

#### Scenario: Another seller's document

- **WHEN** a seller requests the file of a document another seller uploaded
- **THEN** the answer is 404 with the same problem as for an unknown id

#### Scenario: Finance and administrators are refused

- **WHEN** finance or an administrator requests a file
- **THEN** the answer is 403

#### Scenario: No session

- **WHEN** the file is requested without a valid session
- **THEN** the answer is 401

#### Scenario: Invalid id

- **WHEN** `GET /documents/abc/file` is requested
- **THEN** the answer is 400

#### Scenario: Any status

- **WHEN** the uploader requests the file of a document that is still PROCESSING, and of one that ended FAILED
- **THEN** both answers are 200 with the file

#### Scenario: File name with accents

- **WHEN** the stored file name is `Pedido reposição.pdf`
- **THEN** `Content-Disposition` carries `filename*=UTF-8''Pedido%20reposi%C3%A7%C3%A3o.pdf` and an ASCII-only `filename` fallback
