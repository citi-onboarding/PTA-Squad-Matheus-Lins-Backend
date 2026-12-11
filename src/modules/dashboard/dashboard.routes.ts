import { Router } from "express";
import type { RequestHandler } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  monthParamsSchema,
  monthRevenueDetailSchema,
  monthlyRevenueQuerySchema,
  monthlyRevenueSchema,
  overdueCustomersQuerySchema,
  overdueCustomersSchema,
  weeklyRevenueQuerySchema,
  weeklyRevenueSchema,
} from "./dashboard.schemas.js";
import type { DashboardService } from "./dashboard.service.js";

function validatedResponse<T>(schema: ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error("Invalid dashboard response.");
  return result.data;
}

/**
 * `GET /dashboard/weekly-revenue`, `GET /dashboard/overdue-customers` (F13,
 * F14), and `GET /dashboard/monthly-revenue[/:month]` (F15).
 */
export function createDashboardRouter({
  service,
  requireAuth,
  now,
}: {
  service: DashboardService;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use(requireAuth, requireRole("MANAGER", "FINANCE"));

  router.get("/weekly-revenue", async (request, response) => {
    const { week } = weeklyRevenueQuerySchema.parse(request.query);
    const revenue = await service.weeklyRevenue(week, now());
    response.json(
      validatedResponse(weeklyRevenueSchema, {
        ...revenue,
        lastSyncAt: revenue.lastSyncAt?.toISOString() ?? null,
      }),
    );
  });

  router.get("/overdue-customers", async (request, response) => {
    const { sellerCode } = overdueCustomersQuerySchema.parse(request.query);
    const customers = await service.overdueCustomers(sellerCode, now());
    response.json(validatedResponse(overdueCustomersSchema, customers));
  });

  router.get("/monthly-revenue", async (request, response) => {
    const { from, to } = monthlyRevenueQuerySchema(now()).parse(request.query);
    const revenue = await service.monthlyRevenue(from, to);
    response.json(
      validatedResponse(monthlyRevenueSchema, {
        ...revenue,
        lastSyncAt: revenue.lastSyncAt?.toISOString() ?? null,
      }),
    );
  });

  router.get("/monthly-revenue/:month", async (request, response) => {
    const { month } = monthParamsSchema(now()).parse(request.params);
    const detail = await service.monthRevenue(month);
    response.json(validatedResponse(monthRevenueDetailSchema, detail));
  });

  router.use((_request, _response, next) => {
    next(new HttpProblem(404, "Not Found", "The route was not found."));
  });
  return router;
}
