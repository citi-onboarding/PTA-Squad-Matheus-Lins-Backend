import { describe, expect, it } from "vitest";

import type { OrderIndex } from "./history-load.orders-index.js";
import {
  RECEIVABLE_COLUMNS,
  planReceivables,
} from "./history-load.receivables.js";
import type {
  ReceivableColumn,
  ReceivableRow,
  ReceivablesContext,
} from "./history-load.receivables.js";

const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

const baseCells: Record<ReceivableColumn, string> = {
  id_titulo: "894007",
  id_cliente: "C0021",
  num_pedido: "40480",
  parcela: "1/3",
  valor: "2358,78",
  data_emissao: "02/01/2025",
  data_vencimento: "01/02/2025",
  data_pagamento: "30/01/2025",
  status: "pago",
};

function receivableRow(
  rowNumber: number,
  overrides: Partial<Record<ReceivableColumn, string>> = {},
): ReceivableRow {
  const cells = { ...baseCells, ...overrides };
  return {
    rowNumber,
    rawLine: RECEIVABLE_COLUMNS.map((column) => cells[column]).join(";"),
    cells,
  };
}

const orderIndex: OrderIndex = new Map([
  [40480, new Set(["C0021"])],
  [40490, new Set(["C0004"])],
  [40491, new Set(["C0040"])],
  [40492, new Set(["C0021", "C0022"])],
]);

const context: ReceivablesContext = {
  orderIndex,
  erpCustomerCodes: new Set(["C0004", "C0021", "C0022", "C0040"]),
  erpReceivableNumbers: new Set([900500, 900600]),
};

