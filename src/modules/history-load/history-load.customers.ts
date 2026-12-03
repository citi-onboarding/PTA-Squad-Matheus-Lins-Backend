import {
  codesByCompanyName,
  normalizeText,
  parseCustomerCode,
} from "./history-load.parsers.js";
import {
  corrected,
  countPlan,
  discarded,
  pending,
} from "./history-load.types.js";
import type {
  ErpCustomerRef,
  IssueReason,
  LoadCounts,
  LoadIssue,
} from "./history-load.types.js";

/** One row of the legacy customer register, as text. */
export interface RegisterRow {
  rowNumber: number;
  code: string;
  legalName: string;
  status: string;
  /** Every cell of the row, to find blank, total, and repeated rows. */
  cells: readonly string[];
}

export interface CustomerMapping {
  rowNumber: number;
  legacyCode: string | null;
  legacyName: string | null;
  customerCode: string;
  method: "EXACT_CODE" | "COMPANY_NAME";
}

export interface CustomerRegisterPlan {
  mappings: CustomerMapping[];
  issues: LoadIssue[];
  counts: LoadCounts;
}

const isBlank = (row: RegisterRow) =>
  row.cells.every((cell) => cell.trim() === "");

/** The spreadsheet's `TOTAL` line; nothing else is a total row. */
const isTotal = (row: RegisterRow) => normalizeText(row.code) === "total";

/** Codes that appear on several rows whose values differ → those rows' numbers. */
function codesRepeatedWithDifferentValues(
  rows: readonly RegisterRow[],
): ReadonlyMap<string, readonly number[]> {
  const byCode = new Map<string, { values: Set<string>; rows: number[] }>();
  for (const row of rows) {
    const parsed = parseCustomerCode(row.code);
    if (parsed?.kind !== "standard") continue;
    const entry = byCode.get(parsed.code) ?? { values: new Set(), rows: [] };
    entry.values.add(row.cells.map((cell) => cell.trim()).join("\u0000"));
    entry.rows.push(row.rowNumber);
    byCode.set(parsed.code, entry);
  }
  return new Map(
    [...byCode]
      .filter(([, { values }]) => values.size > 1)
      .map(([code, { rows: codeRows }]) => [code, codeRows]),
  );
}

/** A row with no ERP customer: a `Prospect` is discarded, any other row waits for a person. */
function unmatched(
  row: RegisterRow,
  pendingReason: IssueReason,
  originalValue: string,
): LoadIssue {
  return normalizeText(row.status) === "prospect"
    ? discarded(row.rowNumber, "not_in_erp", originalValue)
    : pending(row.rowNumber, pendingReason, originalValue);
}

export function planCustomerRegister(
  rows: readonly RegisterRow[],
  erpCustomers: readonly ErpCustomerRef[],
): CustomerRegisterPlan {
  const erpCodes = new Set(erpCustomers.map(({ code }) => code));
  const byName = codesByCompanyName(erpCustomers);
  const repeated = codesRepeatedWithDifferentValues(rows);
  const mappings: CustomerMapping[] = [];
  const issues: LoadIssue[] = [];

  for (const row of rows) {
    const { rowNumber } = row;
    if (isBlank(row)) {
      issues.push(discarded(rowNumber, "blank_row"));
      continue;
    }
    if (isTotal(row)) {
      issues.push(discarded(rowNumber, "total_row"));
      continue;
    }

    const legacyCode = row.code.trim();
    const legacyName = row.legalName.trim() || null;

    if (legacyCode !== "") {
      const parsed = parseCustomerCode(legacyCode);
      if (parsed?.kind !== "standard" || !erpCodes.has(parsed.code)) {
        issues.push(unmatched(row, "customer_not_in_erp", legacyCode));
        continue;
      }
      mappings.push({
        rowNumber,
        legacyCode,
        legacyName,
        customerCode: parsed.code,
        method: "EXACT_CODE",
      });
      const repeatedRows = repeated.get(parsed.code);
      if (repeatedRows) {
        issues.push(
          corrected(
            rowNumber,
            "erp_value_wins",
            `${parsed.code} (rows ${repeatedRows.join(", ")})`,
            parsed.code,
          ),
        );
      }
      continue;
    }

    const named = byName.get(normalizeText(row.legalName)) ?? [];
    const [customerCode] = named;
    if (named.length !== 1 || customerCode === undefined) {
      issues.push(
        unmatched(row, "no_single_erp_customer", row.legalName.trim()),
      );
      continue;
    }
    mappings.push({
      rowNumber,
      legacyCode: null,
      legacyName,
      customerCode,
      method: "COMPANY_NAME",
    });
  }

  return {
    mappings,
    issues,
    counts: countPlan(rows.length, mappings.length, issues),
  };
}
