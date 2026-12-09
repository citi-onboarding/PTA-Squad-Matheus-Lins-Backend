import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";

/** The draft order a confirmation produced, as the document routes answer it. */
export interface ConfirmedOrder {
  id: number;
  status: string;
  source: string;
  customerCode: string;
  totalCents: number;
  items: {
    productCode: string;
    description: string;
    unit: string;
    quantity: number;
    unitPriceCents: number;
    subtotalCents: number;
    documentId: number | null;
  }[];
}

/**
 * What the documents module needs from the orders module (F19 #18, design
 * D5). `src/app` implements it, so neither module imports the other. A broken
 * order rule must reach the caller as an `HttpProblem`.
 */
export interface OrderDrafting {
  draftFromDocument(
    user: CustomerPrincipal,
    input: {
      customerCode: string;
      documentId: number;
      items: readonly { productCode: string; quantity: number }[];
    },
    now: Date,
  ): Promise<{ completedExisting: boolean; order: ConfirmedOrder }>;
}