describe("F11 / US-011 legacy receivables", () => {
  it("loads a clean row with every value in one format and its original text (RN-16)", () => {
    const row = receivableRow(2, {
      data_vencimento: "45691",
      valor: "R$ 1.234,56",
      parcela: "01/03",
      status: " Em Aberto ",
      data_pagamento: "",
      data_emissao: "04/01/25",
    });

    const plan = planReceivables([row], context);

    expect(plan.receivables).toEqual([
      {
        rowNumber: 2,
        number: 894007,
        customerCode: "C0021",
        legacyOrderNumber: 40480,
        installment: "1/3",
        amountCents: 123_456,
        issuedAt: recifeMidnight("2025-01-04"),
        dueAt: recifeMidnight("2025-02-03"),
        paidAt: null,
        status: "OPEN",
        legacyRowText: row.rawLine,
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

  it("keeps a paid row's payment date", () => {
    const plan = planReceivables([receivableRow(2)], context);

    expect(plan.receivables).toMatchObject([
      { status: "PAID", paidAt: recifeMidnight("2025-01-30") },
    ]);
  });

  it("loads an exact duplicate once and discards the copy", () => {
    const plan = planReceivables(
      [receivableRow(10), receivableRow(1243)],
      context,
    );

    expect(plan.receivables).toMatchObject([{ rowNumber: 10 }]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 1243, treatment: "DISCARDED", reason: "exact_duplicate" },
    ]);
    expect(plan.counts).toEqual({
      read: 2,
      loaded: 1,
      discarded: 1,
      pending: 0,
    });
  });

  it("sends every row of a conflicting duplicate to pending and stores none", () => {
    const plan = planReceivables(
      [
        receivableRow(20, { id_titulo: "900001", parcela: "1/3" }),
        receivableRow(2366, {
          id_titulo: "900001",
          parcela: "01/03",
          valor: "999,99",
        }),
      ],
      context,
    );

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 20, treatment: "PENDING", reason: "conflicting_duplicate" },
      {
        rowNumber: 2366,
        treatment: "PENDING",
        reason: "conflicting_duplicate",
      },
    ]);
  });

  it("loads a duplicate written in other formats once and discards the copy (RN-16)", () => {
    const plan = planReceivables(
      [
        receivableRow(40, { id_titulo: "900002" }),
        receivableRow(41, {
          id_titulo: "900002",
          id_cliente: " c0021 ",
          parcela: "01/03",
          valor: "R$ 2.358,78",
          status: " Pago ",
        }),
      ],
      context,
    );

    expect(plan.receivables).toMatchObject([
      { rowNumber: 40, number: 900_002 },
    ]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 41, treatment: "DISCARDED", reason: "exact_duplicate" },
    ]);
    expect(plan.counts).toEqual({
      read: 2,
      loaded: 1,
      discarded: 1,
      pending: 0,
    });
  });

  it("sends every row of a number repeated with another installment to pending, because the number is unique (ADR 0002)", () => {
    const plan = planReceivables(
      [
        receivableRow(42, { id_titulo: "900003", parcela: "1/3" }),
        receivableRow(43, {
          id_titulo: "900003",
          parcela: "2/3",
          data_vencimento: "01/03/2025",
        }),
      ],
      context,
    );

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 42, treatment: "PENDING", reason: "conflicting_duplicate" },
      { rowNumber: 43, treatment: "PENDING", reason: "conflicting_duplicate" },
    ]);
  });

  it("loads a receivable reversed later in the file and discards only the reversal (RN-01, RN-17)", () => {
    const plan = planReceivables(
      [
        receivableRow(50, { id_titulo: "900004" }),
        receivableRow(51, {
          id_titulo: "900004",
          status: "Estornado",
          valor: "-2358,78",
        }),
      ],
      context,
    );

    expect(plan.receivables).toMatchObject([
      { rowNumber: 50, number: 900_004 },
    ]);
    expect(plan.issues).toMatchObject([
      {
        rowNumber: 51,
        treatment: "DISCARDED",
        reason: "reversed_receivable",
      },
    ]);
    expect(plan.counts).toEqual({
      read: 2,
      loaded: 1,
      discarded: 1,
      pending: 0,
    });
  });

  it("discards every row of an ERP number repeated with different values as ERP wins (RN-09)", () => {
    const plan = planReceivables(
      [
        receivableRow(60, { id_titulo: "900500" }),
        receivableRow(61, { id_titulo: "900500", valor: "999,99" }),
      ],
      context,
    );

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 60, treatment: "DISCARDED", reason: "erp_wins" },
      { rowNumber: 61, treatment: "DISCARDED", reason: "erp_wins" },
    ]);
  });

  it("discards a reversed receivable (RN-01, RN-17)", () => {
    const plan = planReceivables(
      [receivableRow(8309, { status: "Estornado", valor: "-1200,00" })],
      context,
    );

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      {
        rowNumber: 8309,
        treatment: "DISCARDED",
        reason: "reversed_receivable",
      },
    ]);
  });

  it("counts an exact copy of a reversed row as a duplicate, by rule order", () => {
    const reversed = { status: "Estornado", valor: "-1200,00" };
    const plan = planReceivables(
      [receivableRow(30, reversed), receivableRow(31, reversed)],
      context,
    );

    expect(plan.issues).toMatchObject([
      { rowNumber: 30, reason: "reversed_receivable" },
      { rowNumber: 31, reason: "exact_duplicate" },
    ]);
  });

  it.each([
    ["number", { id_titulo: "89A007" }],
    ["issue date", { data_emissao: "31/31/2025" }],
    ["due date", { data_vencimento: "abc" }],
    ["payment date", { data_pagamento: "99/99/99" }],
    ["amount", { valor: "1.234" }],
    ["installment", { parcela: "4/3" }],
    ["status", { status: "cancelado" }],
    ["order number", { num_pedido: "pedido 1" }],
  ])("sends a row with an unreadable %s to pending", (_field, overrides) => {
    const plan = planReceivables([receivableRow(40, overrides)], context);

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 40, treatment: "PENDING", reason: "unreadable_value" },
    ]);
  });

  it.each([
    ["a number above the Int range", { id_titulo: "3000000000" }],
    ["an order number above the Int range", { num_pedido: "3000000000" }],
    ["an amount above the Int range in cents", { valor: "R$ 30.000.000,00" }],
    [
      "a negative amount without reversal",
      { valor: "-150,00", status: "pago" },
    ],
  ])("sends a row with %s to pending as unreadable", (_case, overrides) => {
    const plan = planReceivables([receivableRow(41, overrides)], context);

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 41, treatment: "PENDING", reason: "unreadable_value" },
    ]);
  });

  it("keeps an amount at the edge of the Int range", () => {
    const plan = planReceivables(
      [receivableRow(42, { valor: "21474836,47" })],
      context,
    );

    expect(plan.receivables).toMatchObject([
      { rowNumber: 42, amountCents: 2_147_483_647 },
    ]);
  });

  it.each([
    ["issued before October", "10/09/2026"],
    ["issued in October", "05/10/2026"],
  ])(
    "discards a number stored from the ERP %s as ERP wins (RN-09)",
    (_case, issued) => {
      const plan = planReceivables(
        [receivableRow(50, { id_titulo: "900500", data_emissao: issued })],
        context,
      );

      expect(plan.receivables).toEqual([]);
      expect(plan.issues).toMatchObject([
        { rowNumber: 50, treatment: "DISCARDED", reason: "erp_wins" },
      ]);
    },
  );

  it("sends an October receivable missing from the ERP to pending", () => {
    const plan = planReceivables(
      [receivableRow(60, { id_titulo: "900700", data_emissao: "01/10/2026" })],
      context,
    );

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      { rowNumber: 60, treatment: "PENDING", reason: "october_not_in_erp" },
    ]);
  });

  it("stores the legacy order number of a receivable issued on 2026-09-30", () => {
    const plan = planReceivables(
      [receivableRow(70, { data_emissao: "30/09/2026" })],
      context,
    );

    expect(plan.receivables).toMatchObject([
      { rowNumber: 70, legacyOrderNumber: 40480 },
    ]);
    expect(plan.receivables[0]).not.toHaveProperty("erpOrderNumber");
  });

  it("zero-pads a 3-digit code that matches the order's customer and records the correction", () => {
    const plan = planReceivables(
      [receivableRow(80, { id_cliente: "C004", num_pedido: "40490" })],
      context,
    );

    expect(plan.receivables).toMatchObject([
      { rowNumber: 80, customerCode: "C0004" },
    ]);
    expect(plan.issues).toEqual([
      {
        rowNumber: 80,
        treatment: "CORRECTED",
        reason: "customer_code_rewritten",
        originalValue: "C004",
        correctedValue: "C0004",
      },
    ]);
    expect(plan.counts.loaded).toBe(1);
  });

  it.each([
    ["belongs to another customer", "40491"],
    ["has two customers", "40492"],
    ["is not in the orders sheet", "41999"],
  ])(
    "sends a 3-digit code to pending when the order %s",
    (_case, orderNumber) => {
      const plan = planReceivables(
        [receivableRow(81, { id_cliente: "C004", num_pedido: orderNumber })],
        context,
      );

      expect(plan.receivables).toEqual([]);
      expect(plan.issues).toMatchObject([
        { rowNumber: 81, treatment: "PENDING", reason: "code_order_mismatch" },
      ]);
    },
  );

  it("takes a missing customer from the order's single customer and records the correction", () => {
    const plan = planReceivables(
      [receivableRow(416, { id_cliente: "" })],
      context,
    );

    expect(plan.receivables).toMatchObject([
      { rowNumber: 416, customerCode: "C0021" },
    ]);
    expect(plan.issues).toEqual([
      {
        rowNumber: 416,
        treatment: "CORRECTED",
        reason: "customer_from_order",
        originalValue: "",
        correctedValue: "C0021",
      },
    ]);
  });

  it.each([
    ["has two customers", "40492"],
    ["is not in the orders sheet", "41999"],
    ["is empty", ""],
  ])(
    "sends a missing customer to pending when the order %s",
    (_case, orderNumber) => {
      const plan = planReceivables(
        [receivableRow(417, { id_cliente: "", num_pedido: orderNumber })],
        context,
      );

      expect(plan.receivables).toEqual([]);
      expect(plan.issues).toMatchObject([
        {
          rowNumber: 417,
          treatment: "PENDING",
          reason: "no_single_order_customer",
        },
      ]);
    },
  );

  it("sends an unreadable customer code to pending", () => {
    const plan = planReceivables(
      [receivableRow(90, { id_cliente: "X12" })],
      context,
    );

    expect(plan.issues).toMatchObject([
      { rowNumber: 90, treatment: "PENDING", reason: "unreadable_value" },
    ]);
  });

  it("sends a customer that is not in the ERP to pending", () => {
    const plan = planReceivables(
      [receivableRow(91, { id_cliente: "C0999" })],
      context,
    );

    expect(plan.receivables).toEqual([]);
    expect(plan.issues).toMatchObject([
      {
        rowNumber: 91,
        treatment: "PENDING",
        reason: "customer_not_in_erp",
        originalValue: "C0999",
      },
    ]);
  });

  it("loads a lowercase code as a format conversion, without an issue", () => {
    const plan = planReceivables(
      [receivableRow(92, { id_cliente: "c0021" })],
      context,
    );

    expect(plan.receivables).toMatchObject([
      { rowNumber: 92, customerCode: "C0021" },
    ]);
    expect(plan.issues).toEqual([]);
  });

  it("accounts for every row: read = loaded + discarded + pending (RN-16)", () => {
    const plan = planReceivables(
      [
        receivableRow(2),
        receivableRow(3),
        receivableRow(4, { id_titulo: "894008", status: "Estornado" }),
        receivableRow(5, { id_titulo: "900500" }),
        receivableRow(6, { id_titulo: "894009", id_cliente: "C004" }),
        receivableRow(7, {
          id_titulo: "894010",
          id_cliente: "",
          num_pedido: "40480",
        }),
      ],
      context,
    );

    expect(plan.counts).toEqual({
      read: 6,
      loaded: 2,
      discarded: 3,
      pending: 1,
    });
  });
});
