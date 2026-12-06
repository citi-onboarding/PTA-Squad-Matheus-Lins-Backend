import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

import { estimateCostMicroUsd } from "./ai-pricing.js";
import type { TokenCounts } from "./ai-pricing.js";

/** Models the portal may use, priced in `ai-pricing.ts` (ADR 0013). */
export const AI_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"] as const;
export type AiModel = (typeof AI_MODELS)[number];
/** The model when ANTHROPIC_MODEL is not set (ADR 0013). */
export const DEFAULT_AI_MODEL: AiModel = "claude-haiku-5-5";

/** A tool the model may call; nothing else is offered or run (RN-19). */
export interface AiTool {
  name: string;
  description: string;
  input: z.ZodType;
  run(input: unknown): Promise<unknown>;
}

/** Declares a tool whose handler receives its validated input. */
export function defineAiTool<S extends z.ZodType>(tool: {
  name: string;
  description: string;
  input: S;
  run(input: z.infer<S>): Promise<unknown>;
}): AiTool {
  return {
    name: tool.name,
    description: tool.description,
    input: tool.input,
    run: (input) => tool.run(input as z.infer<S>),
  };
}

export type AiStepKind = "READ" | "TOOL_CALL" | "TOOL_REFUSED";

export interface AiStep {
  kind: AiStepKind;
  tool: string | null;
  inputSummary: string;
  outputSummary: string;
  at: Date;
}

export interface AiUsage {
  /** Uncached, cache-write, and cache-read input tokens together. */
  inputTokens: number;
  outputTokens: number;
  estimatedCostMicroUsd: number;
}

export interface AiRunRequest<A> {
  system: string;
  instruction: string;
  document: { fileName: string; content: Buffer };
  tools: AiTool[];
  answer: z.ZodType<A>;
}

export type AiRunOutcome<A> = {
  model: AiModel;
  steps: AiStep[];
  usage: AiUsage;
} & ({ ok: true; answer: A } | { ok: false; error: string });

export interface AiAgentDependencies {
  /** Unset means the AI is not configured: runs fail without a request. */
  apiKey: string | undefined;
  model: AiModel;
  fetch: typeof fetch;
  now?: () => Date;
  /** Whole-run deadline in milliseconds (default 55,000). */
  deadlineMs?: number;
  /** Model requests per run, the validation retry included (default 6). */
  maxRequests?: number;
}

export interface AiAgent {
  readonly model: AiModel;
  run<A>(request: AiRunRequest<A>): Promise<AiRunOutcome<A>>;
}

/** The definition sent to the model: the input JSON Schema without `$schema`. */
export function anthropicToolOf(
  tool: Pick<AiTool, "name" | "description" | "input">,
): Anthropic.Tool {
  const inputSchema = Object.fromEntries(
    Object.entries(tool.input.toJSONSchema()).filter(
      ([key]) => key !== "$schema",
    ),
  );
  return {
    name: tool.name,
    description: tool.description,
    input_schema: inputSchema as Anthropic.Tool.InputSchema,
  };
}

const SUMMARY_LIMIT = 500;
const MAX_TOKENS = 4_000;

/** Short text of a tool input or output for a step record (design D9). */
function summarize(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > SUMMARY_LIMIT
    ? `${text.slice(0, SUMMARY_LIMIT - 1)}…`
    : text;
}

