import { describe, expect, it } from "vitest";

import {
  HISTORY_START_MONTH,
  currentMonth,
  isMonth,
  monthOf,
  monthRange,
  monthSource,
  monthsBetween,
} from "./dashboard.month.js";

describe("F15 / US-015 dashboard month in Recife time", () => {
  it.each(["2025-01", "2026-10", "2026-12", "2027-01"])(
    "accepts the month %s",
    (value) => {
      expect(isMonth(value)).toBe(true);
    },
  );

  it.each([
    "2026-13",
    "2026-00",
    "2026-1",
    "10/2026",
    "2026-10-01",
    "",
    "abcd-ef",
  ])("rejects %j", (value) => {
    expect(isMonth(value)).toBe(false);
  });

  it("starts the history in January 2025", () => {
    expect(HISTORY_START_MONTH).toBe("2025-01");
  });

  it("bounds a month from the first day 00:00 to the next first day 00:00 in Recife", () => {
    expect(monthRange("2026-11")).toEqual({
      from: new Date("2026-11-01T03:00:00.000Z"),
      to: new Date("2026-12-01T03:00:00.000Z"),
    });
  });

  it("bounds December up to January of the next year", () => {
    expect(monthRange("2026-12")).toEqual({
      from: new Date("2026-12-01T03:00:00.000Z"),
      to: new Date("2027-01-01T03:00:00.000Z"),
    });
  });

  it("bounds February of a leap year", () => {
    expect(monthRange("2028-02").to).toEqual(
      new Date("2028-03-01T03:00:00.000Z"),
    );
  });

  it("keeps the Recife month while UTC is already in the next year", () => {
    // 2027-01-01 01:00 UTC is 2026-12-31 22:00 in Recife.
    expect(currentMonth(new Date("2027-01-01T01:00:00.000Z"))).toBe("2026-12");
  });

  it("switches to the next month at the first day 00:00 in Recife", () => {
    expect(currentMonth(new Date("2027-01-01T03:00:00.000Z"))).toBe("2027-01");
  });

  it("places an issue at 23:30 Recife on the last day in its Recife month", () => {
    // 2026-08-31 23:30 in Recife is 2026-09-01 02:30 UTC.
    expect(monthOf(new Date("2026-09-01T02:30:00.000Z"))).toBe("2026-08");
    expect(monthOf(new Date("2026-09-01T03:00:00.000Z"))).toBe("2026-09");
  });

  it("lists the months of a range, both ends included", () => {
    expect(monthsBetween("2026-08", "2026-11")).toEqual([
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
  });

  it("lists a range that crosses the year", () => {
    expect(monthsBetween("2025-11", "2026-02")).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
  });

  it("lists a single month", () => {
    expect(monthsBetween("2026-10", "2026-10")).toEqual(["2026-10"]);
  });

  it("lists 24 months from January 2025 to December 2026", () => {
    const months = monthsBetween(HISTORY_START_MONTH, "2026-12");
    expect(months).toHaveLength(24);
    expect(months[0]).toBe("2025-01");
    expect(months.at(-1)).toBe("2026-12");
  });

  it.each([
    ["2025-01", "SPREADSHEET"],
    ["2026-09", "SPREADSHEET"],
    ["2026-10", "ERP"],
    ["2026-12", "ERP"],
  ] as const)("gives %s the source %s (RN-17)", (month, source) => {
    expect(monthSource(month)).toBe(source);
  });
});
