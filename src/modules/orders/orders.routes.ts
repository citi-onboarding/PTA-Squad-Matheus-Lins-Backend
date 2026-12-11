import { Router } from "express";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  submittedOrderSchema,
  submissionProblemSchema,
  submitOrderBodySchema,
  submitOrderParamsSchema,
} from "./order-submission.schemas.js";
import {
  financeAlertsSchema,
  financeQueueSchema,
  financeRefusalBodySchema,
  forwardToFinanceBodySchema,
} from "./order-finance.schemas.js";
import type { OrderFinanceService } from "./order-finance.service.js";
import { OrderSubmissionError } from "./order-submission.service.js";
import type { OrderSubmissionService } from "./order-submission.service.js";
import {
  addOrderItemBodySchema,
  cancelOrderBodySchema,
  changeOrderItemBodySchema,
  createOrderBodySchema,
  orderDetailSchema,
  orderItemParamsSchema,
  orderParamsSchema,
} from "./orders.schemas.js";
import {
  orderHistorySchema,
  orderListQuerySchema,
  orderListSchema,
  orderSellersSchema,
} from "./order-tracking.schemas.js";
import type {
  OrderHistoryEntry,
  OrderSummary,
} from "./order-tracking.repository.js";
import type { OrderTrackingService } from "./order-tracking.service.js";
import { OrderRuleError } from "./orders.service.js";
import type {
  OrderDetail,
  OrderDraftService,
  OrderErrorCode,
} from "./orders.service.js";

export interface OrdersRouterDependencies {
  service: OrderDraftService;
  submission: OrderSubmissionService;
  finance: OrderFinanceService;
  tracking: OrderTrackingService;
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
    createdAt: order.createdAt.toISOString(),
  });
  if (!result.success) throw new Error("Invalid order response.");
  return result.data;
}

/** Serializes the order listing through its contract (500 on a mismatch). */
function listBody(orders: OrderSummary[]) {
  const result = orderListSchema.safeParse({
    items: orders.map((order) => ({
      ...order,
      createdAt: order.createdAt.toISOString(),
    })),
  });
  if (!result.success) throw new Error("Invalid order list response.");
  return result.data;
}

/** Serializes a confirmed ERP send, by submission or approval (500 on a mismatch). */
function submittedBody(order: unknown) {
  const result = submittedOrderSchema.safeParse(order);
  if (!result.success) throw new Error("Invalid order submission response.");
  return result.data;
}

