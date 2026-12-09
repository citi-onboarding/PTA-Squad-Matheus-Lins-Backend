## Context

See proposal.md for the motivation. After the agent answers, the portal (not
the model) decides the customer from the CNPJs and the name read in the
document (RN-10, ADR 0015). The CNPJ lookup already searches every customer;
the name lookup receives a filter that keeps only the customers the uploader
may see (`canAccessCustomer`, ADR 0008), so a seller's name lookup never sees
another portfolio. Both lookups read identification only (code, legal name,
CNPJ, owning seller). Downstream, a document whose customer is outside the
reader's portfolio already shows `outsidePortfolio: true`, hides the contract
proposal, and refuses the order confirmation with `404`.

## Goals / Non-Goals

**Goals:**

- Offer another portfolio's customer by name only on strong evidence: the
  document writes its whole legal name (at least two significant words).
- Keep every other behavior of the name lookup, the options, and the
  downstream blocking unchanged.

**Non-Goals:**

- Re-triaging stored documents; their options stay as recorded.
- Ranking own-portfolio options before others; the existing order (closest
  word count, then code) stays.
- Any change to the agent's query tools, which keep the uploader's portfolio.

## Decisions

### D1. The match strength depends on the portfolio

The name lookup keeps its two tests, now named for what they prove:

- **read name inside the legal name** (every read word is in the legal name):
  weak evidence, since a short or generic read name matches many customers;
- **legal name inside the read name** (every word of a legal name of at least
  two words is in the read name): strong evidence, since the document wrote the
  customer's whole name.

A customer the uploader may see is offered on either test; another
portfolio's customer only on the strong one. The identification function
receives, instead of a yes/no filter, a predicate that tells whether a customer
is in the uploader's portfolio, and applies the strong-only rule to the others.
For the manager every customer is "in the portfolio", so nothing changes.

Alternatives considered:

- **Both tests for every portfolio**: finds more documents, but a seller could
  upload a PDF naming "Eletro" and list up to five customers of other
  portfolios with their CNPJs and owners, which is what the PM avoided on
  2026-12-07. Rejected by the user and the PM (2026-12-09).
- **Other portfolios only on a single match**: hides other portfolios when the
  name is ambiguous, but still lets a rare partial name reveal a customer, and
  makes the result depend on unrelated customers. Rejected.

### D2. A cross-portfolio decision gets its own ADR

ADR 0015 recorded "options by name stay in the uploader's portfolio" as a PM
decision. This change reverses that part, which widens what a seller can learn
about another portfolio (RN-08). ADR 0018 supersedes ADR 0015 as a whole and
restates its decisions that still hold (identification fields only, no credit
data, blocking downstream), because an accepted ADR is never edited; ADR 0015
changes only its status and `superseded_by`.

### D3. No API or schema change

`customerOptions[]` already carries `outsidePortfolio`, the document's
`customer` already carries the owning seller, and choosing an option already
accepts any offered option. Only the set of
offered options changes, so the OpenAPI contract stays; descriptions that say
the name stays in the uploader's portfolio are corrected.

## Risks / Trade-offs

- [A seller learns another portfolio's customer from its whole legal name] →
  accepted by the PM: whoever writes the whole legal name already knows the
  customer; the answer still carries identification only, and credit,
  receivables, the customer record, the order, and the contract stay blocked.
- [Two-word legal names made of common words, e.g. "Eletro Norte Ltda", match a
  read name that contains both words] → bounded by the five-option limit and by
  identification-only fields; the person still has to choose.
- [Stored documents keep their old options] → a new upload runs the new rule;
  no backfill (no AI spending on old documents).
