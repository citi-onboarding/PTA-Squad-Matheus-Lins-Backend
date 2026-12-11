/** How a legacy row ended: not loaded, loaded after a fix, or waiting for a person. */
export type IssueTreatment = "DISCARDED" | "CORRECTED" | "PENDING";

/** Stable reason codes of the load record (design D3). */
export type IssueReason =
  | "blank_row"
  | "total_row"
  | "not_in_erp"
  | "no_single_erp_customer"
  | "customer_not_in_erp"
  | "erp_value_wins"
  | "exact_duplicate"
  | "conflicting_duplicate"
  | "erp_wins"
  | "october_not_in_erp"
  | "reversed_receivable"
  | "code_order_mismatch"
  | "no_single_order_customer"
  | "customer_code_rewritten"
  | "customer_from_order"
  | "unreadable_value"
  | "unknown_status"
  | "unreadable_quantity"
  | "no_single_erp_product"
  | "product_not_in_erp"
  | "customer_by_name"
  | "product_by_description"
  | "quantity_corrected"
  | "unknown_seller_nickname";

export interface LoadIssue {
  /** Row number as a person sees it in the spreadsheet. */
  rowNumber: number;
  treatment: IssueTreatment;
  reason: IssueReason;
  /** Only the fields involved in the problem, never a whole register row. */
  originalValue?: string;
  correctedValue?: string;
  /** The whole row as in the spreadsheet; only PENDING and DISCARDED (F12 #33). */
  rawRow?: string;
}

/** Per-file counts: read = loaded + discarded + pending. */
export interface LoadCounts {
  read: number;
  loaded: number;
  discarded: number;
  pending: number;
}

function issue(
  rowNumber: number,
  treatment: IssueTreatment,
  reason: IssueReason,
  originalValue?: string,
  correctedValue?: string,
): LoadIssue {
  return {
    rowNumber,
    treatment,
    reason,
    ...(originalValue === undefined ? {} : { originalValue }),
    ...(correctedValue === undefined ? {} : { correctedValue }),
  };
}

export const discarded = (
  rowNumber: number,
  reason: IssueReason,
  originalValue?: string,
) => issue(rowNumber, "DISCARDED", reason, originalValue);

export const pending = (
  rowNumber: number,
  reason: IssueReason,
  originalValue?: string,
) => issue(rowNumber, "PENDING", reason, originalValue);

export const corrected = (
  rowNumber: number,
  reason: IssueReason,
  originalValue: string,
  correctedValue: string,
) => issue(rowNumber, "CORRECTED", reason, originalValue, correctedValue);

/**
 * Adds the raw row of each PENDING or DISCARDED issue, by its row number
 * (F12 #33, US-012). CORRECTED issues are loaded rows and keep none.
 */
export function withRawRows<Plan extends { issues: LoadIssue[] }>(
  plan: Plan,
  rawRows: ReadonlyMap<number, string>,
): Plan {
  return {
    ...plan,
    issues: plan.issues.map((item) => {
      const rawRow = rawRows.get(item.rowNumber);
      return item.treatment === "CORRECTED" || rawRow === undefined
        ? item
        : { ...item, rawRow };
    }),
  };
}

/** Counts of one file; corrections are loaded rows, so only their issues are skipped. */
export function countPlan(
  read: number,
  loaded: number,
  issues: readonly LoadIssue[],
): LoadCounts {
  const withTreatment = (treatment: IssueTreatment) =>
    issues.filter((item) => item.treatment === treatment).length;
  return {
    read,
    loaded,
    discarded: withTreatment("DISCARDED"),
    pending: withTreatment("PENDING"),
  };
}

/** The ERP customer fields the load matches against. */
export interface ErpCustomerRef {
  code: string;
  legalName: string;
}
