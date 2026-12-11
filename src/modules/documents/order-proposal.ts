/** One order line as the extraction read it (F19 #18). */
export interface ExtractedLine {
  description: string;
  printedCode: string | null;
  quantity: number | null;
  unit: string;
  printedPriceCents: number | null;
  source: { page: number; text: string };
}

/** A catalog product as the proposal reads it from the ERP sync. */
export interface CatalogProduct {
  code: string;
  description: string;
  unit: string;
  listPriceCents: number;
  active: boolean;
}

/** A line after the portal linked it, as the run result stores it. */
export interface LinkedLine extends ExtractedLine {
  productCode: string | null;
  /** The quantity in the product's unit, or null when it needs review. */
  proposedQuantity: number | null;
  reviewReason: string | null;
}

/** Roll length in metres, keyed by the normalized description prefix. */
export type RollLengths = Readonly<Record<string, number>>;

export type ProposalAlertKind =
  | "CUSTOMER_NOT_ACTIVE"
  | "CREDIT_LIMIT_EXCEEDED"
  | "OVERDUE_RECEIVABLES"
  | "PRODUCT_INACTIVE"
  | "PRICE_DIFFERS"
  | "DUPLICATE_PRODUCT";

export interface ProposalAlert {
  kind: ProposalAlertKind;
  message: string;
  productCode: string | null;
}

export interface ProposalItem {
  productCode: string | null;
  description: string;
  quantity: number | null;
  unit: string;
  printedUnit: string | null;
  printedPriceCents: number | null;
  /** The printed price in the ERP unit, or null when the units cannot be compared. */
  printedPriceInErpUnitCents: number | null;
  /** The roll length used to convert a price per metre, or null. */
  metresPerRoll: number | null;
  erpPriceCents: number | null;
  priceDifferenceCents: number | null;
  source: { page: number; text: string };
  needsReview: boolean;
  reviewReason: string | null;
}

export interface OrderProposal {
  customerCode: string | null;
  items: ProposalItem[];
  alerts: ProposalAlert[];
  totalCents: number;
  printedTotalCents: number | null;
}

/** What the customer alerts need; null when there is no customer to show. */
export interface CustomerFacts {
  code: string;
  active: boolean;
  hasOverdueReceivables: boolean;
  availableLimitCents: number;
}

const NO_PRODUCT = "Nenhum produto ativo corresponde ao item.";
const SEVERAL_PRODUCTS = "Mais de um produto corresponde ao item; escolha um.";
const INACTIVE_PRODUCT = "O produto está inativo no ERP.";

/** Lower case, no accents, single spaces. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  m: "M",
  mt: "M",
  mts: "M",
  metro: "M",
  metros: "M",
  rl: "RL",
  rolo: "RL",
  rolos: "RL",
  un: "UN",
  und: "UN",
  unid: "UN",
  unidade: "UN",
  unidades: "UN",
  pc: "UN",
  pca: "UN",
  peca: "UN",
  pecas: "UN",
  cx: "CX",
  caixa: "CX",
  caixas: "CX",
};

/** The ERP unit a printed unit means, or the printed unit in upper case. */
export function normalizeUnit(unit: string): string {
  const key = normalizeText(unit).replace(/[^a-z]/g, "");
  return UNIT_ALIASES[key] ?? key.toUpperCase();
}

/** The product for a line: a printed code first, then a single description match. */
export function chooseProduct(
  line: ExtractedLine,
  byCode: readonly CatalogProduct[],
  byDescription: readonly CatalogProduct[],
): { product: CatalogProduct | null; reviewReason: string | null } {
  const printed = line.printedCode?.trim().toUpperCase();
  const exact = printed
    ? byCode.find((product) => product.code.toUpperCase() === printed)
    : undefined;
  // An inactive product found by its code is kept for the alert.
  if (exact) return { product: exact, reviewReason: null };
  const active = byDescription.filter((product) => product.active);
  if (active.length === 1 && active[0])
    return { product: active[0], reviewReason: null };
  return {
    product: null,
    reviewReason: active.length > 1 ? SEVERAL_PRODUCTS : NO_PRODUCT,
  };
}

