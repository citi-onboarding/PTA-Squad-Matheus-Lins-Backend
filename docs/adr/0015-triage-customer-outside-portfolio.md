---
title: ADR-0015
status: superseded
date: 2026-12-06
owners: [FlavioNorberto]
tags: [f18, us-018, rn-08, rn-10, documents, ai, portfolio]
supersedes: null
superseded_by: ADR-0018
---

# 0015: The triage identifies a customer from any portfolio and shows a seller only its identification

## Context

The triage (F18, US-018, task #17) must say which customer a document belongs
to, from the CNPJ written in it, confirmed against the customer register
synchronized from the ERP. Sellers see only their own portfolio (RN-08, ADR
0008), and in F23 every customer lookup of the triage followed that rule: a
seller's document could only be matched to a customer of that seller.

Documents do not respect portfolios. A seller may receive, by email or
WhatsApp, the order of a customer that belongs to another seller, and upload
it. With the F23 rule, that document would end with no customer, and nobody
would learn whose customer it is or that the order must not be built by this
seller. The client's prototype does the opposite: the triage identifies the
customer by CNPJ, shows whose portfolio it is, and blocks the order (RN-08).

The product manager decided on 2026-12-06 for option A below. This record keeps
the decision, because it widens what a seller can see of another portfolio and
every later triage task (#18, #19, #20) depends on it.

## Decision

- **Identification by CNPJ crosses portfolios.** The portal's CNPJ lookup
  after the agent answers searches every portfolio. It reads only the
  customer's code, legal name, CNPJ, and owning seller code, and the name of the
  portal user who holds that seller code.
- **Options by name stay in the uploader's portfolio.** The name lookup offers
  only customers the uploader may see (every portfolio for the manager), by the
  shared rule `canAccessCustomer` (ADR 0008). A name is not evidence that the
  document belongs to a customer: without this limit, a seller could upload a
  PDF with a generic name such as "Eletro" and list up to five customers of
  other portfolios with their CNPJs and owners (PM decision of 2026-12-07,
  during the pull request review).
- **The document keeps the customer.** A seller's document that names a customer
  of another portfolio keeps that customer (identified by CNPJ, or chosen among
  options built from the CNPJs read in the document).
- **What the seller sees.** `customer` (and each option) with `code`,
  `legalName`, `cnpj`, `outsidePortfolio: true`, and the owning `seller` (`code`
  and `name`, `name` null when no portal user holds the code).
- **What the seller does not see.** The credit limit, receivables, available
  credit, status, or any other data of that customer, from any document route.
  Credit stays in `GET /customers/:code`, which keeps answering `403` outside
  the seller's portfolio; order submission keeps answering `403` for a customer
  outside the portfolio.
- **The manager is not restricted.** For the manager, `outsidePortfolio` is always
  false, and the manager reads the customer's full data in `GET /customers/:code`.
- **The agent's own tools keep the F23 rule.** The query tools offered to the
  model (customers, receivables, contracts) still see only the uploader's
  portfolio; the identification is portal code, not a model tool (RN-10, RN-19).
- **Blocking is downstream.** The triage only returns `outsidePortfolio`;
  blocking "build order" belongs to the screen (#20) and to confirming the
  proposal (#18).

Future changes must keep the cross-portfolio identification limited to these
identification fields and must never return credit data of another portfolio to
a seller.

## Consequences

### Positive

- A document of another portfolio is identified instead of left without a
  customer, and the seller learns who owns it, as in the client's prototype.
- The order is blocked visibly downstream, with a reason the seller can act on.
- Credit data stays behind the single shared portfolio rule (ADR 0008).

### Negative

- A seller can learn the legal name, CNPJ, and owning seller of a customer
  outside their portfolio when a document carries its CNPJ. This is a
  deliberate, narrow exception to RN-08; a seller who knows the CNPJ already
  knows the customer.
- A seller's document from another portfolio that has no CNPJ gets no option
  for that customer; the manager's document still gets it. The PM will confirm
  with the client whether that case needs more.
- Two kinds of customer reads now coexist in the documents module: the
  portfolio-scoped agent tools and name options, and the cross-portfolio CNPJ
  identification. Tests
  must pin that the identification never reads credit fields.
- #18 and #20 must honor `outsidePortfolio` to block the order.

## Alternatives considered

### Option B: keep every triage lookup inside the uploader's portfolio

The F23 behavior: a seller's document can only be matched to that seller's
customers, so a document of another portfolio ends with no customer and no
options. It reveals nothing of other portfolios, but the seller does not learn
whose customer it is, the document stays unidentified, and it diverges from the
client's prototype. Not selected.

## References

- `openspec/changes/f18-triage-type-customer/` (proposal, design D2 and D9, spec
  `document-triage`)
- `docs/tasks/triage-type-customer.md`
- ADR 0008 (shared credit and portfolio rules), ADR 0014 (triage agent)
- `docs/tasks/order-submission.md` (403 for a customer outside the portfolio)
- PRD: US-018, RN-08, RN-10, RN-19
