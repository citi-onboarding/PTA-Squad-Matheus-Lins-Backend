import { singleCustomerOf } from "./history-load.orders-index.js";
import type { OrderIndex } from "./history-load.orders-index.js";
import {
  parseCustomerCode,
  parseInstallment,
  parseLegacyAmount,
  parseLegacyDate,
  parseReceivableStatus,
} from "./history-load.parsers.js";
import type { ReceivableStatus } from "./history-load.parsers.js";
import {
  corrected,
  countPlan,
  discarded,
  pending,
} from "./history-load.types.js";
import type { LoadCounts, LoadIssue } from "./history-load.types.js";

export const RECEIVABLE_COLUMNS = [
  "id_titulo",
  "id_cliente",
  "num_pedido",
  "parcela",
  "valor",
  "data_emissao",
  "data_vencimento",
  "data_pagamento",
  "status",
] as const;

export type ReceivableColumn = (typeof RECEIVABLE_COLUMNS)[number];

/** One line of `titulos.csv`, as text. */
export interface ReceivableRow {
  rowNumber: number;
  /** The original line, kept with the loaded receivable (RN-16). */
  rawLine: string;
  cells: Readonly<Record<ReceivableColumn, string>>;
}

export interface ReceivablesContext {
  orderIndex: OrderIndex;
  /** Codes of the customers stored from the ERP. */
  erpCustomerCodes: ReadonlySet<string>;
  /** Numbers of the receivables stored with `source = ERP`. */
  erpReceivableNumbers: ReadonlySet<number>;
}

export interface LegacyReceivable {
  rowNumber: number;
  number: number;
  customerCode: string;
  legacyOrderNumber: number | null;
  installment: string;
  amountCents: number;
  issuedAt: Date;
  dueAt: Date;
  paidAt: Date | null;
  status: ReceivableStatus;
  legacyRowText: string;
}

export interface ReceivablesPlan {
  receivables: LegacyReceivable[];
  issues: LoadIssue[];
  counts: LoadCounts;
}

/** From this day on, receivables come only from the ERP. */
const ERP_ONLY_FROM = new Date("2026-10-01T00:00:00-03:00");

type ReadValues = Omit<
  LegacyReceivable,
  "rowNumber" | "customerCode" | "legacyRowText"
>;

/** Largest value of the PostgreSQL `integer` columns the receivable is stored in. */
const MAX_INT = 2_147_483_647;

const wholeNumber = (text: string): number | undefined => {
  const value = text.trim();
  return /^\d+$/.test(value) && Number(value) <= MAX_INT
    ? Number(value)
    : undefined;
};

/** Cents that fit the column; only `Estornado` rows (discarded earlier) may be negative. */
const storableAmount = (text: string): number | undefined => {
  const cents = parseLegacyAmount(text);
  return cents !== undefined && cents >= 0 && cents <= MAX_INT
    ? cents
    : undefined;
};

/** Every value of the row except the customer, or the first unreadable column. */
function readValues(
  cells: ReceivableRow["cells"],
): { values: ReadValues } | { unreadable: ReceivableColumn } {
  const number = wholeNumber(cells.id_titulo);
  if (number === undefined) return { unreadable: "id_titulo" };
  const orderText = cells.num_pedido.trim();
  const legacyOrderNumber = orderText === "" ? null : wholeNumber(orderText);
  if (legacyOrderNumber === undefined) return { unreadable: "num_pedido" };
  const installment = parseInstallment(cells.parcela);
  if (installment === undefined) return { unreadable: "parcela" };
  const amountCents = storableAmount(cells.valor);
  if (amountCents === undefined) return { unreadable: "valor" };
  const issuedAt = parseLegacyDate(cells.data_emissao);
  if (issuedAt === undefined) return { unreadable: "data_emissao" };
  const dueAt = parseLegacyDate(cells.data_vencimento);
  if (dueAt === undefined) return { unreadable: "data_vencimento" };
  const paidText = cells.data_pagamento.trim();
  const paidAt = paidText === "" ? null : parseLegacyDate(paidText);
  if (paidAt === undefined) return { unreadable: "data_pagamento" };
  const status = parseReceivableStatus(cells.status);
  if (status?.kind !== "status") return { unreadable: "status" };

  return {
    values: {
      number,
      legacyOrderNumber,
      installment,
      amountCents,
      issuedAt,
      dueAt,
      paidAt,
      status: status.status,
    },
  };
}

/** A CSV row read once, with the keys that compare it with the other rows. */
interface ReadRow {
  row: ReceivableRow;
  /** Absent for an `Estornado` row, which is discarded without being read. */
  read?: ReturnType<typeof readValues>;
  /**
   * What makes two rows the same receivable: the values after format
   * conversion, so `01/03` equals `1/3` and `R$ 2.358,78` equals `2358,78`.
   * An unreadable or reversed row is compared by its text (design D5).
   */
  contentKey: string;
  /** The receivable number, the unique key of a receivable (ADR 0002). */
  numberKey: string;
}

