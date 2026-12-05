import { Router } from "express";
import type { Request, RequestHandler } from "express";
import type { ZodType } from "zod";

import { customerPortfolio } from "../../shared/customer-portfolio.js";
import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  customerCodeParamsSchema,
  customerDetailSchema,
  customerRefreshUnavailable,
  customerSearchQuerySchema,
  customerSearchResultSchema,
} from "./customers.schemas.js";
import type {
  CustomerDetailFound,
  CustomerService,
} from "./customers.service.js";

function forbidden() {
  return new HttpProblem(
    403,
    "Forbidden",
    "Customer portfolio access is denied.",
  );
}

function notFound() {
  return new HttpProblem(404, "Not Found", "The customer was not found.");
}

function consultationPrincipal(request: Request) {
  const principal = request.user;
  if (!principal) throw unauthorized();
  const portfolio = customerPortfolio(principal);
  if (portfolio === undefined) throw forbidden();
  return { principal, portfolio };
}

function validatedResponse<T>(schema: ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error("Invalid customer response.");
  return result.data;
}

function detailResponse({
  customer,
  credit,
  lastUpdatedAt,
  churnRisk,
}: CustomerDetailFound) {
  return validatedResponse(customerDetailSchema, {
    ...customer,
    ...credit,
    registeredAt: customer.registeredAt.toISOString(),
    overdueReceivables: credit.overdueReceivables.map((title) => ({
      ...title,
      dueAt: title.dueAt.toISOString(),
    })),
    lastUpdatedAt: lastUpdatedAt.toISOString(),
    churnRisk: churnRisk && {
      ...churnRisk,
      calculatedAt: churnRisk.calculatedAt.toISOString(),
    },
  });
}

export function createCustomersRouter({
  service,
  requireAuth,
  now,
}: {
  service: CustomerService;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use(requireAuth, requireRole("SELLER", "MANAGER", "FINANCE"));

  router.get("/", async (request, response) => {
    const { portfolio } = consultationPrincipal(request);
    const { q } = customerSearchQuerySchema.parse(request.query);
    const items = await service.search(portfolio, q, now());
    response.json(validatedResponse(customerSearchResultSchema, { items }));
  });

  router.get("/:code", async (request, response) => {
    const { principal } = consultationPrincipal(request);
    const { code } = customerCodeParamsSchema.parse(request.params);
    const result = await service.findDetail(code, principal, now());
    if (result.kind === "missing") throw notFound();
    if (result.kind === "forbidden") throw forbidden();

    response.json(detailResponse(result));
  });

  router.post("/:code/refresh", async (request, response) => {
    const { principal } = consultationPrincipal(request);
    const { code } = customerCodeParamsSchema.parse(request.params);
    const result = await service.refresh(code, principal, now);
    if (result.kind === "missing") throw notFound();
    if (result.kind === "forbidden") throw forbidden();
    if (result.kind === "unavailable")
      throw new HttpProblem(
        503,
        "Service Unavailable",
        "The ERP could not be reached; the stored customer data is shown.",
        "about:blank",
        validatedResponse(
          customerRefreshUnavailable.pick({ lastUpdatedAt: true }),
          { lastUpdatedAt: result.lastUpdatedAt.toISOString() },
        ),
      );

    response.json(detailResponse(result));
  });

  router.use((_request, _response, next) => {
    next(new HttpProblem(404, "Not Found", "The route was not found."));
  });
  return router;
}
