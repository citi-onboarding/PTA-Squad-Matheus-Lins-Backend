import { readFileSync } from "node:fs";

/**
 * Real Anthropic responses recorded by `scripts/record-ai-fixtures.ts` with
 * fictional PDFs (F23). Tests answer the SDK's HTTP calls with them; the SDK
 * and the adapter are never mocked.
 */
export interface RecordedResponse {
  status: number;
  body: Record<string, unknown>;
}

export type FixtureName =
  // F23: the adapter tests (F23 answer schema).
  | "customer-query"
  | "instruction-note"
  | "unreadable"
  | "model-not-found"
  // F18 #17: the triage answer schema with type and customer data.
  | "triage-order"
  | "triage-scanned-contract"
  | "triage-name-only"
  | "triage-other"
  | "triage-blank"
  | "triage-instruction-note"
  | "triage-corrupted"
  // F19 #18: the extraction of an order's lines.
  | "extraction-order-lines"
  // F20 #19: the reading of a contract's terms.
  | "extraction-contract-terms";

export function recorded(name: FixtureName): RecordedResponse[] {
  const file = new URL(`../fixtures/anthropic/${name}.json`, import.meta.url);
  const fixture = JSON.parse(readFileSync(file, "utf8")) as {
    responses: RecordedResponse[];
  };
  return fixture.responses;
}

type Block = Record<string, unknown>;

function contentOf(response: RecordedResponse): Block[] {
  return response.body.content as Block[];
}

function withContent(
  response: RecordedResponse,
  content: Block[],
  extra: Record<string, unknown> = {},
): RecordedResponse {
  return {
    status: response.status,
    body: { ...structuredClone(response.body), content, ...extra },
  };
}

/** Derived: the recorded tool call renamed to a tool outside the list. */
export function withToolRenamed(
  response: RecordedResponse,
  name: string,
): RecordedResponse {
  return withContent(
    response,
    contentOf(response).map((block) =>
      block.type === "tool_use" ? { ...block, name } : block,
    ),
  );
}

/** Derived: the recorded tool call repeated as a second parallel call. */
export function withParallelToolCall(
  response: RecordedResponse,
): RecordedResponse {
  const call = contentOf(response).find((block) => block.type === "tool_use");
  if (!call) throw new Error("The recorded response has no tool call");
  return withContent(response, [
    ...contentOf(response),
    { ...call, id: `${String(call.id)}_second` },
  ]);
}

/** Derived: the recorded final answer with its text replaced. */
export function withAnswerText(
  response: RecordedResponse,
  text: string,
): RecordedResponse {
  return withContent(response, [{ type: "text", text }]);
}

/** Derived: the recorded final answer turned into a refusal. */
export function asRefusal(response: RecordedResponse): RecordedResponse {
  return withContent(response, [], {
    stop_reason: "refusal",
    stop_details: { type: "refusal", category: null, explanation: null },
  });
}

function bodyOf(init: RequestInit | undefined): string {
  return typeof init?.body === "string" ? init.body : "{}";
}

export interface RecordedAnthropic {
  fetch: typeof fetch;
  /** Parsed JSON bodies of the message requests the SDK sent, in order. */
  requests: Record<string, unknown>[];
  /** Raw request header values, to check what was sent. */
  headers: Headers[];
  /** Parsed JSON bodies of the token-count requests, in order. */
  counts: Record<string, unknown>[];
}

export interface RecordedAnthropicOptions {
  /**
   * What `count_tokens` answers. By default, the input tokens the next
   * recorded response used, so the input cap sees the recorded size.
   */
  inputTokens?: number;
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

const isTokenCount = (input: Parameters<typeof fetch>[0]) =>
  urlOf(input).includes("/v1/messages/count_tokens");

function recordedInputTokens(response: RecordedResponse | undefined): number {
  const usage = response?.body.usage as Record<string, number> | undefined;
  return (
    (usage?.input_tokens ?? 0) +
    (usage?.cache_creation_input_tokens ?? 0) +
    (usage?.cache_read_input_tokens ?? 0)
  );
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Answers each message request with the next recorded response, in order.
 * Token counts (free, no model call) answer without using a recorded response.
 */
export function recordedAnthropic(
  responses: RecordedResponse[],
  options: RecordedAnthropicOptions = {},
): RecordedAnthropic {
  const queue = [...responses];
  const requests: Record<string, unknown>[] = [];
  const headers: Headers[] = [];
  const counts: Record<string, unknown>[] = [];
  const fakeFetch: typeof fetch = (input, init) => {
    if (isTokenCount(input)) {
      counts.push(JSON.parse(bodyOf(init)) as Record<string, unknown>);
      return Promise.resolve(
        jsonResponse(200, {
          input_tokens: options.inputTokens ?? recordedInputTokens(queue[0]),
        }),
      );
    }
    requests.push(JSON.parse(bodyOf(init)) as Record<string, unknown>);
    headers.push(new Headers(init?.headers));
    const next = queue.shift();
    if (!next)
      return Promise.reject(
        new Error("No recorded response left for this test"),
      );
    return Promise.resolve(jsonResponse(next.status, next.body));
  };
  return { fetch: fakeFetch, requests, headers, counts };
}

/** Never answers until the request is aborted, to test the deadline. */
export function silentAnthropic(): RecordedAnthropic {
  const requests: Record<string, unknown>[] = [];
  const fakeFetch: typeof fetch = (input, init) =>
    isTokenCount(input)
      ? Promise.resolve(jsonResponse(200, { input_tokens: 1_000 }))
      : new Promise((_resolve, reject) => {
          requests.push(JSON.parse(bodyOf(init)) as Record<string, unknown>);
          init?.signal?.addEventListener("abort", () => {
            reject(
              new DOMException("The operation was aborted.", "AbortError"),
            );
          });
        });
  return { fetch: fakeFetch, requests, headers: [], counts: [] };
}
