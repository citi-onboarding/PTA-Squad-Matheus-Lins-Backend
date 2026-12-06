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
  "customer-query" | "instruction-note" | "unreadable" | "model-not-found";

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
  /** Parsed JSON bodies of the requests the SDK sent, in order. */
  requests: Record<string, unknown>[];
  /** Raw request header values, to check what was sent. */
  headers: Headers[];
}

/** Answers each request with the next recorded response, in order. */
export function recordedAnthropic(
  responses: RecordedResponse[],
): RecordedAnthropic {
  const queue = [...responses];
  const requests: Record<string, unknown>[] = [];
  const headers: Headers[] = [];
  const fakeFetch: typeof fetch = (_input, init) => {
    requests.push(JSON.parse(bodyOf(init)) as Record<string, unknown>);
    headers.push(new Headers(init?.headers));
    const next = queue.shift();
    if (!next)
      return Promise.reject(
        new Error("No recorded response left for this test"),
      );
    return Promise.resolve(
      new Response(JSON.stringify(next.body), {
        status: next.status,
        headers: { "content-type": "application/json" },
      }),
    );
  };
  return { fetch: fakeFetch, requests, headers };
}

/** Never answers until the request is aborted, to test the deadline. */
export function silentAnthropic(): RecordedAnthropic {
  const requests: Record<string, unknown>[] = [];
  const fakeFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      requests.push(JSON.parse(bodyOf(init)) as Record<string, unknown>);
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    });
  return { fetch: fakeFetch, requests, headers: [] };
}
