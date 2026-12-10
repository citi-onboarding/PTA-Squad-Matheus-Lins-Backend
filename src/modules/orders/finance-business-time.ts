export const BUSINESS_DAY_MILLISECONDS = 86_400_000;

const recifeDateTime = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Recife",
  calendar: "iso8601",
  numberingSystem: "latn",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function localMilliseconds(date: Date): number {
  const parts = Object.fromEntries(
    recifeDateTime.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  // Encode Recife wall-clock coordinates on a uniform calendar for arithmetic.
  const localDate = [parts.year, parts.month, parts.day].join("-");
  const localTime = [parts.hour, parts.minute, parts.second].join(":");
  return Date.parse(`${localDate}T${localTime}Z`) + date.getUTCMilliseconds();
}

export function elapsedBusinessMilliseconds(
  forwardedAt: Date,
  now: Date,
): number {
  const start = localMilliseconds(forwardedAt);
  const end = localMilliseconds(now);
  const day = BUSINESS_DAY_MILLISECONDS;
  let elapsed = 0;

  for (
    let midnight = Math.floor(start / day) * day;
    midnight < end;
    midnight += day
  ) {
    const weekday = new Date(midnight).getUTCDay();
    if (weekday >= 1 && weekday <= 5) {
      elapsed += Math.max(
        0,
        Math.min(end, midnight + day) - Math.max(start, midnight),
      );
    }
  }
  return elapsed;
}
