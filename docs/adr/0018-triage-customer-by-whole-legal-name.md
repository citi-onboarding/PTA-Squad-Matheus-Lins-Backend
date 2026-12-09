---
title: ADR-0018
status: accepted
date: 2026-12-09
owners: [FlavioNorberto]
tags: [f18, us-018, rn-08, rn-10, documents, ai, portfolio]
supersedes: ADR-0015
superseded_by: null
---

# 0018: The triage identifies a customer from any portfolio by CNPJ or by its whole legal name, and shows a seller only its identification

## Context

The triage (F18, US-018) must say which customer a document belongs to. The
portal decides it after the agent answers, from the CNPJs and the customer name
read in the document, against the customer register synchronized from the ERP
(RN-10). Sellers see only their own portfolio (RN-08, ADR 0008), the manager
sees every portfolio.

Documents do not respect portfolios: a seller may receive, by email or
WhatsApp, the order of another seller's customer and upload it. A CNPJ in the
document already identified such a customer across portfolios, but a document
with only the company name was looked up in the uploader's portfolio alone. In
the browser check of the triage screen on 2026-12-09, a seller uploaded
`PC-2026-1187.pdf`, whose header reads "CONSTRUTORA SÃO FRANCISCO S.A." with no
CNPJ; the customer "Construtora São Francisco S.A." belongs to another seller,
so the document ended as "Cliente não identificado". Nobody learned whose
customer it was, and the screen could not show that the order belongs to
another portfolio.

A name is weaker evidence than a CNPJ. A short or generic name ("Eletro")
resembles many legal names; if the name lookup searched every portfolio with
the same rule, a seller could upload a PDF with a generic name and list up to
five customers of other portfolios with their CNPJs and owners. The product
manager decided on 2026-12-09 that the name lookup must reach other portfolios,
under a rule that keeps that fishing out.

## Decision

- **Identification by CNPJ crosses portfolios.** The portal's CNPJ lookup
  searches every portfolio and identifies the customer when exactly one has a
  CNPJ read in the document; several become options.
- **A name searches every portfolio, with two strengths.** A name never
  chooses the customer; it offers options (at most five). A customer of the
  uploader's portfolio (every portfolio for the manager, by the shared rule
  `canAccessCustomer` of ADR 0008) is offered when every word of the read name
  is in its legal name, or when every word of its legal name of at least two
  words is in the read name. A customer of another portfolio is offered only in
  the second case: the document writes its whole legal name. Words ignore case,
  accents, punctuation, company suffixes, and words shorter than three letters.
- **Identification only.** Every lookup reads the customer's code, legal name,
  CNPJ, and owning seller code, and the name of the portal user who holds that
  code. The document's customer shows `code`, `legalName`, `cnpj`,
  `outsidePortfolio`, and the owning `seller`; an option shows `code`,
  `legalName`, `cnpj`, `motivo`, and `outsidePortfolio`.
- **The document keeps the customer.** A seller's document whose customer is of
  another portfolio, identified by CNPJ or chosen among the options, keeps that
  customer marked `outsidePortfolio: true` with its owning seller.
- **What the seller does not get.** The credit limit, receivables, available
  credit, status, or any other data of that customer, from any document route;
  the contract proposal of that document; confirming its order (`404`). Credit
  stays in `GET /customers/:code`, which keeps answering `403` outside the
  seller's portfolio, and order submission keeps refusing that customer.
- **The manager is not restricted.** For the manager `outsidePortfolio` is
  always false.
- **The agent's own tools keep the uploader's portfolio.** The query tools
  offered to the model (customers, receivables, contracts) still see only the
  uploader's portfolio; the identification is portal code, not a model tool
  (RN-10, RN-19).

Future changes must keep the cross-portfolio identification limited to these
identification fields, must never return credit data of another portfolio to a
seller, and must not offer another portfolio's customer on partial-name evidence.

## Consequences

### Positive

- A document of another portfolio is identified when it carries the CNPJ or
  the customer's whole legal name, and the seller learns who owns it.
- The order stays blocked downstream with a visible reason.
- A generic or partial name still reveals nothing of other portfolios.
- Credit data stays behind the single shared portfolio rule (ADR 0008).

### Negative

- A seller can learn the code, CNPJ, and owning seller of another portfolio's
  customer by writing its whole legal name in a PDF. Accepted by the PM:
  whoever knows the whole legal name already knows the customer, and nothing
  beyond identification is returned.
- Two-word legal names made of common words (for example "Eletro Norte Ltda")
  match any read name containing both words; bounded by the five-option limit
  and by the person having to choose.
- A document whose name differs from the register by one word (an abbreviation,
  a missing word) is still not identified across portfolios.
- Documents triaged before this decision keep their stored options; only new
  uploads use the rule.

## Alternatives considered

### Options by name only in the uploader's portfolio

The previous rule (ADR 0015, PM decision of 2026-12-07). It reveals nothing of
other portfolios by name, but leaves documents without CNPJ of another
portfolio as "Cliente não identificado", which the PM no longer accepts.

### Both name rules for every portfolio

Finds more documents, including partial names, but lets a generic name list up
to five customers of other portfolios with their CNPJs and owners. Rejected.

### Other portfolios only when the name finds a single customer

Hides other portfolios when the name is ambiguous, but still lets a rare
partial name reveal a customer, and makes the answer depend on unrelated
customers of the register. Rejected.

## References

- `openspec/changes/f18-name-search-all-portfolios/` (proposal, design D1–D3,
  spec `document-triage`)
- `docs/changes/f18-name-search-all-portfolios.md`
- ADR 0015 (superseded), ADR 0008 (shared credit and portfolio rules), ADR 0014
  (triage agent)
- `openspec/changes/f18-triage-type-customer/`, `openspec/changes/f19-order-from-pdf/`
- PRD: US-018, RN-08, RN-10, RN-19
