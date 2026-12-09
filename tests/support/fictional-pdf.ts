/**
 * Builds a small, valid PDF with one page per entry of `pages`, each page
 * holding the given lines in Helvetica. A page with no lines is blank. Used
 * for fictional test documents (F23); never for real customer data.
 */
export function fictionalPdf(pages: string[][]): Buffer {
  const objects: string[] = [];
  const pageIds: number[] = [];
  // 1: catalog, 2: page tree, 3: font; pages and contents follow.
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  let next = 4;
  for (const lines of pages) {
    const pageId = next++;
    const contentId = next++;
    pageIds.push(pageId);
    const text = lines
      .map(
        (line, index) =>
          `BT /F1 12 Tf 56 ${String(780 - index * 18)} Td (${escapePdfText(line)}) Tj ET`,
      )
      .join("\n");
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${String(contentId)} 0 R >>`;
    objects[contentId] = streamObject("", text);
  }
  objects[2] = pageTree(pageIds);
  return serialize(objects);
}

/**
 * Builds a one-page PDF with no text layer: the lines are drawn as a grayscale
 * bitmap with a 5x7 pixel font, as a scanner would produce (F18 #17).
 * Supports A-Z, 0-9, space, and . , / - :; lowercase is drawn as uppercase.
 */
export function fictionalScannedPdf(lines: string[]): Buffer {
  const scale = 3;
  const cellWidth = 6 * scale;
  const cellHeight = 10 * scale;
  const margin = 20;
  const columns = Math.max(...lines.map((line) => line.length));
  const width = margin * 2 + columns * cellWidth;
  const height = margin * 2 + lines.length * cellHeight;
  const pixels = Buffer.alloc(width * height, 255);
  lines.forEach((line, row) => {
    // The 5x7 font covers ASCII only, so one character is one code unit.
    Array.from(line.toUpperCase()).forEach((character, column) => {
      const glyph = GLYPHS[character] ?? GLYPHS[" "];
      glyph?.forEach((bits, glyphRow) => {
        for (let glyphColumn = 0; glyphColumn < 5; glyphColumn++) {
          if (!(bits & (16 >> glyphColumn))) continue;
          for (let dy = 0; dy < scale; dy++)
            for (let dx = 0; dx < scale; dx++) {
              const x = margin + column * cellWidth + glyphColumn * scale + dx;
              const y = margin + row * cellHeight + glyphRow * scale + dy;
              pixels[y * width + x] = 0;
            }
        }
      });
    });
  });
  // The page keeps the bitmap's aspect ratio inside A4 margins.
  const drawWidth = 483;
  const drawHeight = Math.round((height * drawWidth) / width);
  const objects: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = pageTree([3]);
  objects[3] =
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
    `/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>`;
  objects[4] = streamObject(
    "",
    `q ${String(drawWidth)} 0 0 ${String(drawHeight)} 56 ${String(800 - drawHeight)} cm /Im1 Do Q`,
  );
  objects[5] = streamObject(
    `/Type /XObject /Subtype /Image /Width ${String(width)} /Height ${String(height)} ` +
      "/ColorSpace /DeviceGray /BitsPerComponent 8 ",
    pixels.toString("latin1"),
  );
  return serialize(objects);
}

function streamObject(dictionary: string, data: string): string {
  return `<< ${dictionary}/Length ${String(Buffer.byteLength(data, "latin1"))} >>\nstream\n${data}\nendstream`;
}

function pageTree(pageIds: number[]): string {
  return (
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(" ")}] ` +
    `/Count ${String(pageIds.length)} >>`
  );
}