function rollLengthOf(
  product: CatalogProduct,
  line: ExtractedLine,
  rollLengths: RollLengths,
): number | undefined {
  const names = [product.description, line.description].map(normalizeText);
  const prefix = Object.keys(rollLengths).find((key) =>
    names.some((name) => name.startsWith(key)),
  );
  return prefix === undefined ? undefined : rollLengths[prefix];
}

/** The quantity in the product's unit, converting metres to rolls (design D3). */
export function proposeQuantity(
  line: ExtractedLine,
  product: CatalogProduct,
  rollLengths: RollLengths,
): { quantity: number | null; reviewReason: string | null } {
  const review = (reviewReason: string) => ({ quantity: null, reviewReason });
  if (line.quantity === null || !(line.quantity > 0))
    return review("O documento não traz uma quantidade válida.");
  const lineUnit = normalizeUnit(line.unit);
  const productUnit = normalizeUnit(product.unit);
  let quantity = line.quantity;
  if (lineUnit !== productUnit) {
    const length =
      lineUnit === "M" && productUnit === "RL"
        ? rollLengthOf(product, line, rollLengths)
        : undefined;
    if (length === undefined)
      return review(
        `A unidade "${line.unit}" não corresponde à unidade do produto (${product.unit}).`,
      );
    quantity = Math.ceil(line.quantity / length);
  }
  if (!Number.isInteger(quantity))
    return review("A quantidade não é um número inteiro.");
  return { quantity, reviewReason: null };
}

/**
 * The printed price in the product's unit: a price per metre of a line
 * converted to rolls is multiplied by the roll length (design D3). Null when
 * the units cannot be compared (F25).
 */
function printedPriceInProductUnit(
  line: LinkedLine,
  product: CatalogProduct,
  rollLengths: RollLengths,
): { priceCents: number; metresPerRoll: number | null } | null {
  if (line.printedPriceCents === null) return null;
  const lineUnit = normalizeUnit(line.unit);
  const productUnit = normalizeUnit(product.unit);
  if (lineUnit === productUnit)
    return { priceCents: line.printedPriceCents, metresPerRoll: null };
  const length =
    lineUnit === "M" && productUnit === "RL"
      ? rollLengthOf(product, line, rollLengths)
      : undefined;
  return length === undefined
    ? null
    : { priceCents: line.printedPriceCents * length, metresPerRoll: length };
}

/** The PDF total uses each line's original quantity and unit price. */
function totalPrintedCents(lines: readonly LinkedLine[]): number | null {
  let total = 0;
  for (const { quantity, printedPriceCents } of lines) {
    if (quantity === null || quantity <= 0 || printedPriceCents === null)
      return null;
    total += quantity * printedPriceCents;
  }
  return Math.round(total);
}

