import { describe, expect, it, vi } from "vitest";

import type { Database } from "../../shared/database/create-database.js";
import {
  SAMPLE_MODEL_VERSION,
  assertSampleAllowed,
  buildSampleChurnRisks,
  seedChurnSample,
} from "./churn-risk-sample.js";
import type { SampleCustomer } from "./churn-risk-sample.js";

const NOW = new Date("2026-12-04T15:00:00.000Z");
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const active = (count: number): SampleCustomer[] =>
  Array.from({ length: count }, (_, index) => ({
    code: `C-${index}`,
    status: "ACTIVE",
  }));

const latestOf = (risks: ReturnType<typeof buildSampleChurnRisks>) => {
  const latest = new Map<string, (typeof risks)[number]>();
  for (const risk of risks) {
    const current = latest.get(risk.customerCode);
    if (!current || risk.calculatedAt > current.calculatedAt)
      latest.set(risk.customerCode, risk);
  }
  return [...latest.values()];
};

describe("F27 local sample churn data guard", () => {
  it("refuses production", () => {
    expect(() => {
      assertSampleAllowed("production");
    }).toThrow(/production/i);
  });

  it.each(["development", "test", undefined])("allows %s", (nodeEnv) => {
    expect(() => {
      assertSampleAllowed(nodeEnv);
    }).not.toThrow();
  });

  it("stops in production before touching the database", async () => {
    const touched = vi.fn();
    const database = new Proxy(
      {},
      {
        get: (_target, property) => {
          touched(property);
          return touched;
        },
      },
    ) as unknown as Database;

    await expect(
      seedChurnSample(database, { nodeEnv: "production", now: NOW }),
    ).rejects.toThrow(/production/i);
    expect(touched).not.toHaveBeenCalled();
  });
});

describe("F27 local sample churn data", () => {
  it("writes two results one week apart for every ACTIVE customer only", () => {
    const risks = buildSampleChurnRisks(
      [
        ...active(3),
        { code: "C-BLOCKED", status: "BLOCKED" },
        { code: "C-INACTIVE", status: "INACTIVE" },
      ],
      NOW,
    );

    expect(risks).toHaveLength(6);
    for (const code of ["C-0", "C-1", "C-2"]) {
      const times = risks
        .filter((risk) => risk.customerCode === code)
        .map((risk) => risk.calculatedAt.getTime())
        .sort((a, b) => a - b);
      expect(times).toEqual([times[0], (times[0] ?? 0) + WEEK_MS]);
    }
    expect(risks.map((risk) => risk.customerCode)).not.toContain("C-BLOCKED");
    expect(risks.map((risk) => risk.customerCode)).not.toContain("C-INACTIVE");
  });

  it("includes every band among the latest results", () => {
    const bands = new Set(
      latestOf(buildSampleChurnRisks(active(3), NOW)).map((risk) => risk.band),
    );
    expect(bands).toEqual(new Set(["HIGH", "MEDIUM", "LOW"]));
  });

  it("keeps every result valid for the database and marked as sample", () => {
    for (const risk of buildSampleChurnRisks(active(12), NOW)) {
      expect(risk.probability).toBeGreaterThanOrEqual(0);
      expect(risk.probability).toBeLessThanOrEqual(1);
      expect(risk.mainReason.trim()).not.toBe("");
      expect(risk.modelVersion).toBe(SAMPLE_MODEL_VERSION);
      expect(risk.calculatedAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
  });

  it("matches each probability to its band", () => {
    for (const risk of buildSampleChurnRisks(active(12), NOW)) {
      if (risk.band === "HIGH")
        expect(risk.probability).toBeGreaterThanOrEqual(0.7);
      if (risk.band === "MEDIUM") {
        expect(risk.probability).toBeGreaterThanOrEqual(0.4);
        expect(risk.probability).toBeLessThan(0.7);
      }
      if (risk.band === "LOW") expect(risk.probability).toBeLessThan(0.4);
    }
  });

  it("produces the same results for a later run in the same week", () => {
    const later = new Date("2026-12-05T20:00:00.000Z");
    expect(buildSampleChurnRisks(active(5), later)).toEqual(
      buildSampleChurnRisks(active(5), NOW),
    );
  });
});
