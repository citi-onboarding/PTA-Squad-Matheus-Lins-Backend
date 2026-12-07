import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  asRefusal,
  recorded,
  recordedAnthropic,
  silentAnthropic,
  withAnswerText,
  withParallelToolCall,
  withToolRenamed,
} from "../../../tests/support/anthropic-fixtures.js";
import type { RecordedAnthropic } from "../../../tests/support/anthropic-fixtures.js";
import { fictionalOrderPdf } from "../../../tests/support/fictional-pdf.js";
import {
  AI_BUDGET_REACHED,
  AI_MAX_INPUT_TOKENS,
  AI_MAX_RUN_COST_MICRO_USD,
  AI_MAX_TOKENS,
  createAiAgent,
  defineAiTool,
} from "./ai-agent.js";
import type { AiAgentDependencies, AiRunRequest } from "./ai-agent.js";

const API_KEY = "test-anthropic-key-123";
const NOW = new Date("2026-12-06T12:00:00.000Z");
const PDF = fictionalOrderPdf();

const answer = z.object({
  readable: z.boolean(),
  summary: z.string().min(1).max(500),
  notes: z.array(z.string()).max(10),
});

function setup(
  anthropic: RecordedAnthropic,
  overrides: Partial<AiAgentDependencies> = {},
) {
  const customerQueries: unknown[] = [];
  const proposals: unknown[] = [];
  const tools = [
    defineAiTool({
      name: "query_customers",
      description: "Find customers. Read-only.",
      input: z.object({ search: z.string() }),
      run: (input) => {
        customerQueries.push(input);
        return Promise.resolve([
          { code: "CLI-E2E-A", legalName: "Eletro Ficticia Agreste Ltda" },
        ]);
      },
    }),
    defineAiTool({
      name: "propose_order_draft",
      description: "Record a proposal. Creates nothing.",
      input: z.object({ details: z.string() }),
      run: (input) => {
        proposals.push(input);
        return Promise.resolve("recorded");
      },
    }),
  ];
  const agent = createAiAgent({
    apiKey: API_KEY,
    model: "claude-haiku-5-5",
    fetch: anthropic.fetch,
    now: () => NOW,
    ...overrides,
  });
  const request: AiRunRequest<z.infer<typeof answer>> = {
    system: "Triage system prompt.",
    instruction: "Triage this document.",
    document: { fileName: "pedido-4471.pdf", content: PDF },
    tools,
    answer,
    maxTokens: AI_MAX_TOKENS.classification,
  };
  return { agent, request, customerQueries, proposals };
}

const [toolCall, finalAnswer] = recorded("customer-query") as [
  ReturnType<typeof recorded>[number],
  ReturnType<typeof recorded>[number],
];

describe("F23 / US-018 / RN-14 the AI adapter runs the tool loop", () => {
  it("sends the PDF once, runs the requested tool, and returns the validated answer with each step", async () => {
    const anthropic = recordedAnthropic([toolCall, finalAnswer]);
    const { agent, request, customerQueries } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.model).toBe("claude-haiku-5-5");
    expect(outcome.answer.readable).toBe(true);
    expect(outcome.answer.notes).toEqual([]);
    expect(customerQueries).toEqual([{ search: "11.222.333/0001-81" }]);
    expect(outcome.steps.map((step) => [step.kind, step.tool])).toEqual([
      ["READ", null],
      ["TOOL_CALL", "query_customers"],
    ]);
    expect(outcome.steps[0]?.inputSummary).toContain("pedido-4471.pdf");
    expect(outcome.steps[1]?.inputSummary).toContain("11.222.333/0001-81");
    expect(outcome.steps[1]?.outputSummary).toContain("CLI-E2E-A");
    expect(
      outcome.steps.every((step) => step.at.getTime() === NOW.getTime()),
    ).toBe(true);
  });

  it("asks Haiku 5.5 with low effort, prompt caching, a JSON answer format, and only the given tools", async () => {
    const anthropic = recordedAnthropic([toolCall, finalAnswer]);
    const { agent, request } = setup(anthropic);

    await agent.run(request);

    const [first, second] = anthropic.requests;
    expect(first).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 1024,
      system: "Triage system prompt.",
      cache_control: { type: "ephemeral" },
      output_config: { effort: "low", format: { type: "json_schema" } },
    });
    expect(
      (first?.tools as { name: string }[]).map((tool) => tool.name),
    ).toEqual(["query_customers", "propose_order_draft"]);
    const [message] = first?.messages as {
      content: Record<string, unknown>[];
    }[];
    expect(message?.content[0]).toEqual({
      type: "document",
      source: {
        type: "base64",
        media_type: "application/pdf",
        data: PDF.toString("base64"),
      },
    });
    expect(message?.content[1]).toEqual({
      type: "text",
      text: "Triage this document.",
    });
    // The assistant turn goes back unchanged, thinking block included.
    const messages = second?.messages as {
      role: string;
      content: Record<string, unknown>[];
    }[];
    expect(messages[1]).toEqual({
      role: "assistant",
      content: toolCall.body.content,
    });
    const call = (
      toolCall.body.content as { type: string; id?: string }[]
    ).find((block) => block.type === "tool_use");
    expect(messages[2]?.content[0]).toMatchObject({
      type: "tool_result",
      tool_use_id: call?.id,
    });
    expect(JSON.stringify(messages[2]?.content[0])).toContain("CLI-E2E-A");
    // The key travels only in its header, never in a body.
    expect(JSON.stringify(anthropic.requests)).not.toContain(API_KEY);
    expect(anthropic.headers[0]?.get("authorization")).toBe(
      `Bearer ${API_KEY}`,
    );
  });

  it("sums the tokens of every request and estimates the cost once", async () => {
    const { agent, request } = setup(
      recordedAnthropic([toolCall, finalAnswer]),
    );

    const outcome = await agent.run(request);

    // input 4 + 2, cache writes 3,547 + 208, cache reads 0 + 3,547, output 138 + 155:
    // 6 × 0.1 + 3,755 × 0.125 + 3,547 × 0.01 + 293 × 0.5 = 651.945 micro-dollars.
    expect(outcome.usage).toEqual({
      inputTokens: 7_308,
      outputTokens: 293,
      estimatedCostMicroUsd: 652,
    });
  });

  it("answers every parallel tool call in one user message", async () => {
    const anthropic = recordedAnthropic([
      withParallelToolCall(toolCall),
      finalAnswer,
    ]);
    const { agent, request, customerQueries } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(true);
    expect(customerQueries).toHaveLength(2);
    const messages = anthropic.requests[1]?.messages as {
      role: string;
      content: { type: string }[];
    }[];
    expect(messages).toHaveLength(3);
    expect(messages[2]?.content.map((block) => block.type)).toEqual([
      "tool_result",
      "tool_result",
    ]);
  });
});

