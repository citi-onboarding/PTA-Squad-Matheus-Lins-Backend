import { z } from "zod";

import { canAccessCustomer } from "../../shared/customer-portfolio.js";
import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";
import { customerOptionRecordSchema } from "./customer-match.js";
import type { DocumentDetail } from "./documents.repository.js";
import type { ContractProposal } from "./contract-proposal.js";
import type { OrderProposal } from "./order-proposal.js";

/** The document's customer as one reader may see it (ADR 0015): no credit. */
export interface DocumentCustomerView {
  code: string;
  legalName: string;
  cnpj: string;
  outsidePortfolio: boolean;
  seller: { code: string; name: string | null };
}

export interface DocumentOptionView {
  code: string;
  legalName: string;
  cnpj: string;
  motivo: string;
  outsidePortfolio: boolean;
}

/** The detail with the F18 #17 classification and customer for one reader. */
export interface DocumentView extends Omit<DocumentDetail, "customer"> {
  typeReason: string | null;
  customer: DocumentCustomerView | null;
  customerOptions: DocumentOptionView[];
  /** The order proposal of an order document (F19 #18), or null. */
  proposal: OrderProposal | null;
  /** The contract proposal of a contract document (F20 #19), or null. */
  contractProposal: ContractProposal | null;
}

/** The result of the latest finished run, or undefined (F18, F19, F20). */
export function latestResult(document: DocumentDetail): unknown {
  return [...document.runs]
    .reverse()
    .find((run) => run.finishedAt !== null && run.result !== null)?.result;
}

/** What a finished run stored beyond the F23 answer; old results lack it. */
const storedTriageSchema = z.object({
  typeReason: z.string(),
  customerOptions: z.array(customerOptionRecordSchema),
});

/**
 * The detail for one reader (ADR 0015): the customer and the options carry
 * identification only, marked when outside the reader's portfolio.
 */
export function viewOf(
  user: CustomerPrincipal,
  document: DocumentDetail,
  proposal: OrderProposal | null = null,
  contractProposal: ContractProposal | null = null,
): DocumentView {
  const latest = latestResult(document);
  const stored =
    document.status === "DONE"
      ? storedTriageSchema.safeParse(latest)
      : undefined;
  const triage = stored?.success ? stored.data : undefined;
  const outside = (sellerCode: string) => !canAccessCustomer(user, sellerCode);
  const { customer, ...detail } = document;
  return {
    ...detail,
    typeReason: triage?.typeReason ?? null,
    customer: customer && {
      code: customer.code,
      legalName: customer.legalName,
      cnpj: customer.cnpj,
      outsidePortfolio: outside(customer.sellerCode),
      seller: { code: customer.sellerCode, name: customer.sellerName },
    },
    customerOptions: (triage?.customerOptions ?? []).map((option) => ({
      code: option.code,
      legalName: option.legalName,
      cnpj: option.cnpj,
      motivo: option.motivo,
      outsidePortfolio: outside(option.sellerCode),
    })),
    proposal,
    contractProposal,
  };
}