/** Serializes the status history through its contract (500 on a mismatch). */
function historyBody(entries: OrderHistoryEntry[]) {
  const result = orderHistorySchema.safeParse({
    items: entries.map((entry) => ({ ...entry, at: entry.at.toISOString() })),
  });
  if (!result.success) throw new Error("Invalid order history response.");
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

const submissionExtensions = submissionProblemSchema.pick({
  code: true,
  reason: true,
  totalCents: true,
  changes: true,
  priceReviewId: true,
  availableLimitCents: true,
  excessCents: true,
});

const submissionTitles = {
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Content",
  502: "Bad Gateway",
};

const submissionProblems: ErrorRequestHandler = (
  error,
  _request,
  _response,
  next,
) => {
  if (!(error instanceof OrderSubmissionError)) {
    next(error);
    return;
  }
  const extensions = submissionExtensions.safeParse({
    code: error.code,
    ...error.data,
  });
  if (!extensions.success) {
    next(new Error("Invalid order submission problem."));
    return;
  }
  next(
    new HttpProblem(
      error.status,
      submissionTitles[error.status],
      error.message,
      "about:blank",
      extensions.data,
    ),
  );
};

export function createOrdersRouter({
  service,
  submission,
  finance,
  tracking,
  requireAuth,
  now,
}: OrdersRouterDependencies): Router {
  const router = Router();
  router.use(requireAuth);

  // F09; task #36 (US-010, §4.2): the manager and finance list every order.
  router.get(
    "/",
    requireRole("SELLER", "MANAGER", "FINANCE"),
    async (request, response) => {
      const filters = orderListQuerySchema.parse(request.query);
      response.json(
        listBody(await tracking.listOrders(principal(request), filters)),
      );
    },
  );

  // Task #36: the sellers for the filter; declared before "/:id".
  router.get(
    "/sellers",
    requireRole("MANAGER", "FINANCE"),
    async (_request, response) => {
      const result = orderSellersSchema.safeParse({
        items: await tracking.listSellers(),
      });
      if (!result.success) throw new Error("Invalid sellers response.");
      response.json(result.data);
    },
  );

  router.get("/:id/history", async (request, response) => {
    const { id } = orderParamsSchema.parse(request.params);
    response.json(
      historyBody(await tracking.readHistory(principal(request), id)),
    );
  });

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

  router.post(
    "/:id/submit",
    requireRole("SELLER", "MANAGER"),
    async (request, response) => {
      const { id } = submitOrderParamsSchema.parse(request.params);
      const input = submitOrderBodySchema.parse(request.body ?? {});
      response.json(
        submittedBody(await submission.submit(principal(request), id, input)),
      );
    },
  );

  // F08 (US-008): forward a credit-blocked order to finance.
  router.post(
    "/:id/forward-to-finance",
    requireRole("SELLER", "MANAGER"),
    async (request, response) => {
      const { id } = orderParamsSchema.parse(request.params);
      const { justification } = forwardToFinanceBodySchema.parse(request.body);
      const user = principal(request);
      const at = now();
      await finance.forward(user, id, justification, at);
      response.json(body(await service.getOrder(user, id, at)));
    },
  );

  // F08: finance approves and the order is sent to the ERP (US-007 send).
  router.post(
    "/:id/finance-approval",
    requireRole("FINANCE"),
    async (request, response) => {
      const { id } = submitOrderParamsSchema.parse(request.params);
      const input = submitOrderBodySchema.parse(request.body ?? {});
      response.json(
        submittedBody(await submission.approve(principal(request), id, input)),
      );
    },
  );

  // F08: finance refuses with a reason; REJECTED is final.
  router.post(
    "/:id/finance-refusal",
    requireRole("FINANCE"),
    async (request, response) => {
      const { id } = orderParamsSchema.parse(request.params);
      const { reason } = financeRefusalBodySchema.parse(request.body);
      const user = principal(request);
      const at = now();
      await finance.refuse(user, id, reason, at);
      response.json(body(await service.getOrder(user, id, at)));
    },
  );

  // Task #38 (F08, RN-12): cancel a draft or credit-blocked order.
  router.post(
    "/:id/cancel",
    requireRole("SELLER", "MANAGER"),
    async (request, response) => {
      const { id } = orderParamsSchema.parse(request.params);
      const { reason } = cancelOrderBodySchema.parse(request.body ?? {});
      response.json(
        body(
          await service.cancel(
            principal(request),
            id,
            reason?.length ? reason : null,
            now(),
          ),
        ),
      );
    },
  );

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

  router.use(submissionProblems);
  router.use(orderProblems);
  return router;
}

export interface FinanceRouterDependencies {
  finance: OrderFinanceService;
  requireAuth: RequestHandler;
  now: () => Date;
}

/** F08 (US-008): the finance queue, for finance only. */
export function createFinanceRouter({
  finance,
  requireAuth,
  now,
}: FinanceRouterDependencies): Router {
  const router = Router();
  router.use(requireAuth);
  router.get("/queue", requireRole("FINANCE"), async (_request, response) => {
    const items = await finance.queue(now());
    const result = financeQueueSchema.safeParse({
      items: items.map((item) => ({
        ...item,
        forwardedAt: item.forwardedAt.toISOString(),
      })),
    });
    if (!result.success) throw new Error("Invalid finance queue response.");
    response.json(result.data);
  });
  router.use(orderProblems);
  return router;
}

export function createFinanceAlertsRouter({
  finance,
  requireAuth,
  now,
}: FinanceRouterDependencies): Router {
  const router = Router();
  router.get(
    "/awaiting-finance",
    requireAuth,
    requireRole("MANAGER"),
    async (_request, response) => {
      const items = await finance.alerts(now());
      const result = financeAlertsSchema.safeParse({
        items: items.map((item) => ({
          ...item,
          forwardedAt: item.forwardedAt.toISOString(),
        })),
      });
      if (!result.success) throw new Error("Invalid finance alerts response.");
      response.json(result.data);
    },
  );
  return router;
}
