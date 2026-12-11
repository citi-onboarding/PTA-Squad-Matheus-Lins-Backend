import { describe, expect, it } from "vitest";

import { UNCATEGORIZED, allocateReceivable } from "./dashboard.allocation.js";
import type { AllocationItem } from "./dashboard.allocation.js";

function item(
  productCode: string,
  category: string,
  valueCents: number,
): AllocationItem {
  return { productCode, category, valueCents };
}

/** The allocation as `{category: cents}`, independent of the result order. */
function byCategory(amountCents: number, items: readonly AllocationItem[]) {
  const shares = allocateReceivable(amountCents, items);
  const categories = shares.map(({ category }) => category);
  expect(new Set(categories).size).toBe(categories.length);
  return Object.fromEntries(
    shares.map(({ category, cents }) => [category, cents]),
  );
}

const total = (shares: { cents: number }[]) =>
  shares.reduce((sum, { cents }) => sum + cents, 0);

describe("F15 / US-015 revenue allocation over the origin order items", () => {
  it("splits the receivable in proportion to the item values", () => {
    expect(
      byCategory(10_000, [item("P1", "A", 3_000), item("P2", "B", 7_000)]),
    ).toEqual({ A: 3_000, B: 7_000 });
  });

  it("splits an installment by the order proportions, not by the item amounts", () => {
    // A third installment of R$ 33,33 of an order of R$ 30,00 + R$ 70,00.
    expect(
      byCategory(3_333, [item("P1", "A", 3_000), item("P2", "B", 7_000)]),
    ).toEqual({ A: 999, B: 2_334 });
  });

  it("rounds each share down and puts the remainder on the largest item", () => {
    // 10 × 200/400 = 5; 10 × 100/400 = 2.5 → 2, twice; remainder 1 → A.
    expect(
      byCategory(10, [
        item("P1", "A", 200),
        item("P2", "B", 100),
        item("P3", "C", 100),
      ]),
    ).toEqual({ A: 6, B: 2, C: 2 });
  });

  it("gives the remainder to the lowest product code on a tie for the largest item", () => {
    // 1 × 100/200 = 0.5 → 0, twice; remainder 1 → P1.
    expect(byCategory(1, [item("P2", "B", 100), item("P1", "A", 100)])).toEqual(
      { A: 1 },
    );
  });

  it("compares product codes by code point, independent of the locale", () => {
    // "B" < "a" by code point, although a locale order would put "a" first.
    expect(
      byCategory(1, [item("a", "Lower", 100), item("B", "Upper", 100)]),
    ).toEqual({ Upper: 1 });
  });

  it("sums the shares of items of the same category", () => {
    expect(
      byCategory(10_000, [
        item("P1", "A", 2_000),
        item("P2", "B", 5_000),
        item("P3", "A", 3_000),
      ]),
    ).toEqual({ A: 5_000, B: 5_000 });
  });

  it("puts the whole amount on the only item", () => {
    expect(byCategory(12_345, [item("P1", "A", 1)])).toEqual({ A: 12_345 });
  });

  it("puts a receivable without items under no category identified", () => {
    expect(UNCATEGORIZED).toBe("Sem categoria identificada");
    expect(byCategory(12_345, [])).toEqual({ [UNCATEGORIZED]: 12_345 });
  });

  it("puts a receivable whose items add up to zero under no category identified", () => {
    expect(byCategory(500, [item("P1", "A", 0), item("P2", "B", 0)])).toEqual({
      [UNCATEGORIZED]: 500,
    });
  });

  it("returns no share with zero cents", () => {
    const shares = allocateReceivable(1, [
      item("P1", "A", 300),
      item("P2", "B", 100),
    ]);
    expect(shares).toEqual([{ category: "A", cents: 1 }]);
  });

  it("stays exact when amount × value exceeds the safe integer range", () => {
    // 1,000,000,007 × 207,304,931 = 207,304,932,451,134,517 is one below a
    // multiple of the total (1,999,999,001), and beyond
    // Number.MAX_SAFE_INTEGER: floating point rounds it up and gives B one
    // cent too many. The exact share of B is 103,652,517.
    const shares = byCategory(1_000_000_007, [
      item("P1", "A", 1_792_694_070),
      item("P2", "B", 207_304_931),
    ]);
    expect(shares).toEqual({ A: 896_347_490, B: 103_652_517 });
  });

  it("always adds up to the receivable amount", () => {
    const items = [
      item("P1", "A", 1_999),
      item("P2", "B", 3_333),
      item("P3", "C", 7),
      item("P4", "D", 101),
    ];
    for (const amount of [0, 1, 2, 3, 7, 99, 1_000, 54_321, 999_999]) {
      const shares = allocateReceivable(amount, items);
      expect(total(shares)).toBe(amount);
      expect(shares.every(({ cents }) => cents >= 0)).toBe(true);
    }
  });

  it("does not depend on the item order", () => {
    const c = item("P3", "C", 100);
    const a = item("P1", "A", 250);
    const b = item("P2", "B", 250);
    const d = item("P4", "D", 33);
    const expected = byCategory(1_001, [c, a, b, d]);
    expect(Object.values(expected).reduce((x, y) => x + y, 0)).toBe(1_001);
    expect(byCategory(1_001, [d, b, a, c])).toEqual(expected);
    expect(byCategory(1_001, [b, c, d, a])).toEqual(expected);
  });
});
