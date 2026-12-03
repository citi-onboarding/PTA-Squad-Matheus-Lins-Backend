import { describe, expect, it } from "vitest";

import {
  ORDER_COLUMNS,
  planOrders,
  receivableTotalsByOrder,
} from "./history-load.orders.js";
import type {
  OrderColumn,
  OrderLineRow,
  OrdersContext,
} from "./history-load.orders.js";
import type { LegacyReceivable } from "./history-load.receivables.js";

const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

const baseCells: Record<OrderColumn, string> = {
  "Nº Pedido": "40480",
  Data: "2025-01-02",
  Cliente: "C0021",
  Vendedor: "Patricia Lins",
  Produto: "P00005",
  Descrição: "Cabo flexivel 2,5mm 100m",
  Qtd: "3",
  Un: "RL",
  "Preço Unit.": "60.87",
  Total: "",
  Status: "Faturado",
};

function orderRow(
  rowNumber: number,
  overrides: Partial<Record<OrderColumn, string>> = {},
): OrderLineRow {
  const cells = { ...baseCells, ...overrides };
  return {
    rowNumber,
    rawLine: ORDER_COLUMNS.map((column) => cells[column]).join(";"),
    cells,
  };
}

const blankRow = (rowNumber: number): OrderLineRow => ({
  rowNumber,
  rawLine: ORDER_COLUMNS.map(() => "").join(";"),
  cells: Object.fromEntries(
    ORDER_COLUMNS.map((column) => [column, ""]),
  ) as Record<OrderColumn, string>,
});

const context: OrdersContext = {
  erpCustomers: [
    {
      code: "C0021",
      legalName: "Alfa Materiais Eletricos LTDA",
      sellerCode: "V01",
    },
    { code: "C0042", legalName: "ELETRICA BOA VISTA LTDA", sellerCode: "V03" },
    { code: "C0050", legalName: "Gama Comercio", sellerCode: "V02" },
    { code: "C0051", legalName: "Gama Comercio", sellerCode: "V02" },
  ],
  customerMappings: new Map([["C0099", "C0021"]]),
  erpProducts: [
    { code: "P00005", description: "Cabo flexivel 2,5mm 100m", unit: "RL" },
    { code: "P00007", description: "Disjuntor bipolar 40A", unit: "UN" },
    { code: "P00017", description: "Tomada 2P+T 10A", unit: "UN" },
    { code: "P00051", description: "Luminaria LED 18W", unit: "UN" },
    { code: "P00052", description: "Interruptor simples", unit: "UN" },
    { code: "P00060", description: "Fita isolante 20m", unit: "UN" },
    { code: "P00061", description: "Fita isolante 20m", unit: "UN" },
  ],
  receivablesByOrder: new Map(),
};

const plan = (rows: OrderLineRow[], overrides: Partial<OrdersContext> = {}) =>
  planOrders(rows, { ...context, ...overrides });