function readRow(row: ReceivableRow): ReadRow {
  const { cells } = row;
  const numberKey = String(
    wholeNumber(cells.id_titulo) ?? cells.id_titulo.trim(),
  );
  const textKey = [
    "text",
    ...RECEIVABLE_COLUMNS.map((column) => cells[column].trim()),
  ].join("\u0000");

  if (parseReceivableStatus(cells.status)?.kind === "reversed") {
    return { row, contentKey: textKey, numberKey };
  }
  const read = readValues(cells);
  if ("unreadable" in read)
    return { row, read, contentKey: textKey, numberKey };

  const { values } = read;
  const contentKey = [
    "values",
    values.number,
    values.legacyOrderNumber ?? "",
    values.installment,
    values.amountCents,
    values.issuedAt.getTime(),
    values.dueAt.getTime(),
    values.paidAt?.getTime() ?? "",
    values.status,
    cells.id_cliente.trim().toUpperCase(),
  ].join("\u0000");
  return { row, read, contentKey, numberKey };
}

/**
 * Receivable numbers found with different values, including another
 * installment. Duplicates add nothing, because rows are compared by their
 * converted values; reversals are left out, so a reversal never makes the
 * receivable it reverses a conflict.
 */
function conflictingNumbers(rows: readonly ReadRow[]): ReadonlySet<string> {
  const contents = new Map<string, Set<string>>();
  for (const { read, contentKey, numberKey } of rows) {
    if (read === undefined) continue;
    const seen = contents.get(numberKey) ?? new Set<string>();
    seen.add(contentKey);
    contents.set(numberKey, seen);
  }
  return new Set(
    [...contents].filter(([, seen]) => seen.size > 1).map(([key]) => key),
  );
}

type CustomerOutcome =
  { customerCode: string; correction?: LoadIssue } | { pending: LoadIssue };

/** The row's ERP customer code, with its correction, or why it must wait. */
function resolveCustomer(
  rowNumber: number,
  text: string,
  orderNumber: number | null,
  orderIndex: OrderIndex,
): CustomerOutcome {
  const original = text.trim();
  const parsed = parseCustomerCode(text);
  const orderCustomer =
    orderNumber === null
      ? undefined
      : singleCustomerOf(orderIndex, orderNumber);

  if (parsed === undefined) {
    return { pending: pending(rowNumber, "unreadable_value", original) };
  }
  if (parsed.kind === "standard") return { customerCode: parsed.code };
  if (parsed.kind === "three-digit") {
    return orderCustomer === parsed.code
      ? {
          customerCode: parsed.code,
          correction: corrected(
            rowNumber,
            "customer_code_rewritten",
            original,
            parsed.code,
          ),
        }
      : { pending: pending(rowNumber, "code_order_mismatch", original) };
  }
  return orderCustomer === undefined
    ? { pending: pending(rowNumber, "no_single_order_customer", original) }
    : {
        customerCode: orderCustomer,
        correction: corrected(
          rowNumber,
          "customer_from_order",
          original,
          orderCustomer,
        ),
      };
}

/** Rules in the order of design D5: the first one that applies decides the row. */
function planRow(
  { row, read, numberKey }: ReadRow,
  context: ReceivablesContext,
  conflicts: ReadonlySet<string>,
): { receivable: LegacyReceivable; correction?: LoadIssue } | LoadIssue {
  const { rowNumber, rawLine, cells } = row;

  if (read === undefined) {
    return discarded(rowNumber, "reversed_receivable", cells.status.trim());
  }
  if ("unreadable" in read) {
    const column = read.unreadable;
    return pending(
      rowNumber,
      "unreadable_value",
      `${column}=${cells[column].trim()}`,
    );
  }
  const { values } = read;
  const number = String(values.number);

  if (context.erpReceivableNumbers.has(values.number)) {
    return discarded(rowNumber, "erp_wins", number);
  }
  if (conflicts.has(numberKey)) {
    return pending(rowNumber, "conflicting_duplicate", number);
  }
  if (values.issuedAt >= ERP_ONLY_FROM) {
    return pending(rowNumber, "october_not_in_erp", number);
  }

  const customer = resolveCustomer(
    rowNumber,
    cells.id_cliente,
    values.legacyOrderNumber,
    context.orderIndex,
  );
  if ("pending" in customer) return customer.pending;
  if (!context.erpCustomerCodes.has(customer.customerCode)) {
    return pending(rowNumber, "customer_not_in_erp", customer.customerCode);
  }

  return {
    receivable: {
      rowNumber,
      customerCode: customer.customerCode,
      legacyRowText: rawLine,
      ...values,
    },
    ...(customer.correction ? { correction: customer.correction } : {}),
  };
}

export function planReceivables(
  rows: readonly ReceivableRow[],
  context: ReceivablesContext,
): ReceivablesPlan {
  const receivables: LegacyReceivable[] = [];
  const issues: LoadIssue[] = [];
  const readRows = rows.map(readRow);
  const conflicts = conflictingNumbers(readRows);
  const seenRows = new Set<string>();

  for (const readRow of readRows) {
    if (seenRows.has(readRow.contentKey)) {
      issues.push(discarded(readRow.row.rowNumber, "exact_duplicate"));
      continue;
    }
    seenRows.add(readRow.contentKey);

    const outcome = planRow(readRow, context, conflicts);
    if ("receivable" in outcome) {
      if (outcome.correction) issues.push(outcome.correction);
      receivables.push(outcome.receivable);
    } else {
      issues.push(outcome);
    }
  }

  return {
    receivables,
    issues,
    counts: countPlan(rows.length, receivables.length, issues),
  };
}