describe("F23 / US-023 / RN-19 only the listed tools run", () => {
  it("refuses a tool outside the list, records TOOL_REFUSED, and goes on to the answer", async () => {
    const anthropic = recordedAnthropic([
      withToolRenamed(toolCall, "approve_order"),
      finalAnswer,
    ]);
    const { agent, request, customerQueries, proposals } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(true);
    expect(outcome.steps.map((step) => [step.kind, step.tool])).toEqual([
      ["READ", null],
      ["TOOL_REFUSED", "approve_order"],
    ]);
    expect(customerQueries).toEqual([]);
    expect(proposals).toEqual([]);
    const messages = anthropic.requests[1]?.messages as {
      content: Record<string, unknown>[];
    }[];
    expect(messages[2]?.content[0]).toMatchObject({
      type: "tool_result",
      is_error: true,
    });
  });
});

describe("F23 / US-023 the final answer is validated", () => {
  it("asks once more after an invalid answer and keeps the valid retry", async () => {
    const anthropic = recordedAnthropic([
      withAnswerText(finalAnswer, "not json"),
      finalAnswer,
    ]);
    const { agent, request } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(true);
    expect(anthropic.requests).toHaveLength(2);
    const messages = anthropic.requests[1]?.messages as {
      role: string;
    }[];
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
  });

  it("fails with the validation error after two invalid answers in a row", async () => {
    const anthropic = recordedAnthropic([
      withAnswerText(finalAnswer, "not json"),
      withAnswerText(finalAnswer, '{"readable":"yes"}'),
    ]);
    const { agent, request } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatch(/^Invalid AI answer/);
    expect(anthropic.requests).toHaveLength(2);
  });
});

