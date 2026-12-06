import { describe, expect, it } from "vitest";

import { estimateCostMicroUsd } from "./ai-pricing.js";

const none = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

describe("F23 / US-023 estimated cost of an AI run", () => {
  it("prices 12,000 input and 800 output tokens on Haiku 5.5 at 1,600 micro-dollars", () => {
    expect(
      estimateCostMicroUsd("claude-haiku-5-5", {
        ...none,
        input: 12_000,
        output: 800,
      }),
    ).toBe(1_600);
  });

  it("prices cache writes at 1.25 times and cache reads at 0.1 times the input price", () => {
    // 4 × 0.1 + 3,547 × 0.125 + 1,000 × 0.01 + 138 × 0.5 = 522.775
    expect(
      estimateCostMicroUsd("claude-haiku-5-5", {
        input: 4,
        cacheWrite: 3_547,
        cacheRead: 1_000,
        output: 138,
      }),
    ).toBe(523);
  });

  it("uses the Sonnet 5.5 prices when that model is configured", () => {
    expect(
      estimateCostMicroUsd("claude-sonnet-5-5", {
        ...none,
        input: 1_000,
        output: 100,
      }),
    ).toBe(3_000);
  });

  it("rounds a fraction of a micro-dollar up", () => {
    expect(
      estimateCostMicroUsd("claude-haiku-5-5", { ...none, input: 1 }),
    ).toBe(1);
    expect(estimateCostMicroUsd("claude-haiku-5-5", none)).toBe(0);
  });
});
