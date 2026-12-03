import { describe, expect, it } from "vitest";

import { formatOutcome, runHistoryLoad } from "./history-load.output.js";
import type { HistoryLoadOutcome } from "./history-load.service.js";

const ROW_LINE =
  "894007;C0021;40480;1/3;2358,78;02/01/2025;01/02/2025;30/01/2025;pago";

const serviceReturning = (outcome: HistoryLoadOutcome) => ({
  run: () => Promise.resolve(outcome),
});

describe("F11 / US-011 history load command", () => {
  it("prints the counts and exits with 0 when the load completes", async () => {
    await expect(
      runHistoryLoad(
        serviceReturning({
          status: "completed",
          results: [
            {
              entity: "legacy-customers",
              counts: { read: 1, loaded: 1, discarded: 0, pending: 0 },
            },
          ],
        }),
      ),
    ).resolves.toEqual({
      lines: ["legacy-customers: read 1, loaded 1, discarded 0, pending 0"],
      exitCode: 0,
    });
  });

  const stops: [string, HistoryLoadOutcome, string][] = [
    [
      "a rejected file",
      {
        status: "failed",
        entity: "legacy-receivables",
        error: "titulos.csv is missing",
      },
      "legacy-receivables: FAILURE — titulos.csv is missing",
    ],
    [
      "a missing ERP sync",
      { status: "erp-sync-required", missing: ["receivables"] },
      "stopped: a successful ERP sync of receivables is required first",
    ],
    [
      "a running ERP sync",
      { status: "erp-sync-running" },
      "stopped: an ERP sync is running; run the history load after it ends",
    ],
  ];

  it.each(stops)(
    "prints the reason and exits with 1 for %s",
    async (_case, outcome, line) => {
      await expect(runHistoryLoad(serviceReturning(outcome))).resolves.toEqual({
        lines: [line],
        exitCode: 1,
      });
    },
  );

  it("prints only a generic line for an unexpected error, never its details (RN-16)", async () => {
    const service = {
      run: () =>
        Promise.reject(
          new Error(
            `Invalid prisma.receivable.createMany() invocation: { legacyRowText: "${ROW_LINE}" }`,
          ),
        ),
    };

    const result = await runHistoryLoad(service);

    expect(result).toEqual({ lines: ["history load failed"], exitCode: 1 });
    const printed = result.lines.join("\n");
    expect(printed).not.toContain("prisma");
    for (const value of ROW_LINE.split(";")) {
      expect(printed).not.toContain(value);
    }
  });
});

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

  it("prints the sales total of the orders in reais, cancelled lines already left out (RN-13)", () => {
    expect(
      formatOutcome({
        status: "completed",
        results: [
          {
            entity: "legacy-orders",
            counts: { read: 15359, loaded: 15328, discarded: 5, pending: 26 },
            salesTotalCents: 123_456_789,
          },
          {
            entity: "legacy-orders",
            counts: { read: 1, loaded: 1, discarded: 0, pending: 0 },
            salesTotalCents: 5,
          },
        ],
      }),
    ).toEqual([
      "legacy-orders: read 15359, loaded 15328, discarded 5, pending 26, sales R$ 1.234.567,89",
      "legacy-orders: read 1, loaded 1, discarded 0, pending 0, sales R$ 0,05",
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

  it("lists three missing ERP syncs as a sentence", () => {
    expect(
      formatOutcome({
        status: "erp-sync-required",
        missing: ["customers", "products", "receivables"],
      }),
    ).toEqual([
      "stopped: a successful ERP sync of customers, products, and receivables is required first",
    ]);
  });

  it("prints that an ERP sync is running", () => {
    expect(formatOutcome({ status: "erp-sync-running" })).toEqual([
      "stopped: an ERP sync is running; run the history load after it ends",
    ]);
  });
});
