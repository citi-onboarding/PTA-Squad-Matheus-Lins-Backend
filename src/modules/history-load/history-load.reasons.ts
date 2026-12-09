import type { IssueReason } from "./history-load.types.js";

/**
 * The Portuguese label of every reason code the load records (F12, US-012,
 * design D3). Typed by `IssueReason`, so a new code without a label does not
 * compile; a test also checks the codes of the load.
 */
export const REASON_LABELS: Readonly<Record<IssueReason, string>> = {
  blank_row: "Linha em branco",
  total_row: "Linha de total",
  not_in_erp: "Não está no ERP",
  no_single_erp_customer: "Nenhum ou mais de um cliente no ERP",
  customer_not_in_erp: "Cliente não está no ERP",
  erp_value_wins: "Valor do ERP prevaleceu",
  exact_duplicate: "Linha repetida",
  conflicting_duplicate: "Linha repetida com valores diferentes",
  erp_wins: "O ERP prevaleceu",
  october_not_in_erp: "Título de outubro ausente no ERP",
  reversed_receivable: "Título estornado",
  code_order_mismatch: "Código do cliente não bate com o pedido",
  no_single_order_customer: "Pedido sem um cliente único",
  customer_code_rewritten: "Código do cliente reescrito",
  customer_from_order: "Cliente identificado pelo pedido",
  unreadable_value: "Valor ilegível",
  unknown_status: "Situação desconhecida",
  unreadable_quantity: "Quantidade ilegível",
  no_single_erp_product: "Nenhum ou mais de um produto no ERP",
  product_not_in_erp: "Produto não está no ERP",
  customer_by_name: "Cliente identificado pelo nome",
  product_by_description: "Produto identificado pela descrição",
  quantity_corrected: "Quantidade corrigida",
  unknown_seller_nickname: "Apelido de vendedor desconhecido",
};

/** Every reason code, for validating a filter. */
export const ISSUE_REASONS = Object.keys(REASON_LABELS) as [
  IssueReason,
  ...IssueReason[],
];

/** The label of a reason code; an unknown (older) code is shown as itself. */
export function reasonLabel(reason: string): string {
  return Object.hasOwn(REASON_LABELS, reason)
    ? REASON_LABELS[reason as IssueReason]
    : reason;
}
