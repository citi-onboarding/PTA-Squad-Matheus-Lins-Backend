import {
  codesByCompanyName,
  codesByNormalizedText,
  legacySellerName,
  normalizeText,
  parseCustomerCode,
  parseLegacyAmount,
  parseLegacyDate,
  parseOrderQuantity,
  parseOrderStatus,
} from "./history-load.parsers.js";
import type { LegacyReceivable } from "./history-load.receivables.js";
import {
  corrected,
  countPlan,
  discarded,
  pending,
} from "./history-load.types.js";
import type {
  ErpCustomerRef,
  LoadCounts,
  LoadIssue,
} from "./history-load.types.js";

export const ORDER_COLUMNS = [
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

export type OrderColumn = (typeof ORDER_COLUMNS)[number];

/** One line of the legacy orders sheet, as text. */
export interface OrderLineRow {
  rowNumber: number;
  /** The original row text, kept with the loaded line (RN-16). */
  rawLine: string;
  cells: Record<OrderColumn, string>;
}

/** An ERP customer with the seller the ERP assigns to it. */
export interface ErpOrderCustomerRef extends ErpCustomerRef {
  sellerCode: string;
}

/** The ERP product fields the load matches against. */
export interface ErpProductRef {
  code: string;
  description: string;
  unit: string;
}

/** Sum and count of the loaded spreadsheet receivables of one legacy order. */
export interface OrderReceivables {
  totalCents: number;
  count: number;
}

export interface OrdersContext {
  erpCustomers: readonly ErpOrderCustomerRef[];
  /** Legacy customer code → ERP customer code, from the customer register. */
  customerMappings: ReadonlyMap<string, string>;
  erpProducts: readonly ErpProductRef[];
  /** Legacy order number → its loaded spreadsheet receivables. */
  receivablesByOrder: ReadonlyMap<number, OrderReceivables>;
}

export type LegacyOrderStatus = "INVOICED" | "CANCELLED";

export interface LegacyOrderLine {
  rowNumber: number;
  orderNumber: number;
  orderedAt: Date;
  customerCode: string;
  sellerCode: string;
  legacySellerName: string | null;
  productCode: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  status: LegacyOrderStatus;
  rowText: string;
}

export interface OrdersPlan {
  lines: LegacyOrderLine[];
  issues: LoadIssue[];
  counts: LoadCounts;
  /** Sum of the INVOICED lines; cancelled lines are never sales. */
  salesTotalCents: number;
}

/** Sum and count of the loaded spreadsheet receivables per legacy order number. */
export function receivableTotalsByOrder(
  receivables: readonly LegacyReceivable[],
): Map<number, OrderReceivables> {
  const totals = new Map<number, OrderReceivables>();
  for (const { legacyOrderNumber, amountCents } of receivables) {
    if (legacyOrderNumber === null) continue;
    const current = totals.get(legacyOrderNumber) ?? {
      totalCents: 0,
      count: 0,
    };
    totals.set(legacyOrderNumber, {
      totalCents: current.totalCents + amountCents,
      count: current.count + 1,
    });
  }
  return totals;
}

/** Largest value of the database `Int` columns. */
const INT_MAX = 2_147_483_647;
/** A quantity above this many times the product median is suspicious (first-read report). */
const SUSPICIOUS_FACTOR = 10;
/** Divisors tried to remove extra zeros, smallest first. */
const EXTRA_ZEROS = [10, 100, 1000] as const;

interface ReadValues {
  orderNumber: number;
  orderedAt: Date;
  quantity: number;
  unit: string | undefined;
  unitPriceCents: number;
}

/** A row that passed the single-row rules, before conflicts and quantities. */
interface Candidate {
  row: OrderLineRow;
  values: ReadValues;
  status: LegacyOrderStatus;
  customerCode: string;
  productCode: string;
  /** The ERP seller name of the nickname, or `undefined` when it is unknown. */
  sellerName: string | undefined;
  corrections: LoadIssue[];
}

type Resolved = { code: string; correction?: LoadIssue } | { issue: LoadIssue };

const isBlank = (row: OrderLineRow) =>
  Object.values(row.cells).every((cell) => cell.trim() === "");

const isTotal = (row: OrderLineRow) =>
  !/^\d+$/.test(row.cells["Nº Pedido"].trim()) &&
  Object.values(row.cells).some((cell) =>
    normalizeText(cell).startsWith("total"),
  );

const withinInt = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= INT_MAX;

/** The one code of a lookup, or `undefined` when there is none or several. */
const single = (codes: readonly string[] | undefined) =>
  codes?.length === 1 ? codes[0] : undefined;

/** A legacy order line is identified by order number and product (RN-06). */
export const legacyLineKey = ({
  orderNumber,
  productCode,
}: {
  orderNumber: number;
  productCode: string;
}) => `${String(orderNumber)}|${productCode}`;

const lineKey = ({ values, productCode }: Candidate) =>
  legacyLineKey({ orderNumber: values.orderNumber, productCode });

/** The converted values, or the original value of the first cell that cannot be read. */
type Read = { values: ReadValues } | { unreadable: string };

function readValues(cells: Record<OrderColumn, string>): Read {
  const number = cells["Nº Pedido"].trim();
  const date = cells.Data.trim();
  const typedQuantity = cells.Qtd.trim();
  const typedPrice = cells["Preço Unit."].trim();
  const orderedAt = parseLegacyDate(cells.Data);
  const quantity = parseOrderQuantity(cells.Qtd);
  const unitPriceCents = parseLegacyAmount(cells["Preço Unit."]);
  if (!/^\d+$/.test(number)) return { unreadable: number };
  if (!orderedAt) return { unreadable: date };
  if (!quantity) return { unreadable: typedQuantity };
  if (unitPriceCents === undefined || unitPriceCents < 0)
    return { unreadable: typedPrice };

  const values = {
    orderNumber: Number(number),
    orderedAt,
    quantity: quantity.quantity,
    unit: quantity.unit,
    unitPriceCents,
  };
  const inRange = [
    values.orderNumber,
    values.quantity,
    values.unitPriceCents,
    values.quantity * values.unitPriceCents,
  ].every(withinInt);
  return inRange
    ? { values }
    : { unreadable: `${typedQuantity} × ${typedPrice}` };
}

/** Same values to store → same key (design D3, rule 8). */
function storedKey({
  row,
  values,
  status,
  customerCode,
  productCode,
  sellerName,
}: Candidate) {
  const seller = sellerName ?? normalizeText(row.cells.Vendedor);
  return JSON.stringify([
    values.orderNumber,
    values.orderedAt.getTime(),
    customerCode,
    productCode,
    values.quantity,
    values.unitPriceCents,
    status,
    seller,
  ]);
}

/** Adds the key and tells whether it was new. */
function firstSeen(seen: Set<string>, key: string): boolean {
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** Links a row's customer and product to the ERP (spec: linked to ERP customers and products). */
function buildMatchers(context: OrdersContext) {
  const customersByName = codesByCompanyName(context.erpCustomers);
  const sellerByCustomer = new Map(
    context.erpCustomers.map(({ code, sellerCode }) => [code, sellerCode]),
  );
  const unitByProduct = new Map(
    context.erpProducts.map(({ code, unit }) => [code, unit]),
  );
  const productsByDescription = codesByNormalizedText(
    context.erpProducts,
    ({ description }) => description,
  );

  const customer = ({ rowNumber, cells }: OrderLineRow): Resolved => {
    const text = cells.Cliente.trim();
    const parsed = parseCustomerCode(text);
    if (parsed?.kind === "standard") {
      const code = context.customerMappings.get(parsed.code) ?? parsed.code;
      return sellerByCustomer.has(code)
        ? { code }
        : { issue: pending(rowNumber, "customer_not_in_erp", text) };
    }
    const code = single(customersByName.get(normalizeText(text)));
    return code === undefined
      ? { issue: pending(rowNumber, "no_single_erp_customer", text) }
      : {
          code,
          correction: corrected(rowNumber, "customer_by_name", text, code),
        };
  };

  const product = ({ rowNumber, cells }: OrderLineRow): Resolved => {
    const typed = cells.Produto.trim().toUpperCase();
    if (typed !== "") {
      return unitByProduct.has(typed)
        ? { code: typed }
        : { issue: pending(rowNumber, "product_not_in_erp", typed) };
    }
    const description = cells.Descrição.trim();
    const code = single(productsByDescription.get(normalizeText(description)));
    return code === undefined
      ? { issue: pending(rowNumber, "no_single_erp_product", description) }
      : {
          code,
          correction: corrected(
            rowNumber,
            "product_by_description",
            description,
            code,
          ),
        };
  };

  return {
    customer,
    product,
    sellerOf: (customerCode: string) =>
      sellerByCustomer.get(customerCode) ?? "",
    unitOf: (productCode: string) => unitByProduct.get(productCode) ?? "",
  };
}

type Matchers = ReturnType<typeof buildMatchers>;

/** The single-row rules of design D3, steps 4 to 7: a candidate or the reason it is pending. */
function planRow(
  row: OrderLineRow,
  read: Read,
  matchers: Matchers,
): Candidate | LoadIssue {
  if ("unreadable" in read)
    return pending(row.rowNumber, "unreadable_value", read.unreadable);
  const { values } = read;
  const status = parseOrderStatus(row.cells.Status);
  if (!status)
    return pending(row.rowNumber, "unknown_status", row.cells.Status.trim());

  const customer = matchers.customer(row);
  if ("issue" in customer) return customer.issue;
  const product = matchers.product(row);
  if ("issue" in product) return product.issue;

  const unit = values.unit?.toUpperCase();
  if (
    unit !== undefined &&
    unit !== matchers.unitOf(product.code).toUpperCase()
  )
    return pending(row.rowNumber, "unreadable_quantity", row.cells.Qtd.trim());

  return {
    row,
    values,
    status,
    customerCode: customer.code,
    productCode: product.code,
    sellerName: legacySellerName(row.cells.Vendedor),
    corrections: [customer.correction, product.correction].filter(
      (item) => item !== undefined,
    ),
  };
}

/** Every candidate sharing order and product with another goes to pending (RN-06). */
function withoutConflicts(
  candidates: readonly Candidate[],
  issues: LoadIssue[],
): Candidate[] {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    const key = lineKey(candidate);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return candidates.filter((candidate) => {
    if (counts.get(lineKey(candidate)) === 1) return true;
    issues.push(
      pending(
        candidate.row.rowNumber,
        "conflicting_duplicate",
        lineKey(candidate),
      ),
    );
    return false;
  });
}

/**
 * The quantity to store (design D4): a suspicious quantity loses its extra
 * zeros only when the order's spreadsheet receivables confirm the corrected
 * quantity and not the typed one; otherwise it is kept as typed.
 */
function checkedQuantity(
  candidate: Candidate,
  lines: readonly Candidate[],
  medianByProduct: ReadonlyMap<string, number>,
  receivablesByOrder: ReadonlyMap<number, OrderReceivables>,
): number {
  const { quantity, unitPriceCents, orderNumber } = candidate.values;
  const productMedian = medianByProduct.get(candidate.productCode) ?? 0;
  if (candidate.status !== "INVOICED") return quantity;
  if (!(quantity > SUSPICIOUS_FACTOR * productMedian)) return quantity;
  const receivables = receivablesByOrder.get(orderNumber);
  if (!receivables) return quantity;

  const others = lines
    .filter(
      (other) =>
        other !== candidate &&
        other.status === "INVOICED" &&
        other.values.orderNumber === orderNumber,
    )
    .reduce(
      (sum, other) => sum + other.values.quantity * other.values.unitPriceCents,
      0,
    );
  const confirms = (tried: number) =>
    Math.abs(receivables.totalCents - (others + tried * unitPriceCents)) <=
    receivables.count;

  if (confirms(quantity)) return quantity;
  const divisor = EXTRA_ZEROS.find(
    (tried) => quantity % tried === 0 && confirms(quantity / tried),
  );
  return divisor === undefined ? quantity : quantity / divisor;
}

function medianQuantities(
  lines: readonly Candidate[],
): ReadonlyMap<string, number> {
  const quantities = new Map<string, number[]>();
  for (const { productCode, values } of lines) {
    quantities.set(productCode, [
      ...(quantities.get(productCode) ?? []),
      values.quantity,
    ]);
  }
  return new Map(
    [...quantities].map(([code, values]) => [code, median(values)]),
  );
}

/**
 * Plans the legacy order lines: one format, links to ERP customers and
 * products, the ERP seller, duplicates, cancelled lines, and suspicious
 * quantities (F11, US-011, RN-09, RN-16; design D3 and D4).
 */
export function planOrders(
  rows: readonly OrderLineRow[],
  context: OrdersContext,
): OrdersPlan {
  const matchers = buildMatchers(context);
  const issues: LoadIssue[] = [];
  const candidates: Candidate[] = [];
  const seenText = new Set<string>();
  const seenStored = new Set<string>();

  for (const row of rows) {
    if (isBlank(row)) {
      issues.push(discarded(row.rowNumber, "blank_row"));
      continue;
    }
    if (isTotal(row)) {
      issues.push(discarded(row.rowNumber, "total_row"));
      continue;
    }
    if (!firstSeen(seenText, row.rawLine)) {
      issues.push(discarded(row.rowNumber, "exact_duplicate"));
      continue;
    }
    const planned = planRow(row, readValues(row.cells), matchers);
    if ("treatment" in planned) issues.push(planned);
    else if (!firstSeen(seenStored, storedKey(planned)))
      issues.push(discarded(row.rowNumber, "exact_duplicate"));
    else candidates.push(planned);
  }

  const survivors = withoutConflicts(candidates, issues);
  const medianByProduct = medianQuantities(survivors);

  const lines = survivors.map((candidate): LegacyOrderLine => {
    const { row, values, status, customerCode, productCode, sellerName } =
      candidate;
    issues.push(...candidate.corrections);

    const quantity = checkedQuantity(
      candidate,
      survivors,
      medianByProduct,
      context.receivablesByOrder,
    );
    if (quantity !== values.quantity) {
      issues.push(
        corrected(
          row.rowNumber,
          "quantity_corrected",
          String(values.quantity),
          String(quantity),
        ),
      );
    }

    const sellerCode = matchers.sellerOf(customerCode);
    if (sellerName === undefined) {
      issues.push(
        corrected(
          row.rowNumber,
          "unknown_seller_nickname",
          row.cells.Vendedor.trim(),
          sellerCode,
        ),
      );
    }

    return {
      rowNumber: row.rowNumber,
      orderNumber: values.orderNumber,
      orderedAt: values.orderedAt,
      customerCode,
      sellerCode,
      legacySellerName: sellerName ?? null,
      productCode,
      quantity,
      unitPriceCents: values.unitPriceCents,
      totalCents: quantity * values.unitPriceCents,
      status,
      rowText: row.rawLine,
    };
  });

  issues.sort((a, b) => a.rowNumber - b.rowNumber);
  return {
    lines,
    issues,
    counts: countPlan(rows.length, lines.length, issues),
    salesTotalCents: lines
      .filter((line) => line.status === "INVOICED")
      .reduce((sum, line) => sum + line.totalCents, 0),
  };
}
