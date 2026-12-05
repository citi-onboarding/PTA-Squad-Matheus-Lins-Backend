import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BOM,
  CUSTOMER_HEADER,
  ORDER_HEADER,
  RECEIVABLE_HEADER,
  writeCsv as writeCsvIn,
  writeWorkbook as writeWorkbookIn,
} from "../../../tests/support/legacy-files.js";
import {
  HistoryFileError,
  orderRowSchema,
  readCustomerRegister,
  readLegacyOrders,
  readReceivables,
  receivableRowSchema,
  registerRowSchema,
} from "./history-load.readers.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "history-load-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const writeWorkbook = (
  file: string,
  headerRow: number,
  header: readonly string[],
  rows: readonly (readonly ExcelJS.CellValue[])[],
) => writeWorkbookIn(dir, file, headerRow, header, rows);

const writeCsv = (content: string) => writeCsvIn(dir, content);

const FIRST_LINE =
  "894007;C0021;40480;1/3;2358,78;02/01/2025;01/02/2025;30/01/2025;pago";
const SECOND_LINE =
  "894008;c004;40490;1 de 3;R$ 325,50;45661;04-01-2025;;Em aberto";

describe("F11 / US-011 legacy file readers", () => {
  describe("customer register", () => {
    it("reads every row below the row-3 header as text, with spreadsheet row numbers", async () => {
      const path = await writeWorkbook(
        "Clientes - Comercial.xlsx",
        3,
        CUSTOMER_HEADER,
        [
          [
            "C0021",
            "Empresa Alfa Ltda",
            "00.000.000/0001-00",
            "Recife - PE",
            "Construção",
            "Paty",
            "R$ 10.000,00",
            "Ativo",
            "Contato Teste",
            "81 0000-0000",
            new Date("2026-01-05T10:00:00.000Z"),
          ],
          [],
          ["", "Empresa Beta Ltda", "", "", "", "", "187 mil", "Prospect"],
          ["TOTAL", "", "", "", "", "", 235000],
        ],
      );

      const rows = await readCustomerRegister(path);

      expect(rows.map(({ rowNumber }) => rowNumber)).toEqual([4, 5, 6, 7]);
      expect(rows[0]).toMatchObject({
        rowNumber: 4,
        code: "C0021",
        legalName: "Empresa Alfa Ltda",
        status: "Ativo",
      });
      expect(rows[0]?.cells).toHaveLength(11);
      expect(rows[0]?.cells[10]).toMatch(/^2026-01-05/);
      expect(rows[1]).toEqual({
        rowNumber: 5,
        code: "",
        legalName: "",
        status: "",
        cells: Array.from({ length: 11 }, () => ""),
      });
      expect(rows[2]).toMatchObject({
        code: "",
        legalName: "Empresa Beta Ltda",
        status: "Prospect",
      });
      expect(rows[3]?.code).toBe("TOTAL");
      expect(rows[3]?.cells[6]).toBe("235000");
    });

    it("rejects a register without the code column", async () => {
      const path = await writeWorkbook(
        "Clientes - Comercial.xlsx",
        3,
        CUSTOMER_HEADER.filter((name) => name !== "Cód."),
        [],
      );

      await expect(readCustomerRegister(path)).rejects.toMatchObject({
        name: "HistoryFileError",
        file: "Clientes - Comercial.xlsx",
        message: expect.stringContaining("Cód.") as unknown,
      });
    });
  });

  describe("orders sheet", () => {
    it("reads every column of each line below the row-4 header as text, with the row text", async () => {
      const path = await writeWorkbook(
        "Pedidos 2025-2026 - Comercial.xlsx",
        4,
        ORDER_HEADER,
        [
          [
            40480,
            new Date("2025-01-02T00:00:00.000Z"),
            "C0021",
            "Paty",
            "P00005",
            "Cabo",
            2,
            "UN",
            60.87,
            { formula: "G5*I5" },
            "Faturado",
          ],
          [
            40481,
            "07/01/2025",
            "Empresa Beta Ltda",
            "Carla",
            null,
            "Luminaria LED 18W",
            "19 un",
            "UN",
            125,
            null,
            "Cancelado ",
          ],
          [40482, null, { richText: [{ text: "C00" }, { text: "22" }] }],
        ],
      );

      const rows = await readLegacyOrders(path);

      expect(rows).toEqual([
        {
          rowNumber: 5,
          rawLine:
            "40480;2025-01-02;C0021;Paty;P00005;Cabo;2;UN;60.87;;Faturado",
          cells: {
            "Nº Pedido": "40480",
            Data: "2025-01-02",
            Cliente: "C0021",
            Vendedor: "Paty",
            Produto: "P00005",
            Descrição: "Cabo",
            Qtd: "2",
            Un: "UN",
            "Preço Unit.": "60.87",
            Total: "",
            Status: "Faturado",
          },
        },
        {
          rowNumber: 6,
          rawLine:
            "40481;07/01/2025;Empresa Beta Ltda;Carla;;Luminaria LED 18W;19 un;UN;125;;Cancelado ",
          cells: {
            "Nº Pedido": "40481",
            Data: "07/01/2025",
            Cliente: "Empresa Beta Ltda",
            Vendedor: "Carla",
            Produto: "",
            Descrição: "Luminaria LED 18W",
            Qtd: "19 un",
            Un: "UN",
            "Preço Unit.": "125",
            Total: "",
            Status: "Cancelado ",
          },
        },
        {
          rowNumber: 7,
          rawLine: "40482;;C0022;;;;;;;;",
          cells: {
            "Nº Pedido": "40482",
            Data: "",
            Cliente: "C0022",
            Vendedor: "",
            Produto: "",
            Descrição: "",
            Qtd: "",
            Un: "",
            "Preço Unit.": "",
            Total: "",
            Status: "",
          },
        },
      ]);
    });

    it("writes a workbook date cell as its ISO date, which the date parser reads", async () => {
      const path = await writeWorkbook(
        "Pedidos 2025-2026 - Comercial.xlsx",
        4,
        ORDER_HEADER,
        [[40480, new Date("2026-09-30T00:00:00.000Z"), "C0021"]],
      );

      const [row] = await readLegacyOrders(path);

      expect(row?.cells.Data).toBe("2026-09-30");
    });

    it.each(["Cliente", "Qtd", "Preço Unit.", "Status"])(
      "rejects an orders sheet without the %s column, naming it",
      async (column) => {
        const path = await writeWorkbook(
          "Pedidos 2025-2026 - Comercial.xlsx",
          4,
          ORDER_HEADER.filter((name) => name !== column),
          [],
        );

        await expect(readLegacyOrders(path)).rejects.toMatchObject({
          name: "HistoryFileError",
          file: "Pedidos 2025-2026 - Comercial.xlsx",
          message: expect.stringContaining(column) as unknown,
        });
      },
    );
  });

  describe("titulos.csv", () => {
    it("reads each line with its row number, original text, and cells, ignoring the BOM and blank lines", async () => {
      const path = await writeCsv(
        `${BOM}${RECEIVABLE_HEADER}\r\n${FIRST_LINE}\r\n${SECOND_LINE}\r\n\r\n`,
      );

      const rows = await readReceivables(path);

      expect(rows).toEqual([
        {
          rowNumber: 2,
          rawLine: FIRST_LINE,
          cells: {
            id_titulo: "894007",
            id_cliente: "C0021",
            num_pedido: "40480",
            parcela: "1/3",
            valor: "2358,78",
            data_emissao: "02/01/2025",
            data_vencimento: "01/02/2025",
            data_pagamento: "30/01/2025",
            status: "pago",
          },
        },
        {
          rowNumber: 3,
          rawLine: SECOND_LINE,
          cells: {
            id_titulo: "894008",
            id_cliente: "c004",
            num_pedido: "40490",
            parcela: "1 de 3",
            valor: "R$ 325,50",
            data_emissao: "45661",
            data_vencimento: "04-01-2025",
            data_pagamento: "",
            status: "Em aberto",
          },
        },
      ]);
    });

    it("rejects a file with a missing column, naming it", async () => {
      const path = await writeCsv(
        `${RECEIVABLE_HEADER.replace(";data_emissao", "")}\r\n`,
      );

      await expect(readReceivables(path)).rejects.toMatchObject({
        name: "HistoryFileError",
        file: "titulos.csv",
        message: expect.stringContaining("missing data_emissao") as unknown,
      });
    });

    it("rejects a file with an extra column, counting it without naming it", async () => {
      const path = await writeCsv(`${RECEIVABLE_HEADER};obs\r\n`);

      const error: unknown = await readReceivables(path).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(HistoryFileError);
      expect((error as Error).message).toContain("1 unexpected column");
      expect((error as Error).message).not.toContain("obs");
    });

    it("rejects a file whose first line is data, without showing any of its values", async () => {
      const path = await writeCsv(`${FIRST_LINE}\r\n${SECOND_LINE}\r\n`);

      const error: unknown = await readReceivables(path).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(HistoryFileError);
      const { message } = error as Error;
      expect(message).toContain("missing id_titulo");
      expect(message).toContain("9 unexpected columns");
      for (const value of FIRST_LINE.split(";")) {
        expect(message).not.toContain(value);
      }
    });
  });

  it.each([
    ["customer register", "Clientes - Comercial.xlsx", readCustomerRegister],
    ["orders sheet", "Pedidos 2025-2026 - Comercial.xlsx", readLegacyOrders],
    ["receivables", "titulos.csv", readReceivables],
  ])(
    "rejects a missing %s file, naming it",
    async (_case, file, read: (path: string) => Promise<unknown>) => {
      const error: unknown = await read(join(dir, file)).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(HistoryFileError);
      expect(error).toMatchObject({
        file,
        message: `${file} is missing`,
      });
    },
  );

  it("leaves the three files byte for byte unchanged", async () => {
    const paths = [
      await writeWorkbook("Clientes - Comercial.xlsx", 3, CUSTOMER_HEADER, [
        ["C0021", "Empresa Alfa Ltda"],
      ]),
      await writeWorkbook(
        "Pedidos 2025-2026 - Comercial.xlsx",
        4,
        ORDER_HEADER,
        [[40480, null, "C0021"]],
      ),
      await writeCsv(`${RECEIVABLE_HEADER}\r\n${FIRST_LINE}\r\n`),
    ];
    const digest = async (path: string) =>
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
    const before = await Promise.all(paths.map(digest));

    await readCustomerRegister(paths[0] ?? "");
    await readLegacyOrders(paths[1] ?? "");
    await readReceivables(paths[2] ?? "");

    expect(await Promise.all(paths.map(digest))).toEqual(before);
  });

  describe("row schemas (Zod at the file boundary)", () => {
    const cells = {
      id_titulo: "894007",
      id_cliente: "C0021",
      num_pedido: "40480",
      parcela: "1/3",
      valor: "2358,78",
      data_emissao: "02/01/2025",
      data_vencimento: "01/02/2025",
      data_pagamento: "",
      status: "pago",
    };
    const orderCells = {
      "Nº Pedido": "40480",
      Data: "",
      Cliente: "C0021",
      Vendedor: "",
      Produto: "",
      Descrição: "",
      Qtd: "",
      Un: "",
      "Preço Unit.": "",
      Total: "",
      Status: "",
    };

    it("accept the rows the readers produce", () => {
      expect(
        registerRowSchema.safeParse({
          rowNumber: 4,
          code: "C0021",
          legalName: "Empresa Alfa Ltda",
          status: "Ativo",
          cells: ["C0021", "Empresa Alfa Ltda"],
        }).success,
      ).toBe(true);
      expect(
        orderRowSchema.safeParse({
          rowNumber: 5,
          rawLine: "40480;;C0021;;;;;;;;",
          cells: orderCells,
        }).success,
      ).toBe(true);
      expect(
        receivableRowSchema.safeParse({
          rowNumber: 2,
          rawLine: FIRST_LINE,
          cells,
        }).success,
      ).toBe(true);
    });

    it.each([
      [
        "a register row with row number 0",
        registerRowSchema,
        { rowNumber: 0, code: "", legalName: "", status: "", cells: [] },
      ],
      [
        "a register row with a non-text cell",
        registerRowSchema,
        { rowNumber: 4, code: "", legalName: "", status: "", cells: [42] },
      ],
      [
        "an order row without a customer",
        orderRowSchema,
        {
          rowNumber: 5,
          rawLine: "40480;;;;;;;;;;",
          cells: { ...orderCells, Cliente: undefined },
        },
      ],
      [
        "an order row without its row text",
        orderRowSchema,
        { rowNumber: 5, cells: orderCells },
      ],
      [
        "a receivable row with a missing column",
        receivableRowSchema,
        {
          rowNumber: 2,
          rawLine: FIRST_LINE,
          cells: { ...cells, status: undefined },
        },
      ],
    ])(
      "reject %s",
      (
        _case,
        schema: { safeParse(value: unknown): { success: boolean } },
        row,
      ) => {
        expect(schema.safeParse(row).success).toBe(false);
      },
    );
  });
});
