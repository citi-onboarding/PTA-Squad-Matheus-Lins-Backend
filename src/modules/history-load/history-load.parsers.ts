import type { ErpCustomerRef } from "./history-load.types.js";

export type ReceivableStatus = "PAID" | "OPEN" | "OVERDUE";

export type ParsedStatus =
  { kind: "status"; status: ReceivableStatus } | { kind: "reversed" };

export type ParsedCustomerCode =
  | { kind: "standard"; code: string }
  | { kind: "three-digit"; code: string }
  | { kind: "empty" };

/**
 * Trimmed, lowercased, without accents, and with single spaces; underscores
 * count as spaces. Same rule as the first-read profile (`ml/legacy_profile`).
 */
export function normalizeText(value: string): string {
  return value
    .replace(/_/g, " ")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

/** Normalized company name → the ERP customer codes that have it. */
export function codesByCompanyName(
  erpCustomers: readonly ErpCustomerRef[],
): ReadonlyMap<string, readonly string[]> {
  const byName = new Map<string, string[]>();
  for (const { code, legalName } of erpCustomers) {
    const name = normalizeText(legalName);
    byName.set(name, [...(byName.get(name) ?? []), code]);
  }
  return byName;
}

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;
const DAY_FIRST_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/;
const SERIAL_DATE = /^\d{5}$/;
const SERIAL_RANGE = { min: 30_000, max: 60_000 };
const SPREADSHEET_EPOCH = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/** Midnight in Recife, which has no daylight saving time (as the ERP mapper). */
function recifeMidnight(
  year: number,
  month: number,
  day: number,
): Date | undefined {
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return new Date(`${String(year)}-${pad(month)}-${pad(day)}T00:00:00-03:00`);
}

/** A legacy date as Recife midnight, or `undefined` when no known format reads it. */
export function parseLegacyDate(text: string): Date | undefined {
  const value = text.trim();

  const iso = ISO_DATE.exec(value);
  if (iso)
    return recifeMidnight(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const dayFirst = DAY_FIRST_DATE.exec(value);
  if (dayFirst) {
    const year = dayFirst[4] ?? "";
    return recifeMidnight(
      year.length === 2 ? 2000 + Number(year) : Number(year),
      Number(dayFirst[3]),
      Number(dayFirst[1]),
    );
  }

  if (SERIAL_DATE.test(value)) {
    const serial = Number(value);
    if (serial < SERIAL_RANGE.min || serial > SERIAL_RANGE.max)
      return undefined;
    const date = new Date(SPREADSHEET_EPOCH + serial * DAY_MS);
    return recifeMidnight(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
    );
  }

  return undefined;
}

const COMMA_DECIMAL = /^(-?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{1,2})$/;
const DOT_DECIMAL = /^(-?)(\d+)\.(\d{1,2})$/;
const WHOLE_REAIS = /^(-?)(\d+)$/;

/** A legacy amount in integer cents, or `undefined` when it is ambiguous or unreadable. */
export function parseLegacyAmount(text: string): number | undefined {
  const value = text.replace(/R\$/g, "").replace(/\s/g, "");
  const match =
    COMMA_DECIMAL.exec(value) ??
    DOT_DECIMAL.exec(value) ??
    WHOLE_REAIS.exec(value);
  if (!match) return undefined;

  const [, sign, reais = "", decimals = ""] = match;
  const cents =
    Number(reais.replace(/\./g, "")) * 100 + Number(decimals.padEnd(2, "0"));
  return sign === "-" ? -cents : cents;
}

const INSTALLMENT = /^(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})$/i;

/** An installment as `n/m`, or `undefined` when unreadable. */
export function parseInstallment(text: string): string | undefined {
  const match = INSTALLMENT.exec(text.trim());
  if (!match) return undefined;
  const current = Number(match[1]);
  const total = Number(match[2]);
  if (current < 1 || current > total) return undefined;
  return `${String(current)}/${String(total)}`;
}

const STATUSES: Readonly<Record<string, ParsedStatus>> = {
  pago: { kind: "status", status: "PAID" },
  "em aberto": { kind: "status", status: "OPEN" },
  vencido: { kind: "status", status: "OVERDUE" },
  estornado: { kind: "reversed" },
};

/** A receivable status, the reversed marker, or `undefined` when unknown. */
export function parseReceivableStatus(text: string): ParsedStatus | undefined {
  return STATUSES[normalizeText(text)];
}

/** A customer code in the ERP pattern, a 3-digit code to confirm, empty, or `undefined`. */
export function parseCustomerCode(
  text: string,
): ParsedCustomerCode | undefined {
  const value = text.trim().toUpperCase();
  if (value === "") return { kind: "empty" };
  if (/^C\d{4}$/.test(value)) return { kind: "standard", code: value };
  if (/^C\d{3}$/.test(value)) {
    return { kind: "three-digit", code: `C0${value.slice(1)}` };
  }
  return undefined;
}
