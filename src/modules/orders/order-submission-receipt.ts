import type {
  ErpCreateOrderBody,
  ErpOrder,
} from "../../shared/erp/erp-schemas.js";
import { MAX_AMOUNT_CENTS, subtotalOf, totalOf } from "./order-draft.rules.js";
import type { DraftLine } from "./order-draft.rules.js";
import type { SubmissionSnapshot } from "./order-submission.repository.js";

export function validAmounts(lines: readonly DraftLine[]): boolean {
  return (
    lines.every(
      (line) =>
        line.unitPriceCents >= 0 && subtotalOf(line) <= MAX_AMOUNT_CENTS,
    ) && totalOf(lines) <= MAX_AMOUNT_CENTS
  );
}

export function requestFor({
  order,
  lines,
}: SubmissionSnapshot): ErpCreateOrderBody {
  return {
    cliente: order.customerCode,
    itens: lines.map(({ productCode, quantity }) => ({
      produto: productCode,
      quantidade: quantity,
    })),
    referenciaPortal: String(order.id),
  };
}

export function receiptLines(
  receipt: ErpOrder,
  request: ErpCreateOrderBody,
): DraftLine[] | null {
  if (
    receipt.numero <= 0 ||
    receipt.numero > MAX_AMOUNT_CENTS ||
    receipt.referenciaPortal !== request.referenciaPortal ||
    receipt.cliente !== request.cliente ||
    receipt.itens.length !== request.itens.length
  )
    return null;

  const byProduct = new Map(receipt.itens.map((item) => [item.produto, item]));
  if (byProduct.size !== receipt.itens.length) return null;
  const lines: DraftLine[] = [];
  for (const { produto, quantidade } of request.itens) {
    const item = byProduct.get(produto);
    if (item?.quantidade !== quantidade) return null;
    const line = {
      productCode: produto,
      quantity: quantidade,
      unitPriceCents: item.precoUnitarioCentavos,
    };
    if (subtotalOf(line) !== item.subtotalCentavos) return null;
    lines.push(line);
  }
  if (!validAmounts(lines) || totalOf(lines) !== receipt.valorTotalCentavos)
    return null;
  return lines;
}