/** The proposal at the time of reading (design D4). */
export function buildProposal(input: {
  lines: readonly LinkedLine[];
  products: ReadonlyMap<string, CatalogProduct>;
  rollLengths: RollLengths;
  customerCode: string | null;
  customer: CustomerFacts | null;
}): OrderProposal {
  const alerts: ProposalAlert[] = [];
  const items = groupByProduct(input.lines).map((line): ProposalItem => {
    const product =
      line.productCode === null
        ? undefined
        : input.products.get(line.productCode);
    const erpPriceCents = product?.listPriceCents ?? null;
    const inactive = product !== undefined && !product.active;
    const reviewReason = inactive
      ? INACTIVE_PRODUCT
      : product === undefined
        ? (line.reviewReason ?? NO_PRODUCT)
        : line.reviewReason;
    if (inactive)
      alerts.push({
        kind: "PRODUCT_INACTIVE",
        message: `O produto ${product.code} está inativo no ERP.`,
        productCode: product.code,
      });
    const printed = product
      ? printedPriceInProductUnit(line, product, input.rollLengths)
      : null;
    const priceDifferenceCents =
      printed === null || erpPriceCents === null
        ? null
        : printed.priceCents - erpPriceCents;
    if (product && priceDifferenceCents !== null && priceDifferenceCents !== 0)
      alerts.push({
        kind: "PRICE_DIFFERS",
        message: `O preço impresso de ${product.code} difere do preço do ERP; vale o preço do ERP.`,
        productCode: product.code,
      });
    return {
      productCode: line.productCode,
      description: line.description,
      quantity: reviewReason === null ? line.proposedQuantity : null,
      unit: product?.unit ?? line.unit,
      printedUnit: line.unit.trim() === "" ? null : line.unit,
      printedPriceCents: line.printedPriceCents,
      printedPriceInErpUnitCents: printed?.priceCents ?? null,
      metresPerRoll: printed?.metresPerRoll ?? null,
      erpPriceCents,
      priceDifferenceCents,
      source: line.source,
      needsReview: reviewReason !== null,
      reviewReason,
    };
  });

  const counted = new Map<string, { lines: number; quantity: number }>();
  for (const item of items) {
    if (item.productCode === null) continue;
    const entry = counted.get(item.productCode) ?? { lines: 0, quantity: 0 };
    entry.lines += 1;
    entry.quantity += item.quantity ?? 0;
    counted.set(item.productCode, entry);
  }
  for (const [code, entry] of counted)
    if (entry.lines > 1)
      alerts.push({
        kind: "DUPLICATE_PRODUCT",
        message: `O produto ${code} aparece em ${String(entry.lines)} linhas; confirme a soma de ${String(entry.quantity)}.`,
        productCode: code,
      });

  const totalCents = items.reduce(
    (total, { quantity, erpPriceCents }) =>
      quantity === null || erpPriceCents === null
        ? total
        : total + quantity * erpPriceCents,
    0,
  );

  const customer = input.customer;
  if (customer) {
    if (!customer.active)
      alerts.push({
        kind: "CUSTOMER_NOT_ACTIVE",
        message: "O cliente não está ativo no ERP.",
        productCode: null,
      });
    if (customer.hasOverdueReceivables)
      alerts.push({
        kind: "OVERDUE_RECEIVABLES",
        message: "O cliente tem títulos vencidos.",
        productCode: null,
      });
    if (totalCents > customer.availableLimitCents)
      alerts.push({
        kind: "CREDIT_LIMIT_EXCEEDED",
        message: "O total da proposta passa do limite disponível do cliente.",
        productCode: null,
      });
  }

  return {
    customerCode: input.customerCode,
    items,
    alerts,
    totalCents,
    printedTotalCents: totalPrintedCents(input.lines),
  };
}

/** Keeps the first position of each product and puts its other lines after it. */
function groupByProduct(lines: readonly LinkedLine[]): LinkedLine[] {
  const groups: LinkedLine[][] = [];
  const byCode = new Map<string, LinkedLine[]>();
  for (const line of lines) {
    const existing =
      line.productCode === null ? undefined : byCode.get(line.productCode);
    if (existing) {
      existing.push(line);
      continue;
    }
    const group = [line];
    groups.push(group);
    if (line.productCode !== null) byCode.set(line.productCode, group);
  }
  return groups.flat();
}

const STOP_WORDS = new Set(["com", "para", "sob", "por", "das", "dos"]);

/** The words of a description that identify a product. */
function significantWords(text: string): string[] {
  return normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

/** Whether every significant word of the line is in the product's description. */
export function describesProduct(
  line: Pick<ExtractedLine, "description">,
  product: Pick<CatalogProduct, "description">,
): boolean {
  const wanted = significantWords(line.description);
  if (wanted.length === 0) return false;
  const words = new Set(significantWords(product.description));
  return wanted.every((word) => words.has(word));
}
