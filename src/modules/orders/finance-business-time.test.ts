import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

const modulePath = "./finance-business-time.js";
interface FinanceBusinessTime {
  elapsedBusinessMilliseconds?: (forwardedAt: Date, now: Date) => number;
}

// Reach the behavior assertions in Red while the production module is absent.
const { elapsedBusinessMilliseconds }: FinanceBusinessTime = existsSync(
  new URL("./finance-business-time.ts", import.meta.url),
)
  ? ((await import(modulePath)) as FinanceBusinessTime)
  : {};

const DAY = 86_400_000;
const HOUR = 3_600_000;

describe("F17 / US-017 / RN-12 Recife business time", () => {
  it.each([
    [
      "just before the next weekday's forwarding time",
      "2026-12-08T14:59:59.999-03:00",
      DAY - 1,
    ],
    [
      "at the next weekday's forwarding time",
      "2026-12-08T15:00:00.000-03:00",
      DAY,
    ],
    [
      "just after the next weekday's forwarding time",
      "2026-12-08T15:00:00.001-03:00",
      DAY + 1,
    ],
  ])("counts time %s", (_label, now, expected) => {
    expect(
      elapsedBusinessMilliseconds?.(
        new Date("2026-12-07T15:00:00-03:00"),
        new Date(now),
      ),
    ).toBe(expected);
  });

  it.each([
    ["on Saturday", "2026-12-12T18:00:00-03:00", 9 * HOUR],
    ["on Sunday", "2026-12-13T18:00:00-03:00", 9 * HOUR],
    ["at Monday 15:00", "2026-12-14T15:00:00-03:00", DAY],
    ["after Monday 15:00", "2026-12-14T15:00:00.001-03:00", DAY + 1],
    ["on Wednesday morning", "2026-12-16T08:00:00-03:00", 3 * DAY - 7 * HOUR],
  ])("counts a Friday forward %s", (_label, now, expected) => {
    expect(
      elapsedBusinessMilliseconds?.(
        new Date("2026-12-11T15:00:00-03:00"),
        new Date(now),
      ),
    ).toBe(expected);
  });

  it.each([
    ["Saturday", "2026-12-12T09:00:00-03:00"],
    ["Sunday", "2026-12-13T23:00:00-03:00"],
  ])("starts a %s forward at Monday 00:00 in Recife", (_label, forwardedAt) => {
    const start = new Date(forwardedAt);
    expect(
      elapsedBusinessMilliseconds?.(
        start,
        new Date("2026-12-14T02:59:59.999Z"),
      ),
    ).toBe(0);
    expect(
      elapsedBusinessMilliseconds?.(
        start,
        new Date("2026-12-14T03:00:00.001Z"),
      ),
    ).toBe(1);
    expect(
      elapsedBusinessMilliseconds?.(
        start,
        new Date("2026-12-15T03:00:00.000Z"),
      ),
    ).toBe(DAY);
    expect(
      elapsedBusinessMilliseconds?.(
        start,
        new Date("2026-12-15T03:00:00.001Z"),
      ),
    ).toBe(DAY + 1);
  });

  it("uses Friday in Recife when the forwarding instant is already Saturday in UTC", () => {
    expect(
      elapsedBusinessMilliseconds?.(
        new Date("2026-12-12T02:00:00Z"),
        new Date("2026-12-15T02:00:00.001Z"),
      ),
    ).toBe(DAY + 1);
  });
});
