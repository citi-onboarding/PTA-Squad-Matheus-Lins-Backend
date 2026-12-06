import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  dueAt,
  evaluationTime,
  receivables,
} from "../../tests/support/customer-fixtures.js";
import { daysOverdue, overdueReceivableFilter } from "./customer-credit.js";

interface Receivable {
  number: number;
  installment: string;
  amountCents: number;
  dueAt: Date;
  status: "OPEN" | "OVERDUE" | "PAID";
}

interface Credit {
  creditLimitCents: number;
  openAmountCents: number;
  overdueAmountCents: number;
  availableLimitCents: number;
  overdueReceivables: (Omit<Receivable, "status"> & { daysOverdue: number })[];
}

// The Red phase can reach the behavior assertions before the module exists.
const modulePath = "./customer-credit.js";
const creditModule: {
  calculateCustomerCredit?: (
    limit: number,
    titles: readonly Receivable[],
    now: Date,
  ) => Credit;
} = existsSync(new URL("./customer-credit.ts", import.meta.url))
  ? ((await import(modulePath)) as typeof creditModule)
  : {};

const calculate = creditModule.calculateCustomerCredit;
const { open, overdue, paid } = receivables;

describe("F04 / US-004 / RN-01 / RN-13 customer credit", () => {
  it("subtracts each unpaid bucket once and returns 250000 cents", () => {
    expect(
      calculate?.(1_000_000, [open, overdue], evaluationTime()),
    ).toMatchObject({
      creditLimitCents: 1_000_000,
      openAmountCents: 500_000,
      overdueAmountCents: 250_000,
      availableLimitCents: 250_000,
    });
  });

  it("excludes paid titles from all totals and the overdue list", () => {
    const result = calculate?.(
      1_000_000,
      [open, overdue, paid],
      evaluationTime(),
    );
    expect(result).toMatchObject({
      openAmountCents: 500_000,
      overdueAmountCents: 250_000,
      availableLimitCents: 250_000,
      overdueReceivables: [{ number: overdue.number }],
    });
    expect(result?.overdueReceivables).toHaveLength(1);
  });

  it.each([[], [paid]].map((titles) => ({ titles })))(
    "returns full credit with no unpaid debt ($titles.length stored titles)",
    ({ titles }) => {
      expect(calculate?.(1_000_000, titles, evaluationTime())).toEqual({
        creditLimitCents: 1_000_000,
        openAmountCents: 0,
        overdueAmountCents: 0,
        availableLimitCents: 1_000_000,
        overdueReceivables: [],
      });
    },
  );

  it("retains negative availability", () => {
    expect(
      calculate?.(500_000, [open, overdue], evaluationTime())
        ?.availableLimitCents,
    ).toBe(-250_000);
  });

  it("retains the original due instant and counts ten Recife civil days", () => {
    expect(
      calculate?.(1_000_000, [overdue], evaluationTime())?.overdueReceivables,
    ).toEqual([
      {
        number: 9001,
        installment: "1/2",
        amountCents: 250_000,
        dueAt,
        daysOverdue: 10,
      },
    ]);
  });

  it.each([
    ["2026-11-20T03:00:00.000Z", 0],
    ["2026-11-21T02:59:59.000Z", 0],
    ["2026-11-21T03:00:00.000Z", 1],
  ])("counts Recife dates at %s", (instant, days) => {
    expect(
      calculate?.(1_000_000, [overdue], new Date(instant))
        ?.overdueReceivables[0]?.daysOverdue,
    ).toBe(days);
  });

  it("keeps synchronized statuses when dates disagree", () => {
    expect(
      calculate?.(
        1_000_000,
        [
          { ...open, dueAt },
          { ...overdue, dueAt: open.dueAt },
        ],
        evaluationTime(),
      ),
    ).toMatchObject({
      openAmountCents: 500_000,
      overdueAmountCents: 250_000,
      overdueReceivables: [{ number: overdue.number, daysOverdue: 0 }],
    });
  });

  it("orders overdue titles by due instant and then number", () => {
    const earlier = {
      ...overdue,
      number: 9005,
      dueAt: new Date("2026-11-19T03:00:00.000Z"),
    };
    const tied = { ...overdue, number: 9004 };
    const result = calculate?.(
      1_000_000,
      [tied, overdue, earlier],
      evaluationTime(),
    );
    expect(result?.overdueReceivables.map(({ number }) => number)).toEqual([
      9005, 9001, 9004,
    ]);
  });
});

describe("F14 / US-014 / ADR 0008 shared overdue rule", () => {
  it("narrows the credit rule to overdue ERP receivables", () => {
    expect(overdueReceivableFilter).toEqual({
      source: "ERP",
      status: "OVERDUE",
    });
  });

  it.each([
    ["2026-11-10T03:00:00.000Z", "2026-11-20T15:00:00.000Z", 10],
    ["2026-11-20T03:00:00.000Z", "2026-11-21T02:59:59.000Z", 0],
    ["2026-11-20T03:00:00.000Z", "2026-11-21T03:00:00.000Z", 1],
    ["2026-11-25T03:00:00.000Z", "2026-11-20T15:00:00.000Z", 0],
  ])("counts Recife civil days from %s to %s", (due, now, days) => {
    expect(daysOverdue(new Date(due), new Date(now))).toBe(days);
  });
});
