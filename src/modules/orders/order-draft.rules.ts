/** At most 50 distinct products per order (RN-06). */
export const MAX_ORDER_ITEMS = 50;
/** Whole units per line, from 1 to 9999. */
export const MAX_LINE_QUANTITY = 9999;

/** Largest amount the order's `Int` cent columns store (subtotal and total). */
export const MAX_AMOUNT_CENTS = 2_147_483_647;

export interface DraftLine {
  productCode: string;
  quantity: number;
  unitPriceCents: number;
}

export type LinePlan =
  | { kind: "ok"; line: DraftLine }
  | { kind: "too-many-items" }
  | { kind: "quantity-out-of-range" }
  | { kind: "amount-out-of-range" }
  | { kind: "item-not-found" };

function isValidQuantity(quantity: number): boolean {
  return (
    Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_LINE_QUANTITY
  );
}

/**
 * Adds `quantity` of a product at its current list price (RN-05). A product
 * already in the order adds to its line; a new one may not pass 50 items.
 */
export function planAdd(
  lines: readonly DraftLine[],
  productCode: string,
  quantity: number,
  unitPriceCents: number,
): LinePlan {
  if (!isValidQuantity(quantity)) return { kind: "quantity-out-of-range" };
  const current = lines.find((line) => line.productCode === productCode);
  if (!current && lines.length >= MAX_ORDER_ITEMS)
    return { kind: "too-many-items" };

  const total = (current?.quantity ?? 0) + quantity;
  if (!isValidQuantity(total)) return { kind: "quantity-out-of-range" };
  return withinMaximum(lines, { productCode, quantity: total, unitPriceCents });
}

/**
 * Accepts the new line only when its subtotal and the order total fit the
 * order's `Int` cent columns, so the database never rejects it with a 500.
 */
function withinMaximum(lines: readonly DraftLine[], line: DraftLine): LinePlan {
  const others = lines.filter(
    (other) => other.productCode !== line.productCode,
  );
  const subtotal = subtotalOf(line);
  if (
    subtotal > MAX_AMOUNT_CENTS ||
    totalOf(others) + subtotal > MAX_AMOUNT_CENTS
  )
    return { kind: "amount-out-of-range" };
  return { kind: "ok", line };
}

/** Sets a line's quantity at the product's current list price (RN-05). */
export function planChange(
  lines: readonly DraftLine[],
  productCode: string,
  quantity: number,
  unitPriceCents: number,
): LinePlan {
  if (!isValidQuantity(quantity)) return { kind: "quantity-out-of-range" };
  if (!lines.some((line) => line.productCode === productCode))
    return { kind: "item-not-found" };
  return withinMaximum(lines, { productCode, quantity, unitPriceCents });
}

export function planRemove(
  lines: readonly DraftLine[],
  productCode: string,
): { kind: "ok" } | { kind: "item-not-found" } {
  return lines.some((line) => line.productCode === productCode)
    ? { kind: "ok" }
    : { kind: "item-not-found" };
}

export function subtotalOf(line: DraftLine): number {
  return line.quantity * line.unitPriceCents;
}

export function totalOf(lines: readonly DraftLine[]): number {
  return lines.reduce((sum, line) => sum + subtotalOf(line), 0);
}
