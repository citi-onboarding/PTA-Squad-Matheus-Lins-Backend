import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import {
  HISTORY_START_MONTH,
  currentMonth,
  isMonth,
} from "./dashboard.month.js";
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

const monthText = z.string().refine(isMonth, "Use a month as YYYY-MM.");

/** A month of the history, from January 2025 to the current Recife month. */
function historyMonth(now: Date) {
  const current = currentMonth(now);
  return monthText
    .refine(
      (month) => month >= HISTORY_START_MONTH,
      `Use a month from ${HISTORY_START_MONTH} on.`,
    )
    .refine((month) => month <= current, "Use a month up to the current one.");
}

/** `from` and `to` of the monthly revenue, with their defaults at `now` (F15). */
export function monthlyRevenueQuerySchema(now: Date) {
  return z
    .object({
      from: historyMonth(now).default(HISTORY_START_MONTH),
      to: historyMonth(now).default(currentMonth(now)),
    })
    .refine(({ from, to }) => from <= to, {
      message: "The range must start before it ends.",
      path: ["from"],
    });
}

/** The month of the month detail, at `now` (F15). */
export function monthParamsSchema(now: Date) {
  return z.object({ month: historyMonth(now) });
}

const monthDescription =
  "A month as YYYY-MM in America/Recife, from 2025-01 to the current month.";

const monthlyRevenueQueryContract = z.object({
  from: z
    .string()
    .optional()
    .openapi({
      description: `${monthDescription} First month of the range; defaults to 2025-01.`,
      example: "2025-01",
    }),
  to: z
    .string()
    .optional()
    .openapi({
      description: `${monthDescription} Last month of the range; defaults to the current month and cannot precede \`from\`.`,
      example: "2026-12",
    }),
});

const monthParamsContract = z.object({
  month: z
    .string()
    .openapi({ description: monthDescription, example: "2026-10" }),
});

const cents = z.number().int().openapi({ description: "Integer cents (BRL)." });
const civilDate = z.iso.date();

const sellerRevenue = z
  .object({
    sellerCode: z.string(),
    sellerName: z.string().openapi({
      description: "Equals sellerCode: the ERP identifies a seller by name.",
    }),
    totalCents: cents,
  })
  .openapi("SellerRevenue");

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
    bySeller: z.array(sellerRevenue),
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

export const monthlyRevenueSchema = z
  .object({
    months: z.array(
      z
        .object({
          month: z.string().openapi({ example: "2026-10" }),
          totalCents: cents,
          source: z.enum(["SPREADSHEET", "ERP"]).openapi({
            description:
              "SPREADSHEET before 2026-10, ERP from 2026-10 on (RN-17).",
          }),
        })
        .openapi("MonthRevenue"),
    ),
    lastSyncAt: z.iso.datetime().nullable().openapi({
      description:
        "End of the last successful ERP receivables synchronization; null when there is none.",
    }),
  })
  .openapi("MonthlyRevenue");

export const monthRevenueDetailSchema = z
  .object({
    month: z.string().openapi({ example: "2026-10" }),
    totalCents: cents,
    bySeller: z.array(sellerRevenue),
    byCategory: z.array(
      z
        .object({
          category: z.string().openapi({
            description:
              'Current product category; "Sem categoria identificada" when the receivable has no origin order items.',
          }),
          totalCents: cents,
        })
        .openapi("CategoryRevenue"),
    ),
  })
  .openapi("MonthRevenueDetail");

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

openApiRegistry.registerPath({
  method: "get",
  path: "/dashboard/monthly-revenue",
  tags: ["dashboard"],
  summary:
    "Revenue of each month of a range, from the spreadsheets and the ERP",
  security,
  request: { query: monthlyRevenueQueryContract },
  responses: {
    200: {
      description: "Receivables issued in each month (RN-17)",
      content: { "application/json": { schema: monthlyRevenueSchema } },
    },
    400: problem(
      "A month is malformed, outside the history, supplied more than once, or the range is reversed",
    ),
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/dashboard/monthly-revenue/{month}",
  tags: ["dashboard"],
  summary: "Revenue of one month by seller and by product category",
  security,
  request: { params: monthParamsContract },
  responses: {
    200: {
      description:
        "Receivables issued in the month, allocated over their origin order items",
      content: { "application/json": { schema: monthRevenueDetailSchema } },
    },
    400: problem("The month is malformed or outside the history"),
    ...errors,
  },
});
