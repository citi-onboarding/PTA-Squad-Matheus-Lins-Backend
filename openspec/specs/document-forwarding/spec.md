# document-forwarding Specification

## Purpose

Out-of-standard documents (type OTHER) reach whoever must handle them: the triage suggests a destination, the uploader or the manager forwards the document once to finance or the manager, each reads their inbox (Documentos recebidos), and finance reads the detail and the PDF of the documents forwarded to it (F24, US-024, RN-08, RN-19).

## Requirements

### Requirement: The triage suggests a destination for an OTHER document

When the triage classifies a readable document as OTHER, its answer SHALL
carry a forward suggestion `{ to, reason }`, where `to` is `FINANCE` or
`MANAGER` and `reason` is a short text. The suggestion MUST come in the same
final answer as the classification: the triage of an OTHER document SHALL use
the same number of model requests as before this change, within the same
limits. Answers for ORDER and CONTRACT documents MAY omit it.

#### Scenario: The "outro" PDF gets a suggestion without an extra request

- **WHEN** the fictional complaint PDF is triaged with its recorded answer
- **THEN** the document is DONE and OTHER
- **AND** its `other.suggestion` has `to` and a non-empty `reason`
- **AND** the run made exactly one model request

### Requirement: The document detail shows the out-of-standard block

`GET /documents/:id` SHALL include `other`:

- for a DONE OTHER document: `{ summary, suggestion, forwarded }`, where
  `summary` is the triage summary cut to at most 300 characters (ending in "…"
  when cut), `suggestion` is `{ to, reason }` or null when the run stored none,
  and `forwarded` is `{ to, byName, at }` (ISO instant) or null;
- for any other document: null.

#### Scenario: Before the forward

- **WHEN** the uploader reads a DONE OTHER document that was not forwarded
- **THEN** `other` has the summary, the suggestion, and `forwarded` null

#### Scenario: Long stored summary

- **WHEN** a DONE OTHER document's stored summary has 400 characters
- **THEN** `other.summary` has 300 characters and ends with "…"

#### Scenario: Not an OTHER document

- **WHEN** a DONE ORDER document is read
- **THEN** `other` is null

### Requirement: The uploader or the manager forwards an OTHER document once

`POST /documents/:id/forward` with `{ to, note? }` SHALL require a valid
session and the SELLER or MANAGER role:

- `to` MUST be `FINANCE` or `MANAGER`, otherwise 400;
- `note` is optional, at most 500 characters, otherwise 400; a blank note is
  no note;
- a document the user cannot see (a seller's document for another seller)
  MUST answer 404;
- a document that is not DONE and OTHER, or that was already forwarded, MUST
  answer 409, also when two forwards race;
- on success the response SHALL be 201 `{ to, byName, at }`, and the
  document's `other.forwarded` SHALL show the same values.

A refused request MUST NOT store a forward. Errors SHALL use RFC 9457 Problem
Details.

#### Scenario: Forward to the manager with a note

- **WHEN** the uploader forwards their DONE OTHER document to MANAGER with a note
- **THEN** the response is 201 with `to` MANAGER, their name, and the instant
- **AND** the detail's `other.forwarded` shows the same values

#### Scenario: Forward twice

- **WHEN** a forwarded document is forwarded again
- **THEN** the response is 409 and the first forward is kept

#### Scenario: Not OTHER or not DONE

- **WHEN** an ORDER document, or an OTHER document still PROCESSING, is forwarded
- **THEN** the response is 409

#### Scenario: Another seller's document

- **WHEN** a seller forwards a document uploaded by another seller
- **THEN** the response is 404

#### Scenario: Invalid body

- **WHEN** the destination is `SELLER`, or the note has 501 characters
- **THEN** the response is 400 and nothing is stored

#### Scenario: Roles that cannot forward

- **WHEN** a FINANCE or ADMIN user forwards a document
- **THEN** the response is 403 with the detail "Você não tem acesso a esta página"

#### Scenario: No session

- **WHEN** the forward or the inbox is called without a valid session
- **THEN** the response is 401

### Requirement: Finance and the manager read their inbox

`GET /documents/inbox` SHALL answer 200 with
`{ items: [{ id, fileName, summary, forwardedByName, forwardedAt, note }] }`:

- finance sees only the documents forwarded to FINANCE, the manager only those
  forwarded to MANAGER;
- `summary` follows the detail's 300-character rule; `note` is null when none;
- items are ordered by `forwardedAt` descending; no filters, no pagination;
- SELLER and ADMIN users MUST receive 403.

#### Scenario: Forwarded to the manager

- **WHEN** a document was forwarded to MANAGER
- **THEN** the manager's inbox lists it with the note and the forwarder's name
- **AND** finance's inbox does not list it

#### Scenario: Forwarded to finance

- **WHEN** a document was forwarded to FINANCE
- **THEN** finance's inbox lists it and the manager's does not

#### Scenario: Newest first

- **WHEN** two documents were forwarded to FINANCE at different instants
- **THEN** finance's inbox lists the most recent first

#### Scenario: Roles without an inbox

- **WHEN** a SELLER or ADMIN user reads the inbox
- **THEN** the response is 403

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
