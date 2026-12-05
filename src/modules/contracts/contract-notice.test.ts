import { describe, expect, it } from "vitest";

import {
  contractStatus,
  noticeDeadline,
  recifeToday,
} from "./contract-notice.js";

const TODAY = "2026-12-03";
const FAR_END = "2027-12-31";

describe("F21 / US-021 / RN-11 notice deadline", () => {
  it("subtracts the notice days from the end date (2027-03-31 minus 60 days)", () => {
    expect(noticeDeadline("2027-03-31", 60)).toBe("2027-01-30");
  });

  it.each([
    ["2026-10-31", 30, "2026-10-01"],
    ["2026-11-30", 30, "2026-10-31"],
    ["2026-12-09", 15, "2026-11-24"],
    ["2027-01-14", 30, "2026-12-15"],
    ["2027-02-28", 60, "2026-12-30"],
    ["2027-05-15", 30, "2027-04-15"],
    ["2028-03-01", 1, "2028-02-29"],
    ["2026-12-03", 0, "2026-12-03"],
  ])("ends %s with %i days of notice on %s", (endDate, days, expected) => {
    expect(noticeDeadline(endDate, days)).toBe(expected);
  });
});

describe("F21 / US-021 notice state", () => {
  it.each([
    ["ON_TIME", "2027-01-10", FAR_END],
    ["NOTICE_DUE", "2026-12-20", FAR_END],
    ["NOTICE_OVERDUE", "2026-12-01", "2026-12-31"],
    ["EXPIRED", "2026-10-31", "2026-11-30"],
  ] as const)(
    "is %s for deadline %s and end %s on 2026-12-03",
    (status, deadline, endDate) => {
      expect(contractStatus({ endDate, noticeDeadline: deadline }, TODAY)).toBe(
        status,
      );
    },
  );

  it("is NOTICE_DUE at exactly 30 days and ON_TIME at 31 days", () => {
    expect(
      contractStatus({ endDate: FAR_END, noticeDeadline: "2027-01-02" }, TODAY),
    ).toBe("NOTICE_DUE");
    expect(
      contractStatus({ endDate: FAR_END, noticeDeadline: "2027-01-03" }, TODAY),
    ).toBe("ON_TIME");
  });

  it("is NOTICE_DUE when the deadline is today", () => {
    expect(
      contractStatus({ endDate: FAR_END, noticeDeadline: TODAY }, TODAY),
    ).toBe("NOTICE_DUE");
  });

  it("is not EXPIRED when the term ends today", () => {
    expect(
      contractStatus({ endDate: TODAY, noticeDeadline: "2026-11-18" }, TODAY),
    ).toBe("NOTICE_OVERDUE");
    expect(
      contractStatus({ endDate: TODAY, noticeDeadline: TODAY }, TODAY),
    ).toBe("NOTICE_DUE");
  });

  it("is EXPIRED the day after the term ends, whatever the deadline", () => {
    expect(
      contractStatus(
        { endDate: "2026-12-02", noticeDeadline: "2026-12-02" },
        TODAY,
      ),
    ).toBe("EXPIRED");
  });

  it("crosses month and year boundaries by calendar days", () => {
    expect(
      contractStatus(
        { endDate: FAR_END, noticeDeadline: "2026-03-01" },
        "2026-01-29",
      ),
    ).toBe("ON_TIME");
    expect(
      contractStatus(
        { endDate: FAR_END, noticeDeadline: "2026-03-01" },
        "2026-01-30",
      ),
    ).toBe("NOTICE_DUE");
  });
});

describe("F21 today in America/Recife", () => {
  it.each([
    ["2026-12-04T01:30:00.000Z", "2026-12-03"],
    ["2026-12-04T02:59:59.999Z", "2026-12-03"],
    ["2026-12-04T03:00:00.000Z", "2026-12-04"],
    ["2026-12-03T15:00:00.000Z", "2026-12-03"],
    ["2027-01-01T02:00:00.000Z", "2026-12-31"],
  ])("reads %s as %s", (instant, day) => {
    expect(recifeToday(new Date(instant))).toBe(day);
  });
});