function issuesOf(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "answer"}: ${issue.message}`)
    .join("; ");
}

/** Parses and validates the final text; the error says what was wrong. */
function readAnswer<A>(
  message: Anthropic.Message,
  schema: z.ZodType<A>,
): { ok: true; answer: A } | { ok: false; issues: string } {
  const text = message.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, issues: "the answer is not JSON" };
  }
  const result = schema.safeParse(parsed);
  return result.success
    ? { ok: true, answer: result.data }
    : { ok: false, issues: issuesOf(result.error) };
}

class RunFailure extends Error {}

/** The first user turn: the PDF once, then the instruction (design D3). */
function documentMessage<A>(request: AiRunRequest<A>): Anthropic.MessageParam {
  return {
    role: "user",
    content: [
      {
        type: "document",
        source: {
          type: "base64",
          media_type: "application/pdf",
          data: request.document.content.toString("base64"),
        },
      },
      { type: "text", text: request.instruction },
    ],
  };
}

function addUsage(tokens: TokenCounts, usage: Anthropic.Usage): void {
  tokens.input += usage.input_tokens;
  tokens.cacheWrite += usage.cache_creation_input_tokens ?? 0;
  tokens.cacheRead += usage.cache_read_input_tokens ?? 0;
  tokens.output += usage.output_tokens;
}

/**
 * Runs one requested tool: a name outside the list is refused (RN-19), an
 * input outside its schema or a failing handler answers an error.
 */
async function executeTool(
  tool: AiTool | undefined,
  block: Anthropic.ToolUseBlock,
): Promise<{
  step: Omit<AiStep, "at">;
  result: Anthropic.ToolResultBlockParam;
}> {
  let output: string;
  let isError = true;
  if (!tool) output = `The tool ${block.name} is not allowed.`;
  else {
    const input = tool.input.safeParse(block.input);
    if (!input.success) output = `Invalid input: ${issuesOf(input.error)}`;
    else {
      try {
        output = JSON.stringify(await tool.run(input.data));
        isError = false;
      } catch {
        output = "The tool failed.";
      }
    }
  }
  return {
    step: {
      kind: tool ? "TOOL_CALL" : "TOOL_REFUSED",
      tool: block.name,
      inputSummary: summarize(block.input),
      outputSummary: summarize(output),
    },
    result: {
      type: "tool_result",
      tool_use_id: block.id,
      content: output,
      ...(isError && { is_error: true }),
    },
  };
}

/** The only place the portal calls the Anthropic API (RN-14). */
export function createAiAgent(dependencies: AiAgentDependencies): AiAgent {
  const {
    apiKey,
    model,
    now = () => new Date(),
    deadlineMs = 55_000,
    maxRequests = 6,
  } = dependencies;

  /** A safe error text: never the key, never a stack trace. */
  function describe(error: unknown, signal: AbortSignal): string {
    if (signal.aborted || error instanceof Anthropic.APIUserAbortError)
      return `The AI run timed out after ${String(deadlineMs)} ms.`;
    let text: string;
    if (error instanceof RunFailure) text = error.message;
    else if (error instanceof Anthropic.APIConnectionError)
      text = "The Anthropic API could not be reached.";
    else if (error instanceof Anthropic.APIError) {
      const body = error.error as { error?: { type?: string } } | undefined;
      text = `Anthropic API error ${String(error.status)}: ${body?.error?.type ?? "unknown"}`;
    } else text = "The AI run failed unexpectedly.";
    return apiKey ? text.replaceAll(apiKey, "[redacted]") : text;
  }

  async function run<A>(request: AiRunRequest<A>): Promise<AiRunOutcome<A>> {
    const steps: AiStep[] = [];
    const tokens: TokenCounts = {
      input: 0,
      cacheWrite: 0,
      cacheRead: 0,
      output: 0,
    };
    const finish = (
      ending: { ok: true; answer: A } | { ok: false; error: string },
    ): AiRunOutcome<A> => ({
      ...ending,
      model,
      steps,
      usage: {
        inputTokens: tokens.input + tokens.cacheWrite + tokens.cacheRead,
        outputTokens: tokens.output,
        estimatedCostMicroUsd: estimateCostMicroUsd(model, tokens),
      },
    });
    if (!apiKey)
      return finish({
        ok: false,
        error: "The AI is not configured (ANTHROPIC_API_KEY is not set).",
      });

    const client = new Anthropic({
      apiKey,
      fetch: dependencies.fetch,
      maxRetries: 1,
      timeout: deadlineMs,
    });
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort();
    }, deadlineMs);
    const tools = new Map(request.tools.map((tool) => [tool.name, tool]));
    const params = {
      model,
      max_tokens: MAX_TOKENS,
      system: request.system,
      cache_control: { type: "ephemeral" },
      output_config: { effort: "low", format: zodOutputFormat(request.answer) },
      tools: request.tools.map(anthropicToolOf),
    } satisfies Omit<Anthropic.MessageCreateParamsNonStreaming, "messages">;
    const messages: Anthropic.MessageParam[] = [documentMessage(request)];
    steps.push({
      kind: "READ",
      tool: null,
      inputSummary: `${request.document.fileName} (${String(request.document.content.length)} bytes)`,
      outputSummary: "",
      at: now(),
    });

    try {
      let retried = false;
      for (let requests = 1; ; requests++) {
        if (requests > maxRequests)
          throw new RunFailure(
            `The AI run reached its limit of ${String(maxRequests)} requests.`,
          );
        const message = await client.messages.create(
          { ...params, messages },
          { signal: deadline.signal },
        );
        addUsage(tokens, message.usage);
        if (message.stop_reason === "refusal")
          throw new RunFailure("The AI model refused the request.");
        messages.push({ role: "assistant", content: message.content });

        if (message.stop_reason === "tool_use") {
          // Every result goes back in one user turn, in the order requested.
          const results: Anthropic.ToolResultBlockParam[] = [];
          for (const block of message.content) {
            if (block.type !== "tool_use") continue;
            const executed = await executeTool(tools.get(block.name), block);
            steps.push({ ...executed.step, at: now() });
            results.push(executed.result);
          }
          messages.push({ role: "user", content: results });
          continue;
        }

        const read = readAnswer(message, request.answer);
        if (read.ok) return finish({ ok: true, answer: read.answer });
        if (retried) throw new RunFailure(`Invalid AI answer: ${read.issues}`);
        retried = true;
        messages.push({
          role: "user",
          content: `Your answer did not match the required format (${read.issues}). Answer again with only the JSON.`,
        });
      }
    } catch (error) {
      return finish({ ok: false, error: describe(error, deadline.signal) });
    } finally {
      clearTimeout(timer);
    }
  }

  return { model, run };
}
