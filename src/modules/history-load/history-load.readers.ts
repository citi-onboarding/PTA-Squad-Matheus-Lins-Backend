import { access, readFile } from "node:fs/promises";
import { basename } from "node:path";

import { parse } from "csv-parse/sync";
import ExcelJS from "exceljs";
import { z } from "zod";

import type { RegisterRow } from "./history-load.customers.js";
import { ORDER_COLUMNS } from "./history-load.orders.js";
import type { OrderLineRow } from "./history-load.orders.js";
import { RECEIVABLE_COLUMNS } from "./history-load.receivables.js";
import type { ReceivableRow } from "./history-load.receivables.js";

/** The legacy files, as delivered by DistriLux (never edited). */
export const LEGACY_FILES = {
  customers: "Clientes - Comercial.xlsx",
  orders: "Pedidos 2025-2026 - Comercial.xlsx",
  receivables: "titulos.csv",
} as const;

/** A legacy file is missing or does not have the expected columns. */
export class HistoryFileError extends Error {
  constructor(
    readonly file: string,
    message: string,
  ) {
    super(message);
    this.name = "HistoryFileError";
  }
}

const rowNumberSchema = z.number().int().positive();

/** Shape of a customer-register row returned by the reader. */
export const registerRowSchema: z.ZodType<RegisterRow> = z.object({
  rowNumber: rowNumberSchema,
  code: z.string(),
  legalName: z.string(),
  status: z.string(),
  cells: z.array(z.string()),
});

/** Shape of an orders-sheet row returned by the reader. */
export const orderRowSchema: z.ZodType<OrderLineRow> = z.object({
  rowNumber: rowNumberSchema,
  rawLine: z.string(),
  cells: z.record(z.enum(ORDER_COLUMNS), z.string()),
});

/** Shape of a `titulos.csv` row returned by the reader. */
export const receivableRowSchema: z.ZodType<ReceivableRow> = z.object({
  rowNumber: rowNumberSchema,
  rawLine: z.string(),
  cells: z.record(z.enum(RECEIVABLE_COLUMNS), z.string()),
});

/**
 * Validates what a reader returns at the file boundary (Zod, as every external
 * input). The message names only the file, never a value of the row.
 */
function validated<T>(
  file: string,
  schema: z.ZodType<T>,
  rows: readonly unknown[],
): T[] {
  return rows.map((row) => {
    const result = schema.safeParse(row);
    if (!result.success) {
      throw new HistoryFileError(file, `${file} has a row that cannot be read`);
    }
    return result.data;
  });
}

async function ensureExists(path: string): Promise<string> {
  const file = basename(path);
  try {
    await access(path);
  } catch {
    throw new HistoryFileError(file, `${file} is missing`);
  }
  return file;
}

/**
 * Rejects a header without an expected column and, when `exact`, with a
 * column that is not expected. Missing columns are named; unexpected ones are
 * only counted, because without a header they would be the first data row.
 */
function checkColumns(
  file: string,
  header: readonly string[],
  expected: readonly string[],
  { exact }: { exact: boolean },
): void {
  const missing = expected.filter((column) => !header.includes(column));
  const extra = exact
    ? header.filter((name) => !expected.includes(name)).length
    : 0;
  const problems = [
    ...(missing.length > 0 ? [`missing ${missing.join(", ")}`] : []),
    ...(extra > 0
      ? [`${String(extra)} unexpected column${extra === 1 ? "" : "s"}`]
      : []),
  ];
  if (problems.length > 0) {
    throw new HistoryFileError(
      file,
      `${file} has unexpected columns: ${problems.join("; ")}`,
    );
  }
}

/**
 * A workbook date as ISO text without the `Z` the date parser does not read:
 * the date alone at midnight, otherwise date and time. `exceljs` returns the
 * wall-clock value of the cell as UTC (design D1).
 */
function dateText(value: Date): string {
  const iso = value.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 19);
}

