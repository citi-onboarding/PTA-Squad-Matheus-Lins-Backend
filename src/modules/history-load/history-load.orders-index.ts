import {
  codesByCompanyName,
  normalizeText,
  parseCustomerCode,
} from "./history-load.parsers.js";
import type { ErpCustomerRef } from "./history-load.types.js";

/** One line of the legacy orders sheet, as text. */
export interface OrderRow {
  rowNumber: number;
  orderNumber: string;
  customer: string;
}

/** Legacy order number → the ERP customer codes found on its lines. */
export type OrderIndex = ReadonlyMap<number, ReadonlySet<string>>;

export function buildOrderIndex(
  rows: readonly OrderRow[],
  erpCustomers: readonly ErpCustomerRef[],
): OrderIndex {
  const byName = codesByCompanyName(erpCustomers);
  const index = new Map<number, Set<string>>();

  for (const { orderNumber, customer } of rows) {
    const number = orderNumber.trim();
    if (!/^\d+$/.test(number)) continue;

    const parsed = parseCustomerCode(customer);
    const named = byName.get(normalizeText(customer));
    const code =
      parsed?.kind === "standard"
        ? parsed.code
        : named?.length === 1
          ? named[0]
          : undefined;
    if (code === undefined) continue;

    const codes = index.get(Number(number)) ?? new Set<string>();
    codes.add(code);
    index.set(Number(number), codes);
  }

  return index;
}

/** The order's customer when it has exactly one, otherwise `undefined`. */
export function singleCustomerOf(
  index: OrderIndex,
  orderNumber: number,
): string | undefined {
  const codes = index.get(orderNumber);
  return codes?.size === 1 ? [...codes][0] : undefined;
}
