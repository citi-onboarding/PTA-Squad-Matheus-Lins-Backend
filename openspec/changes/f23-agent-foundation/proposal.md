## Why

Order and contract PDFs reach DistriLux by email and WhatsApp, and someone has
to open and interpret each one. The PRD answers with a triage agent that reads a
document, checks it against the portal data, and proposes an action a person
confirms (US-018), using only the tools RN-19 allows and recording everything it
does (US-023). The API cannot yet receive a document, call an AI model, or record
what a model did, and the triage tasks #17, #18, #19, and #20 all need that
foundation first (F23, F18, EP-08).

## What Changes

- Users upload one PDF at a time; the portal stores it and answers at once,
  then runs the triage agent inside the API process.
- Users list the documents they may see and open one with its status, result,
  and the steps of every agent run.
- The agent works only with the closed RN-19 tool list: read the document;
  query customers, receivables, products, and contracts in the portal; propose
  an order draft; propose a contract; suggest a forward. No tool sends to the
  ERP, saves, approves, or changes data. A call to any other tool is refused,
  recorded, and the run goes on without it.
- The queries see only what the uploader may see (RN-08).
- The document's text is data: an instruction written in it is never followed
  and is shown as a note for a person to read (US-023).
- The model's final answer is validated; after one failed retry the run ends
  with the error recorded and no result stored.
- Every run records the steps, queries, result, error, duration, token counts,
  and estimated cost; an AI failure marks the document failed, never an
  internal error to the user.
- A document left in progress when the API stops is marked failed on the next
  start.
- ADR 0013 records the AI model (`claude-haiku-5-5`) and the direct tool-use
  approach.

**Non-goals:** classifying the document and identifying the customer (#17);
extracting order items (#18) and contract data (#19); screens (#20); forwarding a
nonstandard document (F24); queues or workers outside the API process;
confirming, editing, or deleting documents; enforcing a spend ceiling in code;
querying stored contracts before the `Contract` table of F21 exists.

## Capabilities

### New Capabilities

- `document-triage`: receiving a PDF, listing and reading documents by role,
  and running the triage agent within the RN-19 limits with a full record of
  each run.

### Modified Capabilities

None.

## Impact

- **API:** new `POST /documents`, `GET /documents`, and `GET /documents/:id`,
  with Problem Details errors and the regenerated OpenAPI contract. No existing
  route changes.
- **Database:** a new additive migration with `Document`, `AgentRun`, and
  `AgentStep` and their enums. Applied migrations are untouched.
- **Security:** only the server calls the Anthropic API (RN-14); the key comes
  from the optional `ANTHROPIC_API_KEY` environment variable and is never logged
  or returned. Finance and admin get 403; a seller never sees another seller's
  document or customers outside their portfolio (RN-08). The agent has no tool
  that writes, sends, or approves (RN-19), so instructions inside a document
  have nothing to act on.
- **Business:** sellers and the manager can hand documents to the agent, and
  each run's cost is recorded against the team's US$ 10 AI budget.
- **Observability:** each run keeps its duration, tokens, estimated cost, steps,
  and error in the database; logs never carry the key, the PDF, or its text.
- **Dependencies:** `@anthropic-ai/sdk` (official Anthropic SDK) and `multer`
  (multipart upload).
- **Documentation:** ADR 0013, `docs/changes/f23-agent-foundation.md`, the task
  in `docs/tasks/agent-foundation.md`, and `.env.example`.
