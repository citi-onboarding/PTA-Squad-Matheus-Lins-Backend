---
title: ADR-0014
status: proposed
date: 2026-12-06
owners: [thiagoac07]
tags: [f23, us-018, us-023, rn-14, rn-19, ai, documents]
supersedes: null
superseded_by: null
---

# 0014: The triage agent runs its own tool-use loop on Claude Haiku 5.5, inside the API

## Context

The document-triage agent (F23, US-018, US-023) reads a PDF, queries the portal
data, and proposes an action a person confirms. RN-19 closes the list of what it
may do, RN-14 keeps the AI key on the server, and every run must record its
steps, tokens, and cost. The triage tasks #17 to #20 build on this foundation,
so the choices of model, loop, and run location affect all of them. The team
has a total Anthropic budget of US$ 10 for development, fixture recording, and
the client homologation, and a run of a document of up to 3 pages must finish
in under 60 s.

## Decision

- **One adapter.** `src/shared/ai/ai-agent.ts` is the only code that calls the
  Anthropic API, through the official `@anthropic-ai/sdk` with an injected
  `fetch`. It knows nothing about documents: a module gives it the system
  prompt, the tools with their handlers, and the Zod schema of the answer.
- **Our own loop.** The adapter runs the tool-use loop on the Messages API
  itself. Every requested tool name is checked against the registry it
  received; a name outside it gets an error result and a `TOOL_REFUSED` step,
  and the run goes on. The final answer is requested with structured outputs
  and validated with Zod, with one retry. A run stops after 6 requests or 55 s.
- **Model.** `claude-haiku-5-5` by default; the optional `AI_MODEL` accepts
  `claude-haiku-5-5` or `claude-sonnet-5-5` (only with the PM's approval),
  and both are priced in `ai-pricing.ts`. Effort `low` and prompt caching on.
- **Cost limits (PM, 2026-12-04).** `max_tokens` 1,024 for classification and
  2,048 for extraction; each request is counted with the free token-counting
  endpoint first and refused above 30,000 input tokens; a run stops once its
  estimated cost passes US$ 0.03; and no run starts once the sum of the
  recorded run costs reaches `AI_BUDGET_USD` (US$ 1 locally, US$ 5 in the
  published environment), with the error "Limite de gasto de IA atingido".
- **Run location.** The run starts in the API process after `POST /documents`
  answers. On startup, documents left `RECEIVED` or `PROCESSING` become
  `FAILED` with the error "interrupted".
- **Missing key.** `ANTHROPIC_API_KEY` is optional: without it the API starts
  and every run ends `FAILED` without a request.

Future changes must keep the API the only caller of the model, keep the tool
registry closed, and record every tool call as a step.

## Consequences

### Positive

- RN-19 is enforced in code we own and test: the refusal and the step record
  happen at the single point where tool calls are executed.
- A run of a 3-page document is estimated at about US$ 0.0025 on Haiku, which
  leaves room in the US$ 10 budget for #17 to #19 and the homologation.
- #17 to #19 only add tools, prompt text, and answer fields; the adapter stays
  the same.
- Tests answer HTTP with recorded real responses through the injected `fetch`,
  with no module mock and no billed request.

### Negative

- About 100 lines of loop code to maintain instead of a library helper.
- A run in progress is lost if the process stops; the user must upload the
  document again.
- Many uploads at once run in parallel in the same process, with no queue and
  no spend ceiling in code; the recorded cost per run is the only control.
- Haiku may not reach the classification targets of #17; switching to Sonnet is
  a configuration change but costs about 20 times more per document.

## Alternatives considered

### SDK Tool Runner

`client.beta.messages.toolRunner` runs the loop for us, but it is a beta helper
and hides the per-call point where we refuse unknown tools and record steps.

### LangGraph or another agent library

A large dependency, with its own abstractions, for a loop of about 100 lines
over the same API.

### Managed Agents

Hosts the loop and a sandbox at Anthropic and bills session runtime; our tools
must read our database, and the budget is tight.

### Claude Sonnet 5.5 as the default

US$ 2 and US$ 10 per million input and output tokens against US$ 0.10 and
US$ 0.50 for Haiku; about US$ 0.05 per document. Kept as a configured option.

### A queue or worker outside the API

Survives restarts, but needs a broker or a second process to deploy; the
challenge volume is a few dozen documents.

## References

- `openspec/changes/f23-agent-foundation/` (proposal, design D1 to D10, spec
  `document-triage`)
- `docs/changes/f23-agent-foundation.md`
- `docs/tasks/agent-foundation.md`
- ADR 0001 (repository structure), ADR 0008 (shared portfolio rules)
