## Why

A seller often receives an order of another seller's customer that carries no
CNPJ, only the company name. Today the name lookup of the triage searches only
the uploader's portfolio (ADR 0015, PM decision of 2026-12-07), so that document
ends with "Cliente não identificado": nobody learns whose customer it is, and the
portal cannot show that the order belongs to another portfolio (F18, US-018,
RN-08). The PM decided on 2026-12-09 that the name lookup must also search the
other portfolios, so such a customer is identified and shown as outside the
portfolio, while the seller still gains no access to it. Seen in the browser
check of the web triage screen with `PC-2026-1187.pdf` ("CONSTRUTORA SÃO
FRANCISCO S.A.", customer of another seller).

Scope: an addendum to web card #20 (triage screen), not a separate card or
feature, as the manager decided on 2026-12-09; it still reaches `main` through
its own pull request, as every change does.

## What Changes

- The name lookup of the triage searches every portfolio for a seller's
  document, with two strengths:
  - In the uploader's portfolio, a customer is offered as today: every word of
    the read name is in its legal name, or every word of a legal name of at
    least two words is in the read name.
  - In another portfolio, a customer is offered only in the second case: the
    document writes the customer's whole legal name (at least two significant
    words). A short or generic name such as "Eletro" never lists customers of
    other portfolios.
- A name still never chooses the customer: matches become options, at most
  five, as today. An option of another portfolio carries
  `outsidePortfolio: true` and never credit data; the owning seller shows on
  the document's customer once the option is chosen.
- Choosing such an option keeps the customer on the document marked outside the
  portfolio, as a customer identified by CNPJ already is (ADR 0015); the seller
  still cannot read its credit or build its order.
- The manager's document is unchanged: every portfolio, both strengths.
- New ADR 0022 supersedes ADR 0015: it records the new name rule and
  restates the identification decisions that still hold.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-triage`: the requirements "Customer options when the customer is
  uncertain" and "Customer outside the uploader's portfolio" (introduced by
  `f18-triage-type-customer`) change the name lookup scope.

## Impact

- Business: a document without CNPJ of another portfolio is identified and
  blocked downstream with a reason instead of left without a customer (RN-08).
- Security: a seller can learn the legal name, CNPJ, code, and owning seller of
  another portfolio's customer when the document writes that customer's whole
  legal name. Credit, receivables, status, and the customer record stay
  protected (`GET /customers/:code` keeps `403`; order confirmation and
  submission keep refusing a customer outside the portfolio).
- API: no contract change. `customerOptions[].outsidePortfolio` and `seller`
  already exist; only which options appear changes. OpenAPI descriptions are
  reviewed for wording about the name scope.
- Code: the customer identification of the documents module and its tests.
  The agent's own query tools keep the uploader's portfolio (ADR 0015).
- Database: no migration. Observability: the name lookup step keeps recording
  the codes it found.
- Documentation: ADR 0022, ADR index, change summary.
- Web: no code change expected; the triage screen already shows an option and a
  customer outside the portfolio.

Out of scope: identifying the customer automatically by name, changing the
agent's portfolio-scoped tools, the customer-search endpoints (F04), and
documents already triaged (they keep their stored options until a new upload).