describe("F11 / US-011 legacy orders planner", () => {
  describe("one format (spec: Legacy order lines are stored in one format)", () => {
    it("converts date, price, quantity, and status, and keeps the original row text", () => {
      const row = orderRow(5, {
        Data: "08.01.2025",
        "Preço Unit.": "60.87",
        Qtd: "3",
        Status: "faturado ",
      });

      const result = plan([row]);

      expect(result.lines).toEqual([
        {
          rowNumber: 5,
          orderNumber: 40480,
          orderedAt: recifeMidnight("2025-01-08"),
          customerCode: "C0021",
          sellerCode: "V01",
          legacySellerName: "Patrícia Lins",
          productCode: "P00005",
          quantity: 3,
          unitPriceCents: 6087,
          totalCents: 18261,
          status: "INVOICED",
          rowText: row.rawLine,
        },
      ]);
      expect(result.issues).toEqual([]);
      expect(result.counts).toEqual({
        read: 1,
        loaded: 1,
        discarded: 0,
        pending: 0,
      });
    });

    it.each([
      ["2025-01-07T00:00:00", "2025-01-07"],
      ["07/01/2025", "2025-01-07"],
      ["08.01.2025", "2025-01-08"],
    ])("reads the order date %j as %s", (text, date) => {
      const [line] = plan([orderRow(5, { Data: text })]).lines;
      expect(line?.orderedAt).toEqual(recifeMidnight(date));
    });

    it("recalculates the total as quantity × unit price and ignores the Total column", () => {
      const [line] = plan([
        orderRow(5, { Qtd: "4", "Preço Unit.": "125", Total: "999" }),
      ]).lines;

      expect(line).toMatchObject({
        quantity: 4,
        unitPriceCents: 12500,
        totalCents: 50000,
      });
    });

    it("reads `2,0` as 2 as a format conversion, without a load issue", () => {
      const row = orderRow(27, { Qtd: "2,0" });

      const result = plan([row]);

      expect(result.lines).toEqual([
        expect.objectContaining({ quantity: 2, rowText: row.rawLine }),
      ]);
      expect(result.issues).toEqual([]);
    });

    it("reads `19 un` as 19 when the unit is the product unit", () => {
      const result = plan([
        orderRow(28, { Produto: "P00051", Qtd: "19 un", Un: "UN" }),
      ]);

      expect(result.lines).toEqual([expect.objectContaining({ quantity: 19 })]);
      expect(result.issues).toEqual([]);
    });

    it("sends `19 cx` to pending when the product unit is UN", () => {
      const result = plan([orderRow(28, { Produto: "P00051", Qtd: "19 cx" })]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 28,
          treatment: "PENDING",
          reason: "unreadable_quantity",
        }),
      ]);
    });

    it("sends an unknown status to pending", () => {
      const result = plan([orderRow(30, { Status: "devolvido" })]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 30,
          treatment: "PENDING",
          reason: "unknown_status",
        }),
      ]);
    });

    it.each<[string, Partial<Record<OrderColumn, string>>, string]>([
      ["order number", { "Nº Pedido": "40A80" }, "40A80"],
      ["date", { Data: "31/31/2025" }, "31/31/2025"],
      ["price", { "Preço Unit.": "abc" }, "abc"],
      ["negative price", { "Preço Unit.": "-10.00" }, "-10.00"],
      ["quantity with decimals", { Qtd: "2,5" }, "2,5"],
      ["zero quantity", { Qtd: "0" }, "0"],
      [
        "quantity outside the Int range",
        { Qtd: "3000000000" },
        "3000000000 × 60.87",
      ],
      [
        "total outside the Int range",
        { Qtd: "100000", "Preço Unit.": "50000" },
        "100000 × 50000",
      ],
      [
        "line total of the spec outside the Int range",
        { Qtd: "3000000", "Preço Unit.": "1000.00" },
        "3000000 × 1000.00",
      ],
    ])(
      "sends an unreadable %s to pending with the cell that failed",
      (_label, overrides, originalValue) => {
        const result = plan([orderRow(31, overrides)]);

        expect(result.lines).toEqual([]);
        expect(result.issues).toEqual([
          {
            rowNumber: 31,
            treatment: "PENDING",
            reason: "unreadable_value",
            originalValue,
          },
        ]);
        expect(result.counts).toEqual({
          read: 1,
          loaded: 0,
          discarded: 0,
          pending: 1,
        });
      },
    );
  });

  describe("customers and products (spec: linked to ERP customers and products)", () => {
    it("links a company name that matches exactly one ERP customer and records the correction", () => {
      const result = plan([
        orderRow(8, {
          Cliente: "Elétrica  Boa Vista LTDA",
          Vendedor: "Juliana",
        }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({ customerCode: "C0042", sellerCode: "V03" }),
      ]);
      expect(result.issues).toEqual([
        {
          rowNumber: 8,
          treatment: "CORRECTED",
          reason: "customer_by_name",
          originalValue: "Elétrica  Boa Vista LTDA",
          correctedValue: "C0042",
        },
      ]);
    });

    it("reads a customer code through the customer-register mapping", () => {
      const [line] = plan([orderRow(9, { Cliente: "C0099" })]).lines;
      expect(line?.customerCode).toBe("C0021");
    });

    it("reads a lowercase customer code as a format conversion", () => {
      const result = plan([orderRow(9, { Cliente: " c0021 " })]);

      expect(result.lines).toEqual([
        expect.objectContaining({ customerCode: "C0021" }),
      ]);
      expect(result.issues).toEqual([]);
    });

    it("sends a customer code the ERP does not have to pending", () => {
      const result = plan([orderRow(10, { Cliente: "C0777" })]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 10,
          treatment: "PENDING",
          reason: "customer_not_in_erp",
          originalValue: "C0777",
        }),
      ]);
    });

    it.each(["Gama Comercio", "Empresa Desconhecida SA", ""])(
      "sends the customer %j without a single ERP match to pending",
      (customer) => {
        const result = plan([orderRow(11, { Cliente: customer })]);

        expect(result.lines).toEqual([]);
        expect(result.issues).toEqual([
          expect.objectContaining({
            rowNumber: 11,
            treatment: "PENDING",
            reason: "no_single_erp_customer",
          }),
        ]);
      },
    );

    it("links an empty product code by a description that matches exactly one ERP product", () => {
      const result = plan([
        orderRow(188, {
          Produto: "",
          Descrição: "luminária  led 18w",
          Un: "UN",
        }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({ productCode: "P00051" }),
      ]);
      expect(result.issues).toEqual([
        {
          rowNumber: 188,
          treatment: "CORRECTED",
          reason: "product_by_description",
          originalValue: "luminária  led 18w",
          correctedValue: "P00051",
        },
      ]);
    });

    it.each(["Fita isolante 20m", "Produto que nao existe", ""])(
      "sends the description %j without a single ERP match to pending",
      (description) => {
        const result = plan([
          orderRow(189, { Produto: "", Descrição: description }),
        ]);

        expect(result.lines).toEqual([]);
        expect(result.issues).toEqual([
          expect.objectContaining({
            rowNumber: 189,
            treatment: "PENDING",
            reason: "no_single_erp_product",
          }),
        ]);
      },
    );

    it("links a product the ERP has, whatever its description in the row", () => {
      const result = plan([
        orderRow(190, {
          Produto: "P00007",
          Descrição: "outra coisa",
          Qtd: "1",
        }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({ productCode: "P00007" }),
      ]);
      expect(result.issues).toEqual([]);
    });

    it("sends a product code the ERP does not have to pending", () => {
      const result = plan([orderRow(191, { Produto: "P09999" })]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 191,
          treatment: "PENDING",
          reason: "product_not_in_erp",
          originalValue: "P09999",
        }),
      ]);
    });
  });

  describe("seller (spec: take the customer's ERP seller)", () => {
    it("stores the customer's ERP seller and the translated nickname", () => {
      const result = plan([
        orderRow(12, { Cliente: "C0042", Vendedor: "Paty" }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({
          sellerCode: "V03",
          legacySellerName: "Patrícia Lins",
        }),
      ]);
      expect(result.issues).toEqual([]);
    });

    it("keeps a line with an unknown nickname loaded and records the nickname", () => {
      const result = plan([orderRow(13, { Vendedor: "Zé" })]);

      expect(result.lines).toEqual([
        expect.objectContaining({ sellerCode: "V01", legacySellerName: null }),
      ]);
      expect(result.issues).toEqual([
        {
          rowNumber: 13,
          treatment: "CORRECTED",
          reason: "unknown_seller_nickname",
          originalValue: "Zé",
          correctedValue: "V01",
        },
      ]);
      expect(result.counts).toEqual({
        read: 1,
        loaded: 1,
        discarded: 0,
        pending: 0,
      });
    });
  });

  describe("duplicates, blank and total rows (spec: stored once)", () => {
    it("stores an exact copy once and discards the copy", () => {
      const original = orderRow(2407, {
        "Nº Pedido": "41241",
        Produto: "P00052",
        Un: "UN",
      });
      const copy = orderRow(2408, {
        "Nº Pedido": "41241",
        Produto: "P00052",
        Un: "UN",
        Data: "02/01/2025",
      });

      const result = plan([original, copy]);

      expect(result.lines).toEqual([
        expect.objectContaining({ rowNumber: 2407 }),
      ]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 2408,
          treatment: "DISCARDED",
          reason: "exact_duplicate",
        }),
      ]);
      expect(result.counts).toEqual({
        read: 2,
        loaded: 1,
        discarded: 1,
        pending: 0,
      });
    });

    it("sends every line of the same order and product with other values to pending", () => {
      const result = plan([
        orderRow(202, { "Nº Pedido": "40541", Produto: "P00017", Qtd: "10" }),
        orderRow(203, { "Nº Pedido": "40541", Produto: "P00017", Qtd: "12" }),
        orderRow(204, { "Nº Pedido": "40541", Produto: "P00005", Qtd: "1" }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({ rowNumber: 204 }),
      ]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 202,
          treatment: "PENDING",
          reason: "conflicting_duplicate",
        }),
        expect.objectContaining({
          rowNumber: 203,
          treatment: "PENDING",
          reason: "conflicting_duplicate",
        }),
      ]);
    });

    it("finds the conflict through a product linked by its description", () => {
      const result = plan([
        orderRow(210, { "Nº Pedido": "40600", Produto: "P00051", Qtd: "5" }),
        orderRow(211, {
          "Nº Pedido": "40600",
          Produto: "",
          Descrição: "Luminaria LED 18W",
          Qtd: "6",
        }),
      ]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rowNumber: 210,
            reason: "conflicting_duplicate",
          }),
          expect.objectContaining({
            rowNumber: 211,
            reason: "conflicting_duplicate",
          }),
        ]),
      );
      expect(result.counts.pending).toBe(2);
    });

    it("discards a copy that writes the seller with another nickname of the same seller", () => {
      const result = plan([
        orderRow(300, {
          "Nº Pedido": "40600",
          Produto: "P00017",
          Vendedor: "Paty",
        }),
        orderRow(301, {
          "Nº Pedido": "40600",
          Produto: "P00017",
          Vendedor: "Patrícia",
        }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({ rowNumber: 300, productCode: "P00017" }),
      ]);
      expect(result.issues).toEqual([
        {
          rowNumber: 301,
          treatment: "DISCARDED",
          reason: "exact_duplicate",
        },
      ]);
      expect(result.counts).toEqual({
        read: 2,
        loaded: 1,
        discarded: 1,
        pending: 0,
      });
    });

    it("discards a copy that writes the customer as a name and the product as a description, without its corrections", () => {
      const result = plan([
        orderRow(310, {
          "Nº Pedido": "40610",
          Cliente: "C0042",
          Produto: "P00051",
          Descrição: "Luminaria LED 18W",
          Un: "UN",
        }),
        orderRow(311, {
          "Nº Pedido": "40610",
          Cliente: "Elétrica Boa Vista LTDA",
          Produto: "",
          Descrição: "luminária led 18w",
          Un: "UN",
        }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({
          rowNumber: 310,
          customerCode: "C0042",
          productCode: "P00051",
        }),
      ]);
      expect(result.issues).toEqual([
        {
          rowNumber: 311,
          treatment: "DISCARDED",
          reason: "exact_duplicate",
        },
      ]);
    });

    it("discards a text-identical copy of an unreadable row and keeps the first one pending", () => {
      const result = plan([
        orderRow(320, { "Nº Pedido": "40620", Data: "31/31/2025" }),
        orderRow(321, { "Nº Pedido": "40620", Data: "31/31/2025" }),
      ]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 320,
          treatment: "PENDING",
          reason: "unreadable_value",
        }),
        expect.objectContaining({
          rowNumber: 321,
          treatment: "DISCARDED",
          reason: "exact_duplicate",
        }),
      ]);
    });

    it("keeps a real difference in conflict even when the nicknames are of the same seller", () => {
      const result = plan([
        orderRow(330, {
          "Nº Pedido": "40630",
          Produto: "P00017",
          Vendedor: "Paty",
          "Preço Unit.": "10.00",
        }),
        orderRow(331, {
          "Nº Pedido": "40630",
          Produto: "P00017",
          Vendedor: "Patrícia",
          "Preço Unit.": "12.00",
        }),
      ]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        {
          rowNumber: 330,
          treatment: "PENDING",
          reason: "conflicting_duplicate",
          originalValue: "40630|P00017",
        },
        {
          rowNumber: 331,
          treatment: "PENDING",
          reason: "conflicting_duplicate",
          originalValue: "40630|P00017",
        },
      ]);
    });

    it("discards a blank row", () => {
      const result = plan([blankRow(14)]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 14,
          treatment: "DISCARDED",
          reason: "blank_row",
        }),
      ]);
    });

    it.each<[string, Partial<Record<OrderColumn, string>>]>([
      ["TOTAL in the order number", { "Nº Pedido": "TOTAL" }],
      [
        "a cell starting with total",
        { "Nº Pedido": "", Cliente: "Total geral" },
      ],
    ])("discards a total row with %s", (_label, overrides) => {
      const result = plan([orderRow(15400, overrides)]);

      expect(result.lines).toEqual([]);
      expect(result.issues).toEqual([
        expect.objectContaining({
          rowNumber: 15400,
          treatment: "DISCARDED",
          reason: "total_row",
        }),
      ]);
    });
  });

  describe("cancelled orders (spec: kept and excluded from sales)", () => {
    it("stores cancelled lines as CANCELLED and leaves them out of the sales total", () => {
      const result = plan([
        orderRow(5, {
          "Nº Pedido": "40480",
          Qtd: "2",
          "Preço Unit.": "100.00",
        }),
        orderRow(49, {
          "Nº Pedido": "40494",
          Produto: "P00017",
          Qtd: "3",
          "Preço Unit.": "50.00",
          Status: "Cancelado",
        }),
      ]);

      expect(result.lines).toEqual([
        expect.objectContaining({ orderNumber: 40480, status: "INVOICED" }),
        expect.objectContaining({
          orderNumber: 40494,
          status: "CANCELLED",
          totalCents: 15000,
        }),
      ]);
      expect(result.salesTotalCents).toBe(20000);
    });
  });

  describe("counts (spec: Every legacy row is accounted for)", () => {
    it("closes read = loaded + discarded + pending, with corrections counted as loaded", () => {
      const result = plan([
        orderRow(5),
        orderRow(6, {
          "Nº Pedido": "40481",
          Cliente: "Elétrica Boa Vista LTDA",
        }),
        orderRow(7, { "Nº Pedido": "40482", Vendedor: "Zé" }),
        orderRow(8, { "Nº Pedido": "40482", Vendedor: "Zé" }),
        orderRow(9, { "Nº Pedido": "40483", Status: "devolvido" }),
        blankRow(10),
      ]);

      expect(result.counts).toEqual({
        read: 6,
        loaded: 3,
        discarded: 2,
        pending: 1,
      });
      expect(result.lines).toHaveLength(3);
    });
  });

  describe("suspicious quantities (spec: corrected only when receivables confirm it)", () => {
    // P00051 sells 20, 25, and 30 units elsewhere: median 27.5, so above 275 is suspicious.
    const usualLines = [
      orderRow(100, {
        "Nº Pedido": "40900",
        Produto: "P00051",
        Qtd: "20",
        "Preço Unit.": "10.00",
      }),
      orderRow(101, {
        "Nº Pedido": "40901",
        Produto: "P00051",
        Qtd: "25",
        "Preço Unit.": "10.00",
      }),
      orderRow(102, {
        "Nº Pedido": "40902",
        Produto: "P00051",
        Qtd: "30",
        "Preço Unit.": "10.00",
      }),
    ];

    const order41115 = (quantity: string) => [
      orderRow(2007, {
        "Nº Pedido": "41115",
        Produto: "P00051",
        Qtd: quantity,
        "Preço Unit.": "10.00",
      }),
      orderRow(2008, {
        "Nº Pedido": "41115",
        Produto: "P00005",
        Qtd: "2",
        "Preço Unit.": "50.00",
      }),
    ];

    const receivables = (totalCents: number, count: number) =>
      new Map([[41115, { totalCents, count }]]);

    const lineAt = (result: ReturnType<typeof plan>, rowNumber: number) =>
      result.lines.find((line) => line.rowNumber === rowNumber);

    it("loads line 2007 without the extra zeros when the order's receivables confirm 25", () => {
      // 25 × R$ 10,00 + 2 × R$ 50,00 = R$ 350,00
      const result = plan([...usualLines, ...order41115("2500")], {
        receivablesByOrder: receivables(35000, 3),
      });

      expect(lineAt(result, 2007)).toMatchObject({
        quantity: 25,
        totalCents: 25000,
      });
      expect(result.issues).toEqual([
        {
          rowNumber: 2007,
          treatment: "CORRECTED",
          reason: "quantity_corrected",
          originalValue: "2500",
          correctedValue: "25",
        },
      ]);
      expect(result.counts.pending).toBe(0);
    });

    it("keeps the typed quantity when the receivables confirm it", () => {
      // 2500 × R$ 10,00 + 2 × R$ 50,00 = R$ 25.100,00
      const result = plan([...usualLines, ...order41115("2500")], {
        receivablesByOrder: receivables(2510000, 2),
      });

      expect(lineAt(result, 2007)).toMatchObject({ quantity: 2500 });
      expect(result.issues).toEqual([]);
    });

    it("keeps the typed quantity when the order has no spreadsheet receivables", () => {
      const result = plan([...usualLines, ...order41115("2500")]);

      expect(lineAt(result, 2007)).toMatchObject({ quantity: 2500 });
      expect(result.issues).toEqual([]);
      expect(result.counts.pending).toBe(0);
    });

    it("accepts a difference of one cent per receivable", () => {
      const result = plan([...usualLines, ...order41115("2500")], {
        receivablesByOrder: receivables(35003, 3),
      });

      expect(lineAt(result, 2007)).toMatchObject({ quantity: 25 });
    });

    it("does not accept more than one cent per receivable", () => {
      const result = plan([...usualLines, ...order41115("2500")], {
        receivablesByOrder: receivables(35004, 3),
      });

      expect(lineAt(result, 2007)).toMatchObject({ quantity: 2500 });
      expect(result.issues).toEqual([]);
    });

    it("never divides a quantity that is not an exact multiple", () => {
      // 250 × R$ 10,00 + R$ 100,00 would match a truncated 2503 / 10
      const result = plan([...usualLines, ...order41115("2503")], {
        receivablesByOrder: receivables(260000, 1),
      });

      expect(lineAt(result, 2007)).toMatchObject({ quantity: 2503 });
      expect(result.issues).toEqual([]);
    });

    it("leaves a quantity up to 10 times the median unchanged even if receivables match less", () => {
      // 200 is not above 275; 20 × R$ 10,00 + R$ 100,00 = R$ 300,00 must not matter
      const result = plan([...usualLines, ...order41115("200")], {
        receivablesByOrder: receivables(30000, 1),
      });

      expect(lineAt(result, 2007)).toMatchObject({ quantity: 200 });
      expect(result.issues).toEqual([]);
    });
  });
});

describe("F11 / US-011 receivable totals per legacy order", () => {
  const receivable = (
    rowNumber: number,
    legacyOrderNumber: number | null,
    amountCents: number,
  ): LegacyReceivable => ({
    rowNumber,
    number: 900000 + rowNumber,
    customerCode: "C0021",
    legacyOrderNumber,
    installment: "1/2",
    amountCents,
    issuedAt: recifeMidnight("2025-01-02"),
    dueAt: recifeMidnight("2025-02-02"),
    paidAt: null,
    status: "PAID",
    legacyRowText: "",
  });

  it("adds the loaded spreadsheet receivables of each legacy order and counts them", () => {
    const totals = receivableTotalsByOrder([
      receivable(1, 41115, 20000),
      receivable(2, 41115, 15000),
      receivable(3, 40480, 9000),
      receivable(4, null, 50000),
    ]);

    expect(totals).toEqual(
      new Map([
        [41115, { totalCents: 35000, count: 2 }],
        [40480, { totalCents: 9000, count: 1 }],
      ]),
    );
  });
});