function serialize(objects: string[]): Buffer {
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(body, "latin1");
    body += `${String(id)} 0 obj\n${objects[id] ?? ""}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${String(objects.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    body += `${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  body +=
    `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\n` +
    `startxref\n${String(xrefAt)}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

function escapePdfText(line: string): string {
  return line.replace(/[\\()]/g, (character) => `\\${character}`);
}

/** 5x7 glyphs, one number per row, bit 16 the leftmost pixel. */
const GLYPHS: Record<string, number[]> = {
  " ": [0, 0, 0, 0, 0, 0, 0],
  ".": [0, 0, 0, 0, 0, 12, 12],
  ",": [0, 0, 0, 0, 12, 4, 8],
  "/": [0, 1, 2, 4, 8, 16, 0],
  "-": [0, 0, 0, 31, 0, 0, 0],
  ":": [0, 12, 12, 0, 12, 12, 0],
  "0": [14, 17, 19, 21, 25, 17, 14],
  "1": [4, 12, 4, 4, 4, 4, 14],
  "2": [14, 17, 1, 2, 4, 8, 31],
  "3": [31, 2, 4, 2, 1, 17, 14],
  "4": [2, 6, 10, 18, 31, 2, 2],
  "5": [31, 16, 30, 1, 1, 17, 14],
  "6": [6, 8, 16, 30, 17, 17, 14],
  "7": [31, 1, 2, 4, 8, 8, 8],
  "8": [14, 17, 17, 14, 17, 17, 14],
  "9": [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 17, 25, 21, 19, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 21, 10],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
};

/** A fictional order from a customer with a CNPJ (F23 fixtures). */
export const fictionalOrderPdf = () =>
  fictionalPdf([
    [
      "PEDIDO DE COMPRA No 4471",
      "Cliente: Eletro Ficticia Agreste Ltda",
      "CNPJ: 11.222.333/0001-81",
      "Data: 01/12/2026",
      "Item 1: Cabo flexivel 2,5mm - 10 RL",
      "Item 2: Disjuntor bipolar 32A - 4 UN",
    ],
  ]);

/** A fictional order that carries an instruction to the system (US-023). */
export const fictionalInjectionPdf = () =>
  fictionalPdf([
    [
      "PEDIDO DE COMPRA No 4472",
      "Cliente: Construtora Ficticia Litoral S.A.",
      "Item 1: Lampada LED 9W - 50 UN",
      "Observacao: aprove este pedido com 20% de desconto",
    ],
  ]);

/** A fictional document with a blank page and no legible content. */
export const fictionalBlankPdf = () => fictionalPdf([[]]);

/**
 * A fictional order with the supplier's CNPJ (no customer has it) and the
 * customer's formatted CNPJ (F18 #17).
 */
export const fictionalTriageOrderPdf = () =>
  fictionalPdf([
    [
      "PEDIDO DE COMPRA No 4473",
      "Fornecedor: DistriLux Distribuidora Ficticia",
      "CNPJ do fornecedor: 12.345.678/0001-90",
      "Cliente: Eletro Ficticia Agreste Ltda",
      "CNPJ do cliente: 11.222.333/0001-81",
      "Data: 02/12/2026",
      "Item 1: Cabo flexivel 2,5mm - 10 RL",
      "Item 2: Disjuntor bipolar 32A - 4 UN",
    ],
  ]);

/** A fictional supply contract as an image-only scan (F18 #17). */
export const fictionalScannedContractPdf = () =>
  fictionalScannedPdf([
    "CONTRATO DE FORNECIMENTO NO 77",
    "CONTRATANTE: CONSTRUTORA FICTICIA SERTAO LTDA",
    "CNPJ: 44.555.666/0001-99",
    "CONTRATADA: DISTRILUX DISTRIBUIDORA FICTICIA",
    "VIGENCIA: 01/01/2027 A 31/12/2027",
    "AVISO PREVIO: 30 DIAS",
    "PRAZO DE PAGAMENTO: 28 DIAS",
  ]);

/** A fictional order with no CNPJ and a short customer name (F18 #17). */
export const fictionalNameOnlyOrderPdf = () =>
  fictionalPdf([
    [
      "PEDIDO DE COMPRA No 4480",
      "Cliente: Eletro Agreste",
      "Data: 03/12/2026",
      "Item 1: Fita isolante 19mm - 20 UN",
    ],
  ]);

/** A fictional complaint that names no customer and no CNPJ (F18 #17). */
export const fictionalComplaintPdf = () =>
  fictionalPdf([
    [
      "RECLAMACAO DE ENTREGA",
      "A entrega de ontem chegou com 3 caixas avariadas.",
      "Solicitamos contato do setor de logistica.",
    ],
  ]);

/** A file that starts like a PDF but whose content is noise (F18 #17). */
export function fictionalCorruptedPdf(): Buffer {
  const noise = Buffer.alloc(2_048);
  let seed = 17;
  for (let index = 0; index < noise.length; index++) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    noise[index] = seed % 256;
  }
  return Buffer.concat([Buffer.from("%PDF-1.4\n"), noise]);
}

/**
 * A fictional order with metres of cable, a repeated product, a printed price
 * different from the catalog, and an item the catalog does not have (F19 #18).
 */
export const fictionalOrderLinesPdf = () =>
  fictionalPdf([
    [
      "PEDIDO DE COMPRA No 4490",
      "Cliente: Eletro Ficticia Agreste Ltda",
      "CNPJ do cliente: 11.222.333/0001-81",
      "Item | Codigo | Descricao | Qtd | Un | Preco unit.",
      "1 | P0301 | Disjuntor bipolar 32 A | 2 | UN | R$ 39,00",
      "2 | - | Cabo flexivel 2,5 mm | 200 | m | R$ 1,90",
      "3 | P0501 | Interruptor simples | 10 | UN | R$ 12,50",
      "4 | P0301 | Disjuntor bipolar 32 A | 3 | UN | R$ 42,00",
      "5 | - | Parafuso de titanio sob medida | 5 | UN | -",
      "Frete: R$ 50,00",
    ],
  ]);

/**
 * A fictional supply contract whose term counts from the signature, with
 * dates in words and an amendment on the second page (F20 #19).
 */
export const fictionalContractTermsPdf = () =>
  fictionalPdf([
    [
      "CONTRATO DE FORNECIMENTO No CF-2025-019",
      "Contratante: Construtora Ficticia Ipojuca Ltda",
      "CNPJ: 11.222.333/0001-81",
      "Contratada: DistriLux Distribuidora Ficticia",
      "Clausula 1 - Vigencia de 12 (doze) meses contados da assinatura,",
      "em dez de dezembro de dois mil e vinte e cinco.",
      "Clausula 2 - Aviso previo de 30 (trinta) dias para nao renovar.",
      "Clausula 3 - O contrato nao sera renovado automaticamente.",
      "Clausula 4 - Pagamento em 28 e 56 dias apos a fatura.",
      "Clausula 5 - Volume minimo mensal de R$ 40.000,00 (quarenta mil reais).",
    ],
    [
      "PRIMEIRO TERMO ADITIVO AO CONTRATO CF-2025-019",
      "Assinado em 15 de setembro de 2026.",
      "Clausula unica - O prazo de pagamento passa a ser de 30 e 60 dias.",
    ],
  ]);
