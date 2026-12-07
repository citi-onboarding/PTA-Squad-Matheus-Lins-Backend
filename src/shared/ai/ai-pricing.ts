import type { AiModel } from "./ai-agent.js";

/** US$ per million tokens for prompts up to 100K tokens (ADR 0014). */
export const AI_PRICES: Record<AiModel, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
};

export interface TokenCounts {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

/**
 * Estimated cost in whole micro-dollars, rounded up: cache writes cost 1.25
 * times and cache reads 0.1 times the input price.
 */
export function estimateCostMicroUsd(
  model: AiModel,
  tokens: TokenCounts,
): number {
  // US$ per million tokens equals micro-dollars per token.
  const { input, output } = AI_PRICES[model];
  const cost =
    tokens.input * input +
    tokens.cacheWrite * input * 1.25 +
    tokens.cacheRead * input * 0.1 +
    tokens.output * output;
  // Rounded to 6 decimals first so float noise (e.g. 1600.0000000002) never adds a micro-dollar.
  return Math.ceil(Number(cost.toFixed(6)));
}
