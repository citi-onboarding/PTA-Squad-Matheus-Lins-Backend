/** A Monday-to-Sunday week in `America/Recife` (F13, US-013). */
export interface WeekRange {
  /** The Monday, as `YYYY-MM-DD`. */
  weekStart: string;
  /** The Sunday, as `YYYY-MM-DD`. */
  weekEnd: string;
  /** Monday 00:00 in Recife, inclusive. */
  from: Date;
  /** The next Monday 00:00 in Recife, exclusive. */
  to: Date;
}

const DAY_MS = 86_400_000;
/** Recife is UTC−3 all year, as the ERP mapper and the history load store dates. */
export const RECIFE_OFFSET_MS = 3 * 3_600_000;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** UTC midnight of a `YYYY-MM-DD` civil date, or undefined when it is not one. */
function civilDate(value: string): Date | undefined {
  if (!CALENDAR_DATE.test(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date
    : undefined;
}

/** Whether `value` is a real calendar date written as `YYYY-MM-DD`. */
export function isCalendarDate(value: string): boolean {
  return civilDate(value) !== undefined;
}

const formatDate = (date: Date) => date.toISOString().slice(0, 10);

/** The week whose Monday is the civil date `monday` (a UTC midnight). */
function weekFrom(monday: Date): WeekRange {
  const from = new Date(monday.getTime() + RECIFE_OFFSET_MS);
  return {
    weekStart: formatDate(monday),
    weekEnd: formatDate(new Date(monday.getTime() + 6 * DAY_MS)),
    from,
    to: new Date(from.getTime() + 7 * DAY_MS),
  };
}

/**
 * The week that contains `week` (any day of it), or the current Recife week
 * when `week` is omitted, and the week before it.
 */
export function resolveWeek(
  week: string | undefined,
  now: Date,
): { current: WeekRange; previous: WeekRange } {
  const day =
    week === undefined
      ? new Date(
          Math.floor((now.getTime() - RECIFE_OFFSET_MS) / DAY_MS) * DAY_MS,
        )
      : civilDate(week);
  if (!day) throw new Error("The week is not a calendar date.");
  // getUTCDay: Sunday = 0 … Saturday = 6; Monday-based offset.
  const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS);
  return {
    current: weekFrom(monday),
    previous: weekFrom(new Date(monday.getTime() - 7 * DAY_MS)),
  };
}
