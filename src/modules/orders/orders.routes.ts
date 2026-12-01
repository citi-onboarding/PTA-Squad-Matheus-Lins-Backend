import { Router } from "express";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import {
  addOrderItemBodySchema,
  changeOrderItemBodySchema,
  createOrderBodySchema,
  orderDetailSchema,
  orderItemParamsSchema,
  orderParamsSchema,
} from "./orders.schemas.js";
import { OrderRuleError } from "./orders.service.js";
import type {
  OrderDetail,
  OrderDraftService,
  OrderErrorCode,
} from "./orders.service.js";

export interface OrdersRouterDependencies {
  service: OrderDraftService;
  requireAuth: RequestHandler;
  now: () => Date;
}

const statusByCode: Record<OrderErrorCode, [number, string]> = {
  INVALID_QUANTITY: [400, "Bad Request"],
  FORBIDDEN: [403, "Forbidden"],
  NOT_FOUND: [404, "Not Found"],
  NOT_EDITABLE: [409, "Conflict"],
  UNPROCESSABLE: [422, "Unprocessable Content"],
};

function principal(request: Request) {
  if (!request.user) throw unauthorized();
  return request.user;
}

/**
 * Serializes the order detail through its contract. A mismatch is our fault,
 * so it becomes a logged 500, never a client 400 (same as the customers module).
 */
function body(order: OrderDetail) {
  const result = orderDetailSchema.safeParse({
    ...order,
    updatedAt: order.updatedAt.toISOString(),
  });
  if (!result.success) throw new Error("Invalid order response.");
  return result.data;
}

/** Maps a broken order rule to Problem Details; other errors pass on. */
const orderProblems: ErrorRequestHandler = (
  error,
  _request,
  _response,
  next,
) => {
  if (!(error instanceof OrderRuleError)) {
    next(error);
    return;
  }
  const [status, title] = statusByCode[error.code];
  next(new HttpProblem(status, title, error.message));
};

export function createOrdersRouter({
  service,
  requireAuth,
  now,
}: OrdersRouterDependencies): Router {
  const router = Router();
  router.use(requireAuth);

  router.post("/", async (request, response) => {
    const { customerCode } = createOrderBodySchema.parse(request.body);
    const { created, order } = await service.createDraft(
      principal(request),
      customerCode,
      now(),
    );
    response.status(created ? 201 : 200).json(body(order));
  });

  router.get("/:id", async (request, response) => {
    const { id } = orderParamsSchema.parse(request.params);
    response.json(body(await service.getOrder(principal(request), id, now())));
  });

  router.post("/:id/items", async (request, response) => {
    const { id } = orderParamsSchema.parse(request.params);
    const item = addOrderItemBodySchema.parse(request.body);
    response.json(
      body(await service.addItem(principal(request), id, item, now())),
    );
  });

  router.patch("/:id/items/:productCode", async (request, response) => {
    const { id, productCode } = orderItemParamsSchema.parse(request.params);
    const { quantity } = changeOrderItemBodySchema.parse(request.body);
    response.json(
      body(
        await service.changeItem(
          principal(request),
          id,
          { productCode, quantity },
          now(),
        ),
      ),
    );
  });

  router.delete("/:id/items/:productCode", async (request, response) => {
    const { id, productCode } = orderItemParamsSchema.parse(request.params);
    response.json(
      body(
        await service.removeItem(principal(request), id, productCode, now()),
      ),
    );
  });

  router.use(orderProblems);
  return router;
}
