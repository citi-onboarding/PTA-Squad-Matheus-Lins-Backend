import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { isCalendarDate } from "./dashboard.week.js";

export const weeklyRevenueQuerySchema = z.object({
  week: z
    .string()
    .refine(isCalendarDate, "Use a calendar date as YYYY-MM-DD.")
    .optional()
    .openapi({
      description:
        "Any day of the wanted Monday-to-Sunday week in America/Recife, as YYYY-MM-DD. Omit for the current week.",
      example: "2026-11-30",
    }),
});

export const overdueCustomersQuerySchema = z.object({
  sellerCode: z.string().trim().min(1).optional().openapi({
    description:
      "Exact seller code of one portfolio. Omit to list every portfolio.",
  }),
});

const cents = z.number().int().openapi({ description: "Integer cents (BRL)." });
const civilDate = z.iso.date();

export const weeklyRevenueSchema = z
  .object({
    weekStart: civilDate.openapi({ description: "The Monday." }),
    weekEnd: civilDate.openapi({ description: "The Sunday." }),
    totalCents: cents,
    previousTotalCents: cents,
    variationCents: cents,
    variationPercent: z.number().nullable().openapi({
      description:
        "Variation over the previous week in percent, one decimal place; null when the previous week had no revenue.",
    }),
    bySeller: z.array(
      z
        .object({
          sellerCode: z.string(),
          sellerName: z.string().openapi({
            description:
              "Equals sellerCode: the ERP identifies a seller by name.",
          }),
          totalCents: cents,
        })
        .openapi("SellerRevenue"),
    ),
    byState: z.array(
      z
        .object({ state: z.string(), totalCents: cents })
        .openapi("StateRevenue"),
    ),
    lastSyncAt: z.iso.datetime().nullable().openapi({
      description:
        "End of the last successful ERP receivables synchronization; null when there is none.",
    }),
  })
  .openapi("WeeklyRevenue");

export const overdueCustomersSchema = z
  .array(
    z
      .object({
        code: z.string(),
        legalName: z.string(),
        sellerCode: z.string(),
        sellerName: z.string().openapi({
          description:
            "Equals sellerCode: the ERP identifies a seller by name.",
        }),
        overdueCents: cents,
        maxDaysLate: z.number().int().nonnegative().openapi({
          description:
            "Largest number of civil days late in America/Recife, floored at zero.",
        }),
        overdueCount: z.number().int().positive(),
      })
      .openapi("OverdueCustomer"),
  )
  .openapi("OverdueCustomers");

const dashboardProblem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string().optional(),
    requestId: z.string().optional(),
    errors: z
      .array(z.object({ path: z.string(), message: z.string() }))
      .optional(),
  })
  .openapi("DashboardProblem");

function problem(description: string) {
  return {
    description,
    content: { "application/problem+json": { schema: dashboardProblem } },
  };
}

const security = [{ bearerAuth: [] }];
const errors = {
  401: problem("Missing, malformed, unknown, revoked, or expired session"),
  403: problem("Only managers and finance can read the dashboard"),
  500: problem("An unexpected error occurred"),
};

openApiRegistry.registerPath({
  method: "get",
  path: "/dashboard/weekly-revenue",
  tags: ["dashboard"],
  summary:
    "Revenue of the week by seller and by state, against the previous week",
  security,
  request: { query: weeklyRevenueQuerySchema },
  responses: {
    200: {
      description: "Receivables issued in the week (RN-17)",
      content: { "application/json": { schema: weeklyRevenueSchema } },
    },
    400: problem(
      "The week is not a calendar date or is supplied more than once",
    ),
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/dashboard/overdue-customers",
  tags: ["dashboard"],
  summary: "Customers with overdue ERP receivables, largest delay first",
  security,
  request: { query: overdueCustomersQuerySchema },
  responses: {
    200: {
      description: "Customers with overdue receivables",
      content: { "application/json": { schema: overdueCustomersSchema } },
    },
    400: problem("The seller code is blank or supplied more than once"),
    ...errors,
  },
});
