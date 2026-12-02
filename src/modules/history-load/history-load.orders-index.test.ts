import { describe, expect, it } from "vitest";

import {
  buildOrderIndex,
  singleCustomerOf,
} from "./history-load.orders-index.js";
import type { OrderRow } from "./history-load.orders-index.js";
import type { ErpCustomerRef } from "./history-load.types.js";

const erpCustomers: ErpCustomerRef[] = [
  { code: "C0021", legalName: "Empresa Alfa Ltda" },
  { code: "C0022", legalName: "Empresa Beta Ltda" },
  { code: "C0023", legalName: "Comercial Gama" },
  { code: "C0024", legalName: "Comercial Gama" },
];

let row = 5;
const line = (orderNumber: string, customer: string): OrderRow => ({
  rowNumber: row++,
  orderNumber,
  customer,
});

describe("F11 / US-011 legacy order index", () => {
  it("gives an order with several lines of one customer a single customer", () => {
    const index = buildOrderIndex(
      [line("40480", "C0021"), line("40480", "C0021")],
      erpCustomers,
    );

    expect(singleCustomerOf(index, 40480)).toBe("C0021");
  });

  it("gives no single customer to an order with two customers", () => {
    const index = buildOrderIndex(
      [line("40481", "C0021"), line("40481", "C0022")],
      erpCustomers,
    );

    expect(singleCustomerOf(index, 40481)).toBeUndefined();
    expect(index.get(40481)).toEqual(new Set(["C0021", "C0022"]));
  });

  it("normalizes a lowercase code", () => {
    const index = buildOrderIndex([line("40482", "c0022")], erpCustomers);

    expect(singleCustomerOf(index, 40482)).toBe("C0022");
  });

  it("resolves a company name equal to exactly one ERP customer, ignoring case, accents, and spaces", () => {
    const index = buildOrderIndex(
      [line("40483", "  EMPRESA   ALFA LTDA ")],
      erpCustomers,
    );

    expect(singleCustomerOf(index, 40483)).toBe("C0021");
  });

  it("ignores a company name with no single ERP match", () => {
    const index = buildOrderIndex(
      [line("40484", "Comercial Gama"), line("40485", "Loja Desconhecida")],
      erpCustomers,
    );

    expect(singleCustomerOf(index, 40484)).toBeUndefined();
    expect(singleCustomerOf(index, 40485)).toBeUndefined();
  });

  it("keeps the single customer when another line of the order has an unresolved name", () => {
    const index = buildOrderIndex(
      [line("40486", "C0022"), line("40486", "Loja Desconhecida")],
      erpCustomers,
    );

    expect(singleCustomerOf(index, 40486)).toBe("C0022");
  });

  it("has no customer for an order that is not in the sheet", () => {
    const index = buildOrderIndex([line("40480", "C0021")], erpCustomers);

    expect(singleCustomerOf(index, 99999)).toBeUndefined();
  });
});
