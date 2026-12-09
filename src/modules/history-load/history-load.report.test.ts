import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { reasonLabel } from "./history-load.reasons.js";
import { sortProblems } from "./history-load.report.js";

// F12 (US-012, task #32): the report translates every reason the load can
// record and orders the problems for the administrator.

/** The reason codes of the load, read from `IssueReason` itself. */
function loadReasonCodes(): string[] {
  const source = readFileSync(
    new URL("./history-load.types.ts", import.meta.url),
    "utf8",
  );
  const union = /export type IssueReason =([^;]+);/.exec(source)?.[1] ?? "";
  return [...union.matchAll(/"([a-z_]+)"/g)].map(([, code]) => code ?? "");
}

describe("reasonLabel translates every reason code", () => {
  it("finds the reason codes of the load", () => {
    expect(loadReasonCodes().length).toBeGreaterThanOrEqual(24);
  });

  it.each(loadReasonCodes())("has a Portuguese label for %s", (code) => {
    const label = reasonLabel(code);
    expect(label.trim()).not.toBe("");
    expect(label).not.toBe(code);
  });

  it.each([
    ["exact_duplicate", "Linha repetida"],
    ["customer_by_name", "Cliente identificado pelo nome"],
    ["unreadable_value", "Valor ilegível"],
  ])("labels %s as %s", (code, label) => {
    expect(reasonLabel(code)).toBe(label);
  });

  it("shows an unknown code as itself instead of failing", () => {
    expect(reasonLabel("retired_code")).toBe("retired_code");
  });
});

describe("sortProblems orders the problems of a file", () => {
  it("puts pending first, then discarded, then corrected, the most frequent first", () => {
    const sorted = sortProblems([
      { treatment: "CORRECTED", reason: "customer_by_name", count: 9 },
      { treatment: "DISCARDED", reason: "blank_row", count: 1 },
      { treatment: "PENDING", reason: "customer_not_in_erp", count: 2 },
      { treatment: "DISCARDED", reason: "exact_duplicate", count: 4 },
    ]);

    expect(sorted.map((problem) => problem.reason)).toEqual([
      "customer_not_in_erp",
      "exact_duplicate",
      "blank_row",
      "customer_by_name",
    ]);
    expect(sorted[1]).toEqual({
      treatment: "DISCARDED",
      reason: "exact_duplicate",
      reasonLabel: "Linha repetida",
      count: 4,
    });
  });
});
