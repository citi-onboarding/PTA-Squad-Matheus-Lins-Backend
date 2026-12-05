import { Router } from "express";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  churnContactBodySchema,
  churnContactSchema,
  churnRiskCustomerParamsSchema,
  churnRiskListQuerySchema,
  churnRiskListSchema,
} from "./churn-risks.schemas.js";
import { ChurnAccessDenied } from "./churn-risks.service.js";
import type { ChurnRiskItem, ChurnRiskService } from "./churn-risks.service.js";

function principal(request: Request) {
  if (!request.user) throw unauthorized();
  return request.user;
}

/** A response that breaks its own contract is our fault: a logged 500. */
function validatedResponse<T>(schema: ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error("Invalid churn risk response.");
  return result.data;
}

/** One listing item in its wire shape: seller grouped, dates as ISO strings. */
function toListItem({ sellerCode, sellerName, ...item }: ChurnRiskItem) {
  return {
    ...item,
    seller: { code: sellerCode, name: sellerName },
    calculatedAt: item.calculatedAt.toISOString(),
    lastPurchaseAt: item.lastPurchaseAt?.toISOString() ?? null,
    lastContact: item.lastContact && {
      ...item.lastContact,
      contactedAt: item.lastContact.contactedAt.toISOString(),
    },
  };
}

const accessDenied: ErrorRequestHandler = (
  error,
  _request,
  _response,
  next,
) => {
  next(
    error instanceof ChurnAccessDenied
      ? new HttpProblem(403, "Forbidden", "Churn risk access is denied.")
      : error,
  );
};

export function createChurnRisksRouter({
  service,
  requireAuth,
  now,
}: {
  service: ChurnRiskService;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use(requireAuth, requireRole("SELLER", "MANAGER", "FINANCE"));

  router.get("/", async (request, response) => {
    const user = principal(request);
    const filters = churnRiskListQuerySchema.parse(request.query);
    const items = await service.list(user, filters, now());
    response.json(
      validatedResponse(churnRiskListSchema, { items: items.map(toListItem) }),
    );
  });

  router.post("/:customerCode/contacts", async (request, response) => {
    const user = principal(request);
    const { customerCode } = churnRiskCustomerParamsSchema.parse(
      request.params,
    );
    const { note } = churnContactBodySchema.parse(request.body ?? {});
    const result = await service.recordContact(user, customerCode, note, now());
    if (result.kind === "missing")
      throw new HttpProblem(404, "Not Found", "The customer was not found.");

    const { contact } = result;
    response.status(201).json(
      validatedResponse(churnContactSchema, {
        ...contact,
        contactedAt: contact.contactedAt.toISOString(),
      }),
    );
  });

  router.use(accessDenied);
  router.use((_request, _response, next) => {
    next(new HttpProblem(404, "Not Found", "The route was not found."));
  });
  return router;
}
