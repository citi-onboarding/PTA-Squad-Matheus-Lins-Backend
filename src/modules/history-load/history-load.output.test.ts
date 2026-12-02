import { describe, expect, it } from "vitest";

import { formatOutcome } from "./history-load.output.js";

describe("F11 / US-011 history load command output", () => {
  it("prints one line of counts per file, and nothing else", () => {
    expect(
      formatOutcome({
        status: "completed",
        results: [
          {
            entity: "legacy-customers",
            counts: { read: 139, loaded: 125, discarded: 13, pending: 1 },
          },
          {
            entity: "legacy-receivables",
            counts: { read: 8313, loaded: 7949, discarded: 340, pending: 24 },
          },
        ],
      }),
    ).toEqual([
      "legacy-customers: read 139, loaded 125, discarded 13, pending 1",
      "legacy-receivables: read 8313, loaded 7949, discarded 340, pending 24",
    ]);
  });

  it("prints a rejected file with its run and message", () => {
    expect(
      formatOutcome({
        status: "failed",
        entity: "legacy-receivables",
        error: "titulos.csv is missing",
      }),
    ).toEqual(["legacy-receivables: FAILURE — titulos.csv is missing"]);
  });

  it("prints which ERP sync must succeed first", () => {
    expect(
      formatOutcome({
        status: "erp-sync-required",
        missing: ["customers", "receivables"],
      }),
    ).toEqual([
      "stopped: a successful ERP sync of customers and receivables is required first",
    ]);
  });

  it("prints that an ERP sync is running", () => {
    expect(formatOutcome({ status: "erp-sync-running" })).toEqual([
      "stopped: an ERP sync is running; run the history load after it ends",
    ]);
  });
});
