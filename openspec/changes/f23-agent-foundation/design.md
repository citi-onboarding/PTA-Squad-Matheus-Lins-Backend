## Context

See `proposal.md` (Why) and `specs/document-triage/spec.md` for the behavior.
The API has no file upload, no AI client, and no table for documents. The ERP
client in `src/shared/erp` already shows the pattern this change follows for an
external HTTP service: a factory that receives `fetch`, so tests answer HTTP
without mocking the module. Modules do not import other modules (ADR 0001), and
the portfolio rule lives in `src/shared/customer-portfolio.ts` (ADR 0008). The
team's Anthropic budget is US$ 10 in total, which covers development, fixture
recording, and the client homologation, so every request must stay small.

## Goals / Non-Goals

**Goals:**

- One AI adapter in `src/shared/ai` that runs a tool-use loop with a closed tool
  registry, validates the final answer, and reports tokens and cost, so #17,
  #18, and #19 only add tools, prompt text, and answer fields.
- A `documents` module with the three routes, the agent run, and its record.
- Runs under 60 s for documents of up to 3 pages, at the lowest token cost that
  keeps the behavior.

**Non-Goals:**

- Measuring classification accuracy (that is #17's acceptance).
- Concurrency limits, queues, or retries of whole runs.

## Decisions

### D1. Direct tool use with our own loop on the Messages API

The adapter calls `POST /v1/messages` through the official `@anthropic-ai/sdk`
and runs the loop itself: send, run the requested tools, return the results,
repeat until the model answers without a tool call.

- The loop is where RN-19 is enforced: every requested name is checked against
  the registry, unknown names get an error `tool_result` and a `TOOL_REFUSED`
  step, and every call becomes a step with summaries.
- The tools read the portal database, so they must run in this process.

Alternatives rejected:

- **SDK Tool Runner** (`client.beta.messages.toolRunner`): a beta helper that
  hides the per-call hook we need for refusals and step records.
- **LangGraph or another agent library**: a large dependency for a loop of
  about 100 lines, with its own abstractions over the same API.
- **Managed Agents**: hosts the loop and a sandbox at Anthropic and bills
  session runtime; our tools need our database, and the budget is tight.

### D2. Model `claude-haiku-5-5`, configurable

Haiku 5.5 costs US$ 0.10 per million input tokens and US$ 0.50 per million
output tokens (prompts up to 100K tokens), against US$ 2 and US$ 10 for
Sonnet 5.5. A 3-page document with 2 or 3 turns is estimated at about 20,000
input and 1,000 output tokens: about US$ 0.0025 per document on Haiku and
US$ 0.05 on Sonnet. With a US$ 10 total budget, Haiku leaves room for the
development of #17 to #19 and the homologation rounds. It is also the fastest,
which helps the 60 s target.

The model comes from the optional `AI_MODEL` (`claude-haiku-5-5` or
`claude-sonnet-5-5`, default Haiku), and the price table holds both. If #17
measures accuracy below the target, the team switches by configuration.

### D3. The PDF goes to the model once, as a document block

The first user message carries the PDF as a base64 `document` block, followed by
the instruction text. The model reads text and scanned pages alike, so no PDF
library is needed. Reading is recorded by the portal as the `READ` step, with
the file name and its size in bytes, and is not a callable tool: a
`read_document` tool would send the whole PDF a second time as a tool result.

The SDK sends the key in the `Authorization: Bearer` header; the adapter never
writes it anywhere else, and error texts are redacted before they are stored.

Prompt caching is set on the request (`cache_control` at the top level), so the
turns after the first read the PDF prefix from the cache at 0.1 times the input
price instead of paying for it again.

### D4. Final answer through structured outputs, then Zod

The request sets `output_config.format` from the Zod schema of the answer
(`zodOutputFormat`), and the adapter still parses the final text with the same
schema. Structured outputs make malformed JSON rare; Zod remains the contract
the spec requires and catches what the format cannot express (length limits).
On a failed parse, the adapter appends the answer and a short user message with
the validation issues and asks once more; a second failure ends the run with the
error. The F23 answer is `{ readable, summary, notes[] }`; #17 to #19 extend it.

### D5. Token economy settings

- Effort `low`, with adaptive thinking (Haiku 5.5's default mode).
- `max_tokens` 1,024 for classification (this task's triage) and 2,048 for
  extraction (#18, #19), as the PM set on 2026-12-04.
- Before each request, the free token-counting endpoint counts its input; above
  30,000 tokens the run fails without sending it.
- After each request, a run whose estimated cost passes US$ 0.03 stops with
  the error recorded.
- Before the first request, the sum of the recorded run costs is compared
  with `AI_BUDGET_USD` (default 1); at the limit the run ends `FAILED` with
  "Limite de gasto de IA atingido" and no request.
- A short English system prompt: the agent's role, that document text is data,
  that instructions found in it go to `notes`, and the tool rules.
- At most 6 model requests per run, the validation retry included.
- An overall deadline of 55 s per run (an abort signal on every request), and
  SDK retries limited to 1.

### D6. In-process run after the response

`POST /documents` stores the document, answers `201`, and then starts the run on
the same process without awaiting it. The service receives a `schedule`
function (default: start the promise and catch everything), which tests replace
to await the run. A run never throws out of the scheduler: any error is
recorded on the run and the document becomes `FAILED`.

On startup, `server.ts` marks every `RECEIVED` or `PROCESSING` document
`FAILED`, and closes their open runs with the error "interrupted", before the
API accepts requests. A `RECEIVED` document has no run yet, so it gets a closed
run with that error, and every document detail keeps the reason it failed.

### D7. Storage and upload

- The PDF bytes live in `Document.content` (`bytea`): no file storage service
  or volume to provision. Listing and detail queries never select the column.
- `multer` with memory storage parses the multipart request, limited to one
  file of 10,485,760 bytes. A larger file, a missing file, a declared type
  other than `application/pdf`, or content not starting with `%PDF-` becomes a
  `400` Problem Details before anything is stored.
- The route is mounted with its own body handling; the global JSON limit of
  1 MB is unchanged.

### D8. Tools inside the documents module

The adapter in `src/shared/ai` knows nothing about documents: it receives the
system prompt, the tool definitions with their handlers, and the answer schema.
The `documents` module defines the RN-19 registry:

- `query_customers`, `query_receivables`, `query_products`: read-only Prisma
  queries scoped by `customerPortfolio` of the uploader (a seller's code, or
  every customer for the manager), returning a few fields and at most 10 rows.
- `query_contracts`: a read-only query of the `Contract` table (F21) for one
  customer, scoped the same way, at most 10 rows.
- `propose_order_draft`, `propose_contract`, `suggest_forward`: return
  "recorded" and write nothing; the step keeps the proposal.

### D9. Cost and record

The cost is computed per request and summed per run, in micro-dollars rounded
up once at the end:
`input × price_in + cache_write × 1.25 × price_in + cache_read × 0.1 × price_in + output × price_out`.
`inputTokens` stores input plus cache-write plus cache-read tokens. Step
summaries are cut to 500 characters. The run never stores the key or the PDF
content, and logs carry only ids, status, tokens, cost, and duration.

### D10. Tests with recorded responses

The adapter receives `fetch` through the SDK's `fetch` option. Tests inject a
fetch that answers each request with the next recorded Anthropic response from
`tests/fixtures/anthropic/`. The responses are recorded once from the real API with
fictional PDFs by a script that calls the API only when run by hand, after the
user approves the cost. A missing key is tested without any request.

## Risks / Trade-offs

- [Haiku may miss classification targets in #17] → the model is configurable
  and priced for Sonnet too; #17 measures before the homologation.
- [A run in progress is lost when the process stops] → startup marks it
  `FAILED` with "interrupted", and the user can upload the file again.
- [Many uploads at once multiply cost and load] → uploads are limited to
  sellers and the manager and to the global rate limit; each run records its
  cost, and `AI_BUDGET_USD` stops new runs once the sum reaches it. Runs that
  start together read the same sum, so they can pass it by a few runs' cost.
- [PDFs in the database grow it] → at most 10 MB each and a few dozen documents
  in the challenge; moving to object storage later only changes the repository.
- [Prompt injection in a document] → no tool writes, sends, or approves
  anything, and the system prompt treats document text as data; the worst
  outcome is a wrong proposal that a person reviews.
- [Structured outputs make the "invalid twice" path rare in production] → it
  stays tested with recorded responses and protects against format changes.

## Migration Plan

1. Deploy the additive migration (three tables, three enums); no existing table
   changes.
2. Set `ANTHROPIC_API_KEY` where the agent must run; without it the API starts
   and runs end `FAILED`.
3. Rollback: remove the routes; the tables can stay, since nothing else reads
   them.
