import { describe, expect, it } from "vitest";

import { isCalendarDate, resolveWeek } from "./dashboard.week.js";

const AT = new Date("2026-12-04T15:00:00.000Z");

describe("F13 / US-013 dashboard week in Recife time", () => {
  it.each(["2026-11-30", "2026-12-03", "2026-12-06"])(
    "selects the Monday-to-Sunday week of %s",
    (week) => {
      const { current } = resolveWeek(week, AT);
      expect(current.weekStart).toBe("2026-11-30");
      expect(current.weekEnd).toBe("2026-12-06");
    },
  );

  it("bounds the week from Monday 00:00 to the next Monday 00:00 in Recife", () => {
    const { current } = resolveWeek("2026-12-03", AT);
    expect(current.from).toEqual(new Date("2026-11-30T03:00:00.000Z"));
    expect(current.to).toEqual(new Date("2026-12-07T03:00:00.000Z"));
  });

  it("returns the previous week", () => {
    const { previous } = resolveWeek("2026-12-03", AT);
    expect(previous).toEqual({
      weekStart: "2026-11-23",
      weekEnd: "2026-11-29",
      from: new Date("2026-11-23T03:00:00.000Z"),
      to: new Date("2026-11-30T03:00:00.000Z"),
    });
  });

  it("uses the current Recife week when no week is given", () => {
    // Monday 02:00 UTC is still Sunday 23:00 in Recife.
    const { current } = resolveWeek(
      undefined,
      new Date("2026-12-07T02:00:00.000Z"),
    );
    expect(current.weekStart).toBe("2026-11-30");
    expect(current.weekEnd).toBe("2026-12-06");
  });

  it("switches to the next week at Monday 00:00 in Recife", () => {
    const { current } = resolveWeek(
      undefined,
      new Date("2026-12-07T03:00:00.000Z"),
    );
    expect(current.weekStart).toBe("2026-12-07");
  });

  it("crosses month and year boundaries", () => {
    const { current, previous } = resolveWeek("2027-01-01", AT);
    expect(current.weekStart).toBe("2026-12-28");
    expect(current.weekEnd).toBe("2027-01-03");
    expect(previous.weekStart).toBe("2026-12-21");
  });

  it.each(["2026-11-30", "2024-02-29", "2026-12-31"])(
    "accepts the calendar date %s",
    (value) => {
      expect(isCalendarDate(value)).toBe(true);
    },
  );

  it.each([
    "2026-02-30",
    "2025-02-29",
    "2026-13-01",
    "2026-11-31",
    "30/11/2026",
    "2026-1-5",
    "2026-11-30T00:00:00Z",
    "",
  ])("rejects %j", (value) => {
    expect(isCalendarDate(value)).toBe(false);
  });
});
