import { describe, expect, it } from "vitest";

import { addTerm, parseWrittenDate } from "./contract-dates.js";

// F20 (US-020, task #19): the portal converts and adds dates; the model only
// copies them as written (RN-10, design D3).

describe("parseWrittenDate reads dates in digits and in words", () => {
  it.each([
    ["10/12/2025", "2025-12-10"],
    ["10.12.2025", "2025-12-10"],
    ["10-12-2025", "2025-12-10"],
    ["1/3/2026", "2026-03-01"],
    ["10 de dezembro de 2025", "2025-12-10"],
    ["31 de outubro de 2026", "2026-10-31"],
    ["1º de março de 2026", "2026-03-01"],
    ["1o de marco de 2026", "2026-03-01"],
    ["primeiro de março de 2026", "2026-03-01"],
    ["1 DE MARÇO DE 2026", "2026-03-01"],
    ["dez de dezembro de dois mil e vinte e cinco", "2025-12-10"],
    ["primeiro de novembro de dois mil e vinte e cinco", "2025-11-01"],
    ["vinte e nove de fevereiro de dois mil e vinte e oito", "2028-02-29"],
    ["em 15 de janeiro de 2026.", "2026-01-15"],
  ])("reads %s as %s", (text, expected) => {
    expect(parseWrittenDate(text)).toBe(expected);
  });

  it.each([
    ["31/02/2026", "a day the month does not have"],
    ["29/02/2026", "29 February outside a leap year"],
    ["31 de fevereiro de 2026", "an impossible date in words"],
    ["13/13/2026", "a month that does not exist"],
    ["10 de dezembro", "no year"],
    ["10/12/25", "a two-digit year"],
    ["doze meses", "no date at all"],
    ["", "an empty text"],
  ])("returns null for %s (%s)", (text) => {
    expect(parseWrittenDate(text)).toBeNull();
  });
});

describe("addTerm ends on the eve of the anniversary (decided 2026-12-06)", () => {
  it.each([
    ["2025-12-10", 12, "2026-12-09"],
    ["2025-11-01", 12, "2026-10-31"],
    ["2025-12-01", 12, "2026-11-30"],
    ["2025-11-16", 12, "2026-11-15"],
    ["2026-01-15", 12, "2027-01-14"],
    ["2026-03-01", 12, "2027-02-28"],
    ["2026-01-15", 24, "2028-01-14"],
    ["2026-01-31", 1, "2026-02-28"],
    ["2024-01-31", 1, "2024-02-29"],
    ["2028-02-29", 12, "2029-02-28"],
    ["2026-08-31", 1, "2026-09-30"],
    ["2026-12-31", 1, "2027-01-30"],
  ])("%s plus %i months ends on %s", (start, months, end) => {
    expect(addTerm(start, months)).toBe(end);
  });
});
