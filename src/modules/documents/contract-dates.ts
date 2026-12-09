/**
 * Calendar dates of a contract as the portal reads them (F20 #19, design D3):
 * pure functions on `YYYY-MM-DD`, with no time zone and no "today".
 */

const MONTHS: Readonly<Record<string, number>> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  primeiro: 1,
  um: 1,
  dois: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
  trinta: 30,
};

/** Lower case, no accents, ordinal marks dropped, single spaces. */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[º°ª]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** "vinte e nove" → 29, "dois mil e vinte e cinco" → 2025, or null. */
function numberFromWords(words: readonly string[]): number | null {
  let total = 0;
  let current = 0;
  let any = false;
  for (const word of words) {
    if (word === "e") continue;
    if (word === "mil") {
      total += (current || 1) * 1000;
      current = 0;
      any = true;
      continue;
    }
    const value = NUMBER_WORDS[word];
    if (value === undefined) return null;
    current += value;
    any = true;
  }
  return any ? total + current : null;
}

function dayOf(token: string): number | null {
  const digits = /^(\d{1,2})o?$/.exec(token);
  if (digits) return Number(digits[1]);
  return numberFromWords(token.split(" "));
}

/** The leading year of `rest`: four digits, or number words. */
function yearOf(rest: string): number | null {
  const digits = /^(\d{4})\b/.exec(rest);
  if (digits) return Number(digits[1]);
  const words: string[] = [];
  for (const word of rest.split(/[^a-z]+/)) {
    if (word !== "e" && word !== "mil" && NUMBER_WORDS[word] === undefined)
      break;
    words.push(word);
  }
  const year = numberFromWords(words);
  return year !== null && year >= 1000 ? year : null;
}

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `YYYY-MM-DD` when the day exists, else null. */
function calendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month))
    return null;
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** A date written in digits or in words, as `YYYY-MM-DD`, or null. */
export function parseWrittenDate(text: string): string | null {
  const normalized = normalize(text);
  const digits = /(?:^|[^\d])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/.exec(
    normalized,
  );
  if (digits)
    return calendarDate(
      Number(digits[3]),
      Number(digits[2]),
      Number(digits[1]),
    );

  const words =
    /([a-z0-9]+(?: e [a-z]+)?) de (janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro) de (.+)$/.exec(
      normalized,
    );
  if (!words) return null;
  const [, dayText = "", monthName = "", rest = ""] = words;
  const day = dayOf(dayText);
  const month = MONTHS[monthName];
  const year = yearOf(rest);
  if (day === null || month === undefined || year === null) return null;
  return calendarDate(year, month, day);
}

function parts(date: string): [number, number, number] {
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  return [year, month, day];
}

/** The calendar date `days` after `date`. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = parts(date);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

/**
 * The end of a term of `months` starting on `start`: the day with the same
 * number that many months later, or the next day when that month lacks it,
 * minus one day (decided on 2026-12-06).
 */
export function addTerm(start: string, months: number): string {
  const [year, month, day] = parts(start);
  const index = month - 1 + months;
  const targetYear = year + Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const anniversary =
    day <= daysInMonth(targetYear, targetMonth)
      ? `${pad(targetYear, 4)}-${pad(targetMonth)}-${pad(day)}`
      : addDays(
          `${pad(targetYear, 4)}-${pad(targetMonth)}-${pad(daysInMonth(targetYear, targetMonth))}`,
          1,
        );
  return addDays(anniversary, -1);
}
