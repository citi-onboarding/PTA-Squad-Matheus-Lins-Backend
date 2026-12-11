/** Calendar months in `America/Recife` for the monthly revenue (F15, US-015). */
import { ERP_HISTORY_START } from "../../shared/erp-history-start.js";
import { RECIFE_OFFSET_MS } from "./dashboard.week.js";

/** First month of the loaded history. */
export const HISTORY_START_MONTH = "2025-01";

export type RevenueSource = "SPREADSHEET" | "ERP";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Year and zero-based month of a `YYYY-MM` string. */
function parts(month: string): [number, number] {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return [year, number - 1];
}

/** `YYYY-MM` of a year and a zero-based month, normalizing overflow. */
function format(year: number, monthIndex: number): string {
  const date = new Date(Date.UTC(year, monthIndex, 1));
  return date.toISOString().slice(0, 7);
}

/** Recife midnight of the first day of a year and zero-based month. */
const recifeStart = (year: number, monthIndex: number) =>
  new Date(Date.UTC(year, monthIndex, 1) + RECIFE_OFFSET_MS);

/** Whether `value` is a month written as `YYYY-MM`. */
export function isMonth(value: string): boolean {
  return MONTH.test(value);
}

/** The first day 00:00 in Recife (inclusive) to the next first day (exclusive). */
export function monthRange(month: string): { from: Date; to: Date } {
  const [year, index] = parts(month);
  return { from: recifeStart(year, index), to: recifeStart(year, index + 1) };
}

/** The Recife month of an instant, as `YYYY-MM`. */
export function monthOf(instant: Date): string {
  return new Date(instant.getTime() - RECIFE_OFFSET_MS)
    .toISOString()
    .slice(0, 7);
}

/** The Recife month that contains `now`, as `YYYY-MM`. */
export function currentMonth(now: Date): string {
  return monthOf(now);
}

/** Every month from `from` to `to`, both included, in ascending order. */
export function monthsBetween(from: string, to: string): string[] {
  const [year, first] = parts(from);
  const months: string[] = [];
  for (let index = first; ; index += 1) {
    const month = format(year, index);
    if (month > to) return months;
    months.push(month);
  }
}

/** Where the revenue of a month comes from (RN-17, ADR 0013). */
export function monthSource(month: string): RevenueSource {
  return monthRange(month).from >= ERP_HISTORY_START ? "ERP" : "SPREADSHEET";
}
