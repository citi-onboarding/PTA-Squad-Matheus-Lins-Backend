import type { OrderDrafting } from "../modules/documents/order-drafting.js";
import type { OrderErrorCode } from "../modules/orders/orders.service.js";
import {
  OrderDraftService,
  OrderRuleError,
} from "../modules/orders/orders.service.js";
import type { OrderRepository } from "../modules/orders/orders.repository.js";
import { HttpProblem } from "../shared/http/problem.js";

/**
 * How a broken order rule answers a document confirmation (F19 #18): every
 * item problem is 422, as the task contract says, unlike the item routes.
 */
const statusByCode: Record<OrderErrorCode, [number, string]> = {
  INVALID_QUANTITY: [422, "Unprocessable Content"],
  FORBIDDEN: [403, "Forbidden"],
  NOT_FOUND: [422, "Unprocessable Content"],
  NOT_EDITABLE: [409, "Conflict"],
  UNPROCESSABLE: [422, "Unprocessable Content"],
};

/** The documents module's port, served by the F05 draft rules (design D5). */
export function createDocumentOrderDrafting(
  repository: OrderRepository,
): OrderDrafting {
  const service = new OrderDraftService(repository);
  return {
    async draftFromDocument(user, input, now) {
      try {
        const { completedExisting, order } = await service.draftFromDocument(
          user,
          input,
          now,
        );
        return {
          completedExisting,
          order: {
            id: order.id,
            status: order.status,
            source: order.source,
            customerCode: order.customerCode,
            totalCents: order.totalCents,
            items: order.items,
          },
        };
      } catch (error) {
        if (!(error instanceof OrderRuleError)) throw error;
        const [status, title] = statusByCode[error.code];
        throw new HttpProblem(status, title, error.message);
      }
    },
  };
}
