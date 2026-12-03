import { describe, expect, it } from "vitest";

import { planCustomerRegister } from "./history-load.customers.js";
import type { RegisterRow } from "./history-load.customers.js";
import type { ErpCustomerRef } from "./history-load.types.js";

const erpCustomers: ErpCustomerRef[] = [
  { code: "C0098", legalName: "Empresa Alfa Ltda" },
  { code: "C0112", legalName: "Empresa Beta Ltda" },
  { code: "C0050", legalName: "Comércio Delta" },
  { code: "C0060", legalName: "Comercial Gama" },
  { code: "C0061", legalName: "Comercial Gama" },
];

function registerRow(
  rowNumber: number,
  code: string,
  legalName: string,
  status = "Ativo",
  limit = "R$ 10.000,00",
): RegisterRow {
  return {
    rowNumber,
    code,
    legalName,
    status,
    cells: [code, legalName, status, limit],
  };
}

const blankRow: RegisterRow = {
  rowNumber: 14,
  code: "",
  legalName: "",
  status: "",
  cells: ["", " ", "", ""],
};

const totalRow: RegisterRow = {
  rowNumber: 142,
  code: "TOTAL",
  legalName: "",
  status: "",
  cells: ["TOTAL", "", "", "R$ 1.000.000,00"],
};

describe("F11 / US-011 legacy customer register", () => {
  it("maps a row with an ERP code by exact code (RN-09)", () => {
    const plan = planCustomerRegister(
      [registerRow(4, "C0098", "Empresa Alfa")],
      erpCustomers,
    );

    expect(plan.mappings).toEqual([
      {
        rowNumber: 4,
        legacyCode: "C0098",
        legacyName: "Empresa Alfa",
        customerCode: "C0098",
        method: "EXACT_CODE",
      },
    ]);
    expect(plan.issues).toEqual([]);
    expect(plan.counts).toEqual({
      read: 1,
      loaded: 1,
      discarded: 0,
      pending: 0,
    });
  });

  it.each(["ok", "Prospect"])(
    "maps a row with legacy status %s to its ERP code without an issue",
    (status) => {
      const plan = planCustomerRegister(
        [registerRow(5, "C0098", "Empresa Alfa", status)],
        erpCustomers,
      );

      expect(plan.mappings).toMatchObject([
        { rowNumber: 5, customerCode: "C0098", method: "EXACT_CODE" },
      ]);
      expect(plan.issues).toEqual([]);
    },
  );

  it("maps a row without code by a company name equal to exactly one ERP customer", () => {
    const plan = planCustomerRegister(
      [registerRow(11, "", "  comercio   DELTA ")],
      erpCustomers,
    );

    expect(plan.mappings).toEqual([
      {
        rowNumber: 11,
        legacyCode: null,
        legacyName: "comercio   DELTA",
        customerCode: "C0050",
        method: "COMPANY_NAME",
      },
    ]);
    expect(plan.counts.loaded).toBe(1);
  });

  it.each([
    ["no ERP company name", "Loja Desconhecida"],
    ["two ERP company names", "Comercial Gama"],
  ])("sends a row without code and %s to pending", (_case, legalName) => {
    const plan = planCustomerRegister(
      [registerRow(12, "", legalName)],
      erpCustomers,
    );

    expect(plan.mappings).toEqual([]);
    expect(plan.issues).toMatchObject([
      {
        rowNumber: 12,
        treatment: "PENDING",
        reason: "no_single_erp_customer",
      },
    ]);
    expect(plan.counts).toEqual({
      read: 1,
      loaded: 0,
      discarded: 0,
      pending: 1,
    });
  });

  it("discards a Prospect without an ERP customer as not in ERP", () => {
    const plan = planCustomerRegister(
      [registerRow(13, "", "Loja Nova", "Prospect")],
      erpCustomers,
    );

    expect(plan.mappings).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 13, treatment: "DISCARDED", reason: "not_in_erp" },
    ]);
    expect(plan.counts.discarded).toBe(1);
  });

  it("sends a code missing from the ERP to pending", () => {
    const plan = planCustomerRegister(
      [registerRow(20, "C0999", "Empresa Zeta")],
      erpCustomers,
    );

    expect(plan.mappings).toEqual([]);
    expect(plan.issues).toMatchObject([
      {
        rowNumber: 20,
        treatment: "PENDING",
        reason: "customer_not_in_erp",
        originalValue: "C0999",
      },
    ]);
  });

  it("maps both rows of a code repeated with different values, each with an ERP-wins correction", () => {
    const plan = planCustomerRegister(
      [
        registerRow(71, "C0112", "Empresa Beta", "Ativo", "R$ 50.000,00"),
        registerRow(90, "C0112", "Empresa Beta", "Ativo", "187 mil"),
      ],
      erpCustomers,
    );

    expect(plan.mappings).toMatchObject([
      { rowNumber: 71, customerCode: "C0112" },
      { rowNumber: 90, customerCode: "C0112" },
    ]);
    expect(plan.issues).toMatchObject([
      {
        rowNumber: 71,
        treatment: "CORRECTED",
        reason: "erp_value_wins",
        originalValue: "C0112 (rows 71, 90)",
        correctedValue: "C0112",
      },
      {
        rowNumber: 90,
        treatment: "CORRECTED",
        reason: "erp_value_wins",
        originalValue: "C0112 (rows 71, 90)",
        correctedValue: "C0112",
      },
    ]);
    expect(plan.counts).toEqual({
      read: 2,
      loaded: 2,
      discarded: 0,
      pending: 0,
    });
  });

  it("discards blank and total rows", () => {
    const plan = planCustomerRegister([blankRow, totalRow], erpCustomers);

    expect(plan.mappings).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 14, treatment: "DISCARDED", reason: "blank_row" },
      { rowNumber: 142, treatment: "DISCARDED", reason: "total_row" },
    ]);
    expect(plan.counts).toEqual({
      read: 2,
      loaded: 0,
      discarded: 2,
      pending: 0,
    });
  });

  it("sends a non-blank row with neither code nor company name to pending, not to the total row", () => {
    const plan = planCustomerRegister(
      [
        {
          rowNumber: 30,
          code: "",
          legalName: "",
          status: "",
          cells: ["", "", "", "", "", "", "R$ 50.000,00"],
        },
      ],
      erpCustomers,
    );

    expect(plan.mappings).toEqual([]);
    expect(plan.issues).toMatchObject([
      {
        rowNumber: 30,
        treatment: "PENDING",
        reason: "no_single_erp_customer",
      },
    ]);
    expect(plan.counts).toEqual({
      read: 1,
      loaded: 0,
      discarded: 0,
      pending: 1,
    });
  });

  it("accounts for every row: read = loaded + discarded + pending (RN-16)", () => {
    const plan = planCustomerRegister(
      [
        registerRow(4, "C0098", "Empresa Alfa"),
        registerRow(11, "", "Comércio Delta"),
        registerRow(12, "", "Loja Desconhecida"),
        registerRow(13, "", "Loja Nova", "Prospect"),
        blankRow,
        totalRow,
      ],
      erpCustomers,
    );

    expect(plan.counts).toEqual({
      read: 6,
      loaded: 2,
      discarded: 3,
      pending: 1,
    });
  });
});
