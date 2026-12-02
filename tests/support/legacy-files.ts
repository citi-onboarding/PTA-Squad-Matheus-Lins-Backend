import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import ExcelJS from "exceljs";

/** Synthetic legacy files for history-load tests; never real client rows. */

export const CUSTOMER_HEADER = [
  "Cód.",
  "Razão Social",
  "CNPJ",
  "Cidade/UF",
  "Segmento",
  "Vendedor",
  "Limite",
  "Situação",
  "Contato",
  "Telefone",
  "Últ. atualização",
] as const;

export const ORDER_HEADER = [
  "Nº Pedido",
  "Data",
  "Cliente",
  "Vendedor",
  "Produto",
  "Descrição",
  "Qtd",
  "Un",
  "Preço Unit.",
  "Total",
  "Status",
] as const;

export const RECEIVABLE_HEADER =
  "id_titulo;id_cliente;num_pedido;parcela;valor;data_emissao;data_vencimento;data_pagamento;status";

export const BOM = "﻿";

/** A workbook with a title above the header row, as in the legacy files. */
export async function writeWorkbook(
  dir: string,
  file: string,
  headerRow: number,
  header: readonly string[],
  rows: readonly (readonly ExcelJS.CellValue[])[],
): Promise<string> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Sheet");
  sheet.getCell("A1").value = "DistriLux - legacy register";
  sheet.getRow(headerRow).values = [...header];
  rows.forEach((values, index) => {
    sheet.getRow(headerRow + 1 + index).values = [...values];
  });
  const path = join(dir, file);
  await book.xlsx.writeFile(path);
  return path;
}

export async function writeCsv(
  dir: string,
  content: string,
  file = "titulos.csv",
): Promise<string> {
  const path = join(dir, file);
  await writeFile(path, content, "utf8");
  return path;
}
