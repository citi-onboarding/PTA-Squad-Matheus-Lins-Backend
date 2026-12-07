## Why

The triage agent from F23 (#16) reads an uploaded PDF and records its steps, but
it only says whether the document is readable, a short summary, and the
instructions found in it. A person still has to work out what the document is
and whose it is. US-018 asks the triage to say what the document is, with the
reason, and which customer it belongs to, confirmed against the customer register
synchronized from the ERP, and to offer choices when it cannot be sure (F18,
task #17, Sprint 3).

## What Changes

- The triage classifies each document as `ORDER`, `CONTRACT`, or `OTHER`, with
  a reason of at most two sentences in Brazilian Portuguese.
- The agent reports the CNPJs and the customer name it read; the portal, not the
  model, decides the customer (RN-10): a CNPJ that equals one `Customer.cnpj`
  identifies it; a name never chooses, it only becomes an option; at most 5
  options. Each lookup is recorded as a step of the run.
- Scanned (image-only) PDFs are read like text PDFs.
- A corrupted or illegible file ends `UNREADABLE` with the error
  "Não foi possível ler este arquivo", never `FAILED`.
- New `PATCH /documents/:id/customer`: the uploader or the manager chooses the
  customer among the options; the document records who chose and when.
- Customer from another portfolio (PM decision of 2026-12-06, option A): the
  CNPJ lookup searches every portfolio and returns identification only, while
  name options stay within the uploader's portfolio (PM, 2026-12-07); a
  seller's document keeps a customer outside their portfolio, marked
  `outsidePortfolio` with the owning seller, and never carries credit data. The
  manager is never restricted. **This changes the F23 rule** that every lookup
  sees only the uploader's portfolio; the agent's own query tools keep that rule.
- `GET /documents/:id` adds `typeReason`, `customer`, and `customerOptions`;
  credit stays in `GET /customers/:code`, which already refuses other portfolios.
- ADR 0015 records the portfolio decision.

**Non-goals:** extracting order items (#18) and contract data (#19); summary and
forwarding of `OTHER` documents (F24); screens (#20); blocking "build order" for
a customer outside the portfolio on the screen (#20) or when confirming a
proposal (#18); credit data in the document answer; measuring accuracy on the
client's 18 samples (#29); changing the model, the cost limits, or the adapter
loop of ADR 0014.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-triage`: adds document classification, customer identification by
  CNPJ, customer options and the choice route, the outside-portfolio answer, and
  the unreadable-file outcome; widens the CNPJ lookup to every portfolio
  for identification only; extends the agent's answer and the document detail.
  The capability is introduced by the unarchived change `f23-agent-foundation`,
  which must be archived before this one.

## Impact

- **API:** new `PATCH /documents/:id/customer`; `GET /documents/:id` gains
  `typeReason`, `customer`, and `customerOptions` (additive). The option field is
  named `motivo`, as the task defines it, an explicit exception to the English
  naming rule. `openapi.json` is regenerated.
- **Database:** no migration. `Document.type`, `customerCode`,
  `confirmedByUserId`, and `confirmedAt` already exist; the reason and the
  options are kept in the run's `AgentRun.result`.
- **Security:** a seller may now see the code, legal name, CNPJ, and owning
  seller of a customer outside their portfolio when a document names it, and
  nothing else of it (RN-08, ADR 0015). Receivable and contract queries stay
  scoped. Logs never carry CNPJs, names, or the PDF.
- **Business:** sellers and the manager learn what a document is and whose it
  is without opening it; doubtful cases are resolved by a person.
- **AI cost:** one answer per document carries type and customer data, within
  the F23 limits; new Anthropic fixtures are recorded with the new answer
  (US$ 0.50 cap for this task's manual recordings; the recording cost about
  US$ 0.004). The F23 fixtures stay for the adapter tests.
- **Observability:** each lookup appears as a run step; the choice appears as
  `confirmedBy` and `confirmedAt`.
- **Documentation:** ADR 0015, `docs/changes/f18-triage-type-customer.md`, and
  the task in `docs/tasks/triage-type-customer.md`.
