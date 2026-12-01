import { describe, expect, it } from "vitest";

import {
  MAX_AMOUNT_CENTS,
  MAX_ORDER_ITEMS,
  planAdd,
  planChange,
  planRemove,
  subtotalOf,
  totalOf,
} from "./order-draft.rules.js";
import type { DraftLine } from "./order-draft.rules.js";

const line = (
  productCode: string,
  quantity = 1,
  unitPriceCents = 1_000,
): DraftLine => ({ productCode, quantity, unitPriceCents });

const fiftyLines = Array.from({ length: MAX_ORDER_ITEMS }, (_, index) =>
  line(`P${String(index).padStart(3, "0")}`),
);

describe("F05 / US-005 order draft item rules", () => {
  it("adds a new product with the given list price", () => {
    expect(planAdd([], "P001", 2, 12_345)).toEqual({
      kind: "ok",
      line: { productCode: "P001", quantity: 2, unitPriceCents: 12_345 },
    });
  });

  it("adds a repeated product's quantity to its line with the current price (RN-05)", () => {
    expect(planAdd([line("P001", 2, 10_000)], "P001", 3, 12_000)).toEqual({
      kind: "ok",
      line: { productCode: "P001", quantity: 5, unitPriceCents: 12_000 },
    });
  });

  it.each([0, -1, 1.5, Number.NaN, 10_000])(
    "rejects quantity %s",
    (quantity) => {
      expect(planAdd([], "P001", quantity, 1_000)).toEqual({
        kind: "quantity-out-of-range",
      });
      expect(planChange([line("P001")], "P001", quantity, 1_000)).toEqual({
        kind: "quantity-out-of-range",
      });
    },
  );

  it("rejects a repeated product that would pass 9999 units on its line", () => {
    expect(planAdd([line("P001", 9_998)], "P001", 3, 1_000)).toEqual({
      kind: "quantity-out-of-range",
    });
  });

  it("accepts 9999 units", () => {
    expect(planAdd([], "P001", 9_999, 1_000)).toMatchObject({ kind: "ok" });
  });

  it("rejects a 51st distinct product (RN-06)", () => {
    expect(planAdd(fiftyLines, "P999", 1, 1_000)).toEqual({
      kind: "too-many-items",
    });
  });

  it("accepts a repeated product when the order already has 50 items", () => {
    expect(planAdd(fiftyLines, "P000", 1, 1_000)).toMatchObject({
      kind: "ok",
      line: { productCode: "P000", quantity: 2 },
    });
  });

  it("sets a line's quantity with the current price", () => {
    expect(planChange([line("P001", 5, 10_000)], "P001", 2, 12_000)).toEqual({
      kind: "ok",
      line: { productCode: "P001", quantity: 2, unitPriceCents: 12_000 },
    });
  });

  it("refuses to change or remove a product that is not in the order", () => {
    expect(planChange([line("P001")], "P002", 1, 1_000)).toEqual({
      kind: "item-not-found",
    });
    expect(planRemove([line("P001")], "P002")).toEqual({
      kind: "item-not-found",
    });
  });

  it("removes a line that is in the order", () => {
    expect(planRemove([line("P001")], "P001")).toEqual({ kind: "ok" });
  });

  it("rejects a line whose subtotal would pass the maximum amount", () => {
    expect(planAdd([], "P001", 9_999, 214_771)).toEqual({
      kind: "amount-out-of-range",
    });
    expect(planChange([line("P001")], "P001", 9_999, 214_771)).toEqual({
      kind: "amount-out-of-range",
    });
  });

  it("rejects a change whose order total would pass the maximum amount", () => {
    const big = line("P-BIG", 1, 2_000_000_000);

    expect(planAdd([big], "P001", 1, 200_000_000)).toEqual({
      kind: "amount-out-of-range",
    });
    expect(planChange([big, line("P001")], "P001", 1, 200_000_000)).toEqual({
      kind: "amount-out-of-range",
    });
  });

  it("accepts an order total exactly at the maximum amount", () => {
    const big = line("P-BIG", 1, MAX_AMOUNT_CENTS - 1);

    expect(planAdd([big], "P001", 1, 1)).toMatchObject({ kind: "ok" });
  });

  it("computes subtotals and the total in cents", () => {
    expect(subtotalOf(line("P001", 2, 12_345))).toBe(24_690);
    expect(totalOf([line("P001", 2, 12_345), line("P002", 1, 10)])).toBe(
      24_700,
    );
  });
});