/** The text a person sees in a cell, whatever type the workbook stored. */
function cellText(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return dateText(value);
  if (typeof value !== "object") return String(value);
  if ("richText" in value)
    return value.richText.map(({ text }) => text).join("");
  if ("formula" in value || "sharedFormula" in value) {
    return cellText(value.result);
  }
  if ("text" in value) return cellText(value.text);
  return "";
}

interface SheetRow {
  rowNumber: number;
  cells: string[];
  cell: (column: string) => string;
}

/** Every row below the header row, including blank ones, as text cells. */
async function readSheet(
  path: string,
  headerRow: number,
  requiredColumns: readonly string[],
): Promise<SheetRow[]> {
  const file = await ensureExists(path);
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path);
  const sheet = book.worksheets[0];
  if (!sheet) throw new HistoryFileError(file, `${file} has no sheet`);

  const header = Array.from({ length: sheet.columnCount }, (_, index) =>
    cellText(sheet.getRow(headerRow).getCell(index + 1).value).trim(),
  );
  checkColumns(file, header, requiredColumns, { exact: false });

  const rows: SheetRow[] = [];
  for (
    let rowNumber = headerRow + 1;
    rowNumber <= sheet.rowCount;
    rowNumber++
  ) {
    const row = sheet.getRow(rowNumber);
    const cells = header.map((_, index) =>
      cellText(row.getCell(index + 1).value),
    );
    rows.push({
      rowNumber,
      cells,
      cell: (column) => cells[header.indexOf(column)] ?? "",
    });
  }
  return rows;
}

/** Rows of the customer register (header on row 3), with spreadsheet row numbers. */
export async function readCustomerRegister(
  path: string,
): Promise<RegisterRow[]> {
  const rows = await readSheet(path, 3, ["Cód.", "Razão Social", "Situação"]);
  return validated(
    basename(path),
    registerRowSchema,
    rows.map(({ rowNumber, cells, cell }) => ({
      rowNumber,
      code: cell("Cód."),
      legalName: cell("Razão Social"),
      status: cell("Situação"),
      cells,
    })),
  );
}

/**
 * Each line of the orders sheet (header on row 4), every column as text. The
 * row text is the cell texts in column order separated by `;` (design D1).
 */
export async function readLegacyOrders(path: string): Promise<OrderLineRow[]> {
  const rows = await readSheet(path, 4, ORDER_COLUMNS);
  return validated(
    basename(path),
    orderRowSchema,
    rows.map(({ rowNumber, cell }) => {
      const texts = ORDER_COLUMNS.map((column) => cell(column));
      return {
        rowNumber,
        rawLine: texts.join(";"),
        cells: Object.fromEntries(
          ORDER_COLUMNS.map((column, index) => [column, texts[index] ?? ""]),
        ),
      };
    }),
  );
}

interface CsvRecord {
  record: string[];
  info: { lines: number };
  raw: string;
}

/** Lines of `titulos.csv` (header on row 1), with their original text. */
export async function readReceivables(path: string): Promise<ReceivableRow[]> {
  const file = await ensureExists(path);
  const records = parse(await readFile(path, "utf8"), {
    delimiter: ";",
    bom: true,
    info: true,
    raw: true,
    relax_column_count: true,
    skip_empty_lines: true,
  }) as unknown as CsvRecord[];

  const header = (records[0]?.record ?? []).map((name) => name.trim());
  checkColumns(file, header, RECEIVABLE_COLUMNS, { exact: true });

  return validated(
    file,
    receivableRowSchema,
    records.slice(1).map(({ record, info, raw }) => ({
      rowNumber: info.lines,
      rawLine: raw.replace(/[\r\n]+$/, ""),
      cells: Object.fromEntries(
        RECEIVABLE_COLUMNS.map((column) => [
          column,
          record[header.indexOf(column)] ?? "",
        ]),
      ),
    })),
  );
}
