/** Notice state of a supply contract (F21, US-021). */
export const CONTRACT_STATUSES = [
  "ON_TIME",
  "NOTICE_DUE",
  "NOTICE_OVERDUE",
  "EXPIRED",
] as const;

export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

/** Days before the notice deadline when a contract needs notice (meeting of 2026-12-02). */
export const NOTICE_WINDOW_DAYS = 30;

const DAY_MS = 86_400_000;

const recifeCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Recife",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days since 1970-01-01 of a `YYYY-MM-DD` date; NaN for another format. */
function dayNumber(date: string): number {
  const match = CALENDAR_DATE.exec(date);
  if (!match) return Number.NaN;
  const [, year, month, day] = match.map(Number);
  return Date.UTC(year ?? 0, (month ?? 0) - 1, day ?? 0) / DAY_MS;
}

function calendarDate(dayNumberValue: number): string {
  return new Date(dayNumberValue * DAY_MS).toISOString().slice(0, 10);
}

/** Whether `value` is an existing calendar date written as `YYYY-MM-DD`. */
export function isCalendarDate(value: string): boolean {
  const day = dayNumber(value);
  return Number.isFinite(day) && calendarDate(day) === value;
}

/** RN-11: the calendar date `endDate − noticeDays`, both as `YYYY-MM-DD`. */
export function noticeDeadline(endDate: string, noticeDays: number): string {
  return calendarDate(dayNumber(endDate) - noticeDays);
}

/** The notice state of a contract on the calendar date `today` (`YYYY-MM-DD`). */
export function contractStatus(
  dates: { endDate: string; noticeDeadline: string },
  today: string,
): ContractStatus {
  const day = dayNumber(today);
  if (day > dayNumber(dates.endDate)) return "EXPIRED";
  const daysToDeadline = dayNumber(dates.noticeDeadline) - day;
  if (daysToDeadline < 0) return "NOTICE_OVERDUE";
  if (daysToDeadline <= NOTICE_WINDOW_DAYS) return "NOTICE_DUE";
  return "ON_TIME";
}

/** The calendar date of `now` in America/Recife, as `YYYY-MM-DD`. */
export function recifeToday(now: Date): string {
  const parts = recifeCalendar.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