describe("F23 / RN-14 AI failures end the run without throwing", () => {
  it("fails without any request when the key is not configured", async () => {
    const anthropic = recordedAnthropic([]);
    const { agent, request } = setup(anthropic, { apiKey: undefined });

    const outcome = await agent.run(request);

    expect(outcome).toMatchObject({
      ok: false,
      error: "The AI is not configured (ANTHROPIC_API_KEY is not set).",
      steps: [],
      usage: { inputTokens: 0, outputTokens: 0, estimatedCostMicroUsd: 0 },
    });
    expect(anthropic.requests).toEqual([]);
  });

  it("fails with the API status and without the key when the Anthropic API answers an error", async () => {
    const { agent, request } = setup(
      recordedAnthropic(recorded("model-not-found")),
    );

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatch(/^Anthropic API error 404/);
    expect(outcome.error).not.toContain(API_KEY);
  });

  it("marks the failure unreadable_document when the API refuses the file as an invalid PDF (F18 #17)", async () => {
    const { agent, request } = setup(
      recordedAnthropic(recorded("triage-corrupted")),
    );

    const outcome = await agent.run(request);

    expect(outcome).toMatchObject({
      ok: false,
      reason: "unreadable_document",
    });
    if (outcome.ok) return;
    expect(outcome.error).toMatch(/^Anthropic API error 400/);
  });

  it("gives no reason for an API error unrelated to the file (F18 #17)", async () => {
    const { agent, request } = setup(
      recordedAnthropic(recorded("model-not-found")),
    );

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(false);
    expect(outcome).not.toHaveProperty("reason");
  });

  it("fails when the model refuses", async () => {
    const { agent, request } = setup(
      recordedAnthropic([asRefusal(finalAnswer)]),
    );

    const outcome = await agent.run(request);

    expect(outcome).toMatchObject({
      ok: false,
      error: "The AI model refused the request.",
    });
  });

  it("fails when the model keeps asking for tools until the turn limit", async () => {
    const anthropic = recordedAnthropic([toolCall, toolCall, toolCall]);
    const { agent, request } = setup(anthropic, { maxRequests: 3 });

    const outcome = await agent.run(request);

    expect(outcome).toMatchObject({
      ok: false,
      error: "The AI run reached its limit of 3 requests.",
    });
    expect(anthropic.requests).toHaveLength(3);
    expect(
      outcome.steps.filter((step) => step.kind === "TOOL_CALL"),
    ).toHaveLength(3);
  });

  it("fails when the run passes its deadline", async () => {
    const { agent, request } = setup(silentAnthropic(), { deadlineMs: 20 });

    const outcome = await agent.run(request);

    expect(outcome).toMatchObject({
      ok: false,
      error: "The AI run timed out after 20 ms.",
    });
  });
});

describe("F23 / US-018 AI cost limits set by the PM on 2026-12-04", () => {
  it("uses the limits of the task: 1,024 or 2,048 output tokens, 30,000 input tokens, 6 requests, US$ 0.03 per run", () => {
    expect(AI_MAX_TOKENS).toEqual({ classification: 1024, extraction: 2048 });
    expect(AI_MAX_INPUT_TOKENS).toBe(30_000);
    expect(AI_MAX_RUN_COST_MICRO_USD).toBe(30_000);
  });

  it("counts the input of each request before sending it", async () => {
    const anthropic = recordedAnthropic([toolCall, finalAnswer]);
    const { agent, request } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(true);
    expect(anthropic.counts).toHaveLength(2);
    expect(anthropic.counts[1]).toMatchObject({
      model: "claude-haiku-5-5",
      system: "Triage system prompt.",
      messages: anthropic.requests[1]?.messages,
    });
  });

  it("accepts a request of exactly 30,000 input tokens", async () => {
    const anthropic = recordedAnthropic([finalAnswer], {
      inputTokens: 30_000,
    });
    const { agent, request } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(true);
  });

  it("fails without calling the model when a request would pass 30,000 input tokens", async () => {
    const anthropic = recordedAnthropic([finalAnswer], {
      inputTokens: 30_001,
    });
    const { agent, request } = setup(anthropic);

    const outcome = await agent.run(request);

    expect(outcome).toMatchObject({
      ok: false,
      error:
        "The AI request would use 30001 input tokens, above the limit of 30000.",
      usage: { inputTokens: 0, outputTokens: 0, estimatedCostMicroUsd: 0 },
    });
    expect(anthropic.requests).toHaveLength(0);
  });

  it("stops the run when its estimated cost passes the limit", async () => {
    const anthropic = recordedAnthropic([toolCall, finalAnswer]);
    const { agent, request } = setup(anthropic, { maxRunCostMicroUsd: 1 });

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatch(
      /^The AI run passed its cost limit of US\$ 0\.000001 \(estimated US\$ 0\.\d{6}\)\.$/,
    );
    expect(anthropic.requests).toHaveLength(1);
    expect(outcome.usage.estimatedCostMicroUsd).toBeGreaterThan(1);
  });

  it("does not run when the environment budget is used up", async () => {
    const anthropic = recordedAnthropic([toolCall, finalAnswer]);
    const { agent, request } = setup(anthropic, {
      budget: {
        limitMicroUsd: 1_000_000,
        spentMicroUsd: () => Promise.resolve(1_000_000),
      },
    });

    const outcome = await agent.run(request);

    expect(outcome).toMatchObject({
      ok: false,
      error: AI_BUDGET_REACHED,
      steps: [],
      usage: { inputTokens: 0, outputTokens: 0, estimatedCostMicroUsd: 0 },
    });
    expect(AI_BUDGET_REACHED).toBe("Limite de gasto de IA atingido");
    expect(anthropic.requests).toHaveLength(0);
    expect(anthropic.counts).toHaveLength(0);
  });

  it("runs while the environment budget has room", async () => {
    const anthropic = recordedAnthropic([toolCall, finalAnswer]);
    const { agent, request } = setup(anthropic, {
      budget: {
        limitMicroUsd: 1_000_000,
        spentMicroUsd: () => Promise.resolve(999_999),
      },
    });

    const outcome = await agent.run(request);

    expect(outcome.ok).toBe(true);
  });
});
