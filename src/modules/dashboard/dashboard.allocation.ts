/** Category of the revenue of a receivable without origin order items (F15). */
export const UNCATEGORIZED = "Sem categoria identificada";

/** One item of the origin order of a receivable. */
export interface AllocationItem {
  productCode: string;
  /** Current category of the product. */
  category: string;
  /** Value of the item in the order, in integer cents. */
  valueCents: number;
}

export interface CategoryShare {
  category: string;
  cents: number;
}

/** Largest value first; on a tie, the lowest product code by code point. */
function byLargestValue(a: AllocationItem, b: AllocationItem) {
  if (a.valueCents !== b.valueCents) return b.valueCents - a.valueCents;
  if (a.productCode === b.productCode) return 0;
  return a.productCode < b.productCode ? -1 : 1;
}

/**
 * Splits a receivable over the categories of its origin order items, in
 * proportion to the item values (F15, US-015): each share is rounded down to
 * whole cents and the remainder goes to the largest item. The products are
 * computed in `BigInt`, because amount × value can exceed the safe integer
 * range.
 */
export function allocateReceivable(
  amountCents: number,
  items: readonly AllocationItem[],
): CategoryShare[] {
  const totalValue = items.reduce(
    (sum, item) => sum + BigInt(item.valueCents),
    0n,
  );
  if (totalValue === 0n) {
    return amountCents === 0
      ? []
      : [{ category: UNCATEGORIZED, cents: amountCents }];
  }

  const ordered = [...items].sort(byLargestValue);
  const amount = BigInt(amountCents);
  const shares = ordered.map(
    (item) => (amount * BigInt(item.valueCents)) / totalValue,
  );
  const remainder = shares.reduce((rest, share) => rest - share, amount);
  shares[0] = (shares[0] ?? 0n) + remainder;

  const byCategory = new Map<string, number>();
  ordered.forEach(({ category }, index) => {
    byCategory.set(
      category,
      (byCategory.get(category) ?? 0) + Number(shares[index] ?? 0n),
    );
  });
  return [...byCategory]
    .filter(([, cents]) => cents !== 0)
    .map(([category, cents]) => ({ category, cents }));
}
