import { createHash } from "node:crypto";
import { Writable } from "node:stream";

import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type {
  AllocatableReceivable,
  DashboardRepository,
  MonthlyRevenueSnapshot,
  OverdueReceivable,
  WeeklyRevenueSnapshot,
} from "../modules/dashboard/dashboard.repository.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

/** Friday 2026-12-04 12:00 in Recife. */
const NOW = new Date("2026-12-04T15:00:00.000Z");

const actors = {
  seller: { role: "SELLER", sellerCode: "Ana Souza" },
  manager: { role: "MANAGER", sellerCode: null },
  finance: { role: "FINANCE", sellerCode: null },
  admin: { role: "ADMIN", sellerCode: null },
} satisfies Record<string, { role: Role; sellerCode: string | null }>;

const token = (actor: string) => `dashboard-session-${actor}`;

const WEEKLY: WeeklyRevenueSnapshot = {
  current: [
    {
      customerCode: "C0001",
      sellerCode: "Ana Souza",
      state: "PE",
      totalCents: 100_000,
    },
    {
      customerCode: "C0002",
      sellerCode: "Bruno Lima",
      state: "PB",
      totalCents: 50_000,
    },
  ],
  previous: [
    {
      customerCode: "C0001",
      sellerCode: "Ana Souza",
      state: "PE",
      totalCents: 120_000,
    },
  ],
  lastSyncAt: new Date("2026-12-04T12:00:00.000Z"),
};

const OVERDUE: OverdueReceivable[] = [
  {
    customerCode: "C0001",
    legalName: "Arvore Eletrica Ltda",
    sellerCode: "Ana Souza",
    amountCents: 25_000,
    dueAt: new Date("2026-11-22T03:00:00.000Z"),
  },
];

const MONTHLY: MonthlyRevenueSnapshot = {
  receivables: [
    { issuedAt: new Date("2026-09-15T15:00:00.000Z"), amountCents: 80_000 },
    { issuedAt: new Date("2026-11-03T15:00:00.000Z"), amountCents: 30_000 },
    { issuedAt: new Date("2026-11-20T15:00:00.000Z"), amountCents: 20_000 },
  ],
  lastSyncAt: new Date("2026-12-04T12:00:00.000Z"),
};

const MONTH: AllocatableReceivable[] = [
  {
    amountCents: 10_000,
    sellerCode: "Ana Souza",
    items: [
      { productCode: "P1", category: "Cabos", valueCents: 3_000 },
      { productCode: "P2", category: "Disjuntores", valueCents: 7_000 },
    ],
  },
  { amountCents: 5_000, sellerCode: "Bruno Lima", items: [] },
];

function setup({
  weekly = WEEKLY,
  overdue = OVERDUE,
  monthly = MONTHLY,
  month = MONTH,
  readError,
  log = false,
}: {
  weekly?: WeeklyRevenueSnapshot;
  overdue?: OverdueReceivable[];
  monthly?: MonthlyRevenueSnapshot;
  month?: AllocatableReceivable[];
  readError?: Error;
  log?: boolean;
} = {}) {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, claims] of Object.entries(actors)) {
    const hash = createHash("sha256").update(token(actor)).digest("hex");
    sessions.set(hash, {
      id: 1,
      lastSeenAt: NOW,
      revokedAt: null,
      user: {
        id: 1,
        name: "Dashboard tester",
        email: "dashboard-tester@example.test",
        passwordHash: "unused",
        active: true,
        ...claims,
      },
    });
  }
  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) =>
      Promise.resolve(sessions.get(hash) ?? null),
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };

  // The app, authentication, and dashboard service remain real; only the
  // persistence boundary is substituted.
  const readWeeklyRevenue = vi.fn<DashboardRepository["readWeeklyRevenue"]>(
    () => (readError ? Promise.reject(readError) : Promise.resolve(weekly)),
  );
  const listOverdueReceivables = vi.fn<
    DashboardRepository["listOverdueReceivables"]
  >(() => (readError ? Promise.reject(readError) : Promise.resolve(overdue)));
  const readMonthlyRevenue = vi.fn<DashboardRepository["readMonthlyRevenue"]>(
    () => (readError ? Promise.reject(readError) : Promise.resolve(monthly)),
  );
  const readMonthReceivables = vi.fn<
    DashboardRepository["readMonthReceivables"]
  >(() => (readError ? Promise.reject(readError) : Promise.resolve(month)));

  let logs = "";
  const logDestination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      logs += chunk.toString();
      callback();
    },
  });
  const app = createApp({
    database: {} as Database,
    authRepository,
    dashboardRepository: {
      readWeeklyRevenue,
      listOverdueReceivables,
      readMonthlyRevenue,
      readMonthReceivables,
    },
    now: () => NOW,
    environment: {
      ...customerTestEnvironment(),
      LOG_LEVEL: log ? "info" : "silent",
    },
    logDestination,
  });
  return {
    get: (path: string, actor = "manager") =>
      request(app)
        .get(path)
        .set("Authorization", `Bearer ${token(actor)}`),
    raw: (path: string) => request(app).get(path),
    logs: () => logs,
    readWeeklyRevenue,
    listOverdueReceivables,
    readMonthlyRevenue,
    readMonthReceivables,
  };
}

const ROUTES = [
  "/dashboard/weekly-revenue",
  "/dashboard/overdue-customers",
] as const;

describe("F13 / F14 / RN-08 dashboard access", () => {
  it.each(ROUTES)("rejects a request without a session on %s", async (path) => {
    const { raw, readWeeklyRevenue, listOverdueReceivables } = setup();
    await raw(path)
      .expect(401)
      .expect("Content-Type", /application\/problem\+json/);
    expect(readWeeklyRevenue).not.toHaveBeenCalled();
    expect(listOverdueReceivables).not.toHaveBeenCalled();
  });

  it.each(
    ROUTES.flatMap((path) => [
      ["seller", path],
      ["admin", path],
    ]),
  )("denies the %s role on %s", async (actor, path) => {
    const { get, readWeeklyRevenue, listOverdueReceivables } = setup();
    const response = await get(path, actor)
      .expect(403)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body).not.toHaveProperty("totalCents");
    expect(readWeeklyRevenue).not.toHaveBeenCalled();
    expect(listOverdueReceivables).not.toHaveBeenCalled();
  });

  it.each(
    ROUTES.flatMap((path) => [
      ["manager", path],
      ["finance", path],
    ]),
  )("allows the %s role on %s", async (actor, path) => {
    await setup().get(path, actor).expect(200);
  });
});

describe("F13 / US-013 / RN-13 / RN-17 weekly revenue route", () => {
  it("returns the requested week compared with the previous one", async () => {
    const { get, readWeeklyRevenue } = setup();
    await get("/dashboard/weekly-revenue?week=2026-12-03").expect(200, {
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
      totalCents: 150_000,
      previousTotalCents: 120_000,
      variationCents: 30_000,
      variationPercent: 25,
      bySeller: [
        {
          sellerCode: "Ana Souza",
          sellerName: "Ana Souza",
          totalCents: 100_000,
        },
        {
          sellerCode: "Bruno Lima",
          sellerName: "Bruno Lima",
          totalCents: 50_000,
        },
      ],
      byState: [
        { state: "PE", totalCents: 100_000 },
        { state: "PB", totalCents: 50_000 },
      ],
      lastSyncAt: "2026-12-04T12:00:00.000Z",
    });
    expect(readWeeklyRevenue).toHaveBeenCalledExactlyOnceWith(
      {
        from: new Date("2026-11-30T03:00:00.000Z"),
        to: new Date("2026-12-07T03:00:00.000Z"),
      },
      {
        from: new Date("2026-11-23T03:00:00.000Z"),
        to: new Date("2026-11-30T03:00:00.000Z"),
      },
    );
  });

  it("uses the current Recife week without a week parameter", async () => {
    const response = await setup().get("/dashboard/weekly-revenue").expect(200);
    expect(response.body).toMatchObject({
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
    });
  });

  it("returns null percentage and sync time when there is none", async () => {
    const response = await setup({
      weekly: { current: [], previous: [], lastSyncAt: null },
    })
      .get("/dashboard/weekly-revenue")
      .expect(200);
    expect(response.body).toMatchObject({
      totalCents: 0,
      variationPercent: null,
      bySeller: [],
      byState: [],
      lastSyncAt: null,
    });
  });

  it.each([
    "week=2026-02-30",
    "week=30%2F11%2F2026",
    "week=2026-11-30T00:00:00Z",
    "week=",
    "week=2026-11-30&week=2026-12-07",
  ])("rejects the invalid query %s", async (query) => {
    const { get, readWeeklyRevenue } = setup();
    await get(`/dashboard/weekly-revenue?${query}`)
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(readWeeklyRevenue).not.toHaveBeenCalled();
  });
});

describe("F14 / US-014 / RN-01 overdue customers route", () => {
  it("returns the overdue customers with amount, delay, and seller", async () => {
    await setup()
      .get("/dashboard/overdue-customers")
      .expect(200, [
        {
          code: "C0001",
          legalName: "Arvore Eletrica Ltda",
          sellerCode: "Ana Souza",
          sellerName: "Ana Souza",
          overdueCents: 25_000,
          maxDaysLate: 12,
          overdueCount: 1,
        },
      ]);
  });

  it.each([
    ["?sellerCode=Ana%20Souza", "Ana Souza"],
    ["?sellerCode=%20Ana%20Souza%20", "Ana Souza"],
    ["", undefined],
  ])("filters the portfolio for %j", async (query, sellerCode) => {
    const { get, listOverdueReceivables } = setup();
    await get(`/dashboard/overdue-customers${query}`).expect(200);
    expect(listOverdueReceivables).toHaveBeenCalledExactlyOnceWith(sellerCode);
  });

  it("returns an empty list for an unknown seller", async () => {
    await setup({ overdue: [] })
      .get("/dashboard/overdue-customers?sellerCode=Nobody")
      .expect(200, []);
  });

  it.each(["sellerCode=", "sellerCode=%20%20", "sellerCode=A&sellerCode=B"])(
    "rejects the invalid query %s",
    async (query) => {
      const { get, listOverdueReceivables } = setup();
      await get(`/dashboard/overdue-customers?${query}`)
        .expect(400)
        .expect("Content-Type", /application\/problem\+json/);
      expect(listOverdueReceivables).not.toHaveBeenCalled();
    },
  );
});

describe("F13 / F14 dashboard privacy and OpenAPI", () => {
  it("logs the dashboard path without the seller filter", async () => {
    const { get, logs } = setup({ log: true });
    const response = await get(
      "/dashboard/overdue-customers?sellerCode=Ana%20Souza",
    ).expect(200);

    const entries = logs()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          req: {
            id: response.headers["x-request-id"],
            method: "GET",
            url: "/dashboard/overdue-customers",
          },
          res: { statusCode: 200 },
        }),
      ]),
    );
    for (const sensitive of [
      "Ana Souza",
      "Ana%20Souza",
      "Arvore Eletrica Ltda",
      token("manager"),
    ]) {
      expect(logs()).not.toContain(sensitive);
    }
  });

  it.each(ROUTES)(
    "returns safe 500 Problem Details when %s fails to read",
    async (path) => {
      const { get, logs } = setup({
        readError: new Error("Internal Prisma context: dashboard query"),
        log: true,
      });
      const response = await get(path)
        .expect(500)
        .expect("Content-Type", /application\/problem\+json/);
      expect(response.body).toMatchObject({
        status: 500,
        title: "Internal Server Error",
      });
      expect(response.body).not.toHaveProperty("stack");
      expect(response.text).not.toContain("Internal Prisma context");
      expect(logs()).not.toContain(token("manager"));
    },
  );

  it.each([
    ["/dashboard/weekly-revenue", "week"],
    ["/dashboard/overdue-customers", "sellerCode"],
  ] as const)("publishes the validated contract for %s", async (path, name) => {
    const response = await setup().raw("/openapi.json").expect(200);
    const operation = response.body.paths[path]?.get;
    expect(operation).toMatchObject({
      security: [{ bearerAuth: [] }],
      responses: {
        200: {
          content: { "application/json": { schema: expect.any(Object) } },
        },
      },
    });
    expect(operation.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name, in: "query", required: false }),
      ]),
    );
    for (const status of [400, 401, 403, 500]) {
      expect(
        operation.responses[status].content["application/problem+json"].schema,
      ).toBeDefined();
    }
  });
});

const MONTHLY_ROUTES = [
  "/dashboard/monthly-revenue",
  "/dashboard/monthly-revenue/2026-11",
] as const;

/** Recife midnight of the first day of a month. */
const monthStart = (month: string) => new Date(`${month}-01T00:00:00-03:00`);

describe("F15 / RN-08 monthly revenue access", () => {
  it.each(MONTHLY_ROUTES)(
    "rejects a request without a session on %s",
    async (path) => {
      const { raw, readMonthlyRevenue, readMonthReceivables } = setup();
      await raw(path)
        .expect(401)
        .expect("Content-Type", /application\/problem\+json/);
      expect(readMonthlyRevenue).not.toHaveBeenCalled();
      expect(readMonthReceivables).not.toHaveBeenCalled();
    },
  );

  it.each(
    MONTHLY_ROUTES.flatMap((path) => [
      ["seller", path],
      ["admin", path],
    ]),
  )("denies the %s role on %s", async (actor, path) => {
    const { get, readMonthlyRevenue, readMonthReceivables } = setup();
    const response = await get(path, actor)
      .expect(403)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body).not.toHaveProperty("totalCents");
    expect(response.body).not.toHaveProperty("months");
    expect(readMonthlyRevenue).not.toHaveBeenCalled();
    expect(readMonthReceivables).not.toHaveBeenCalled();
  });

  it.each(
    MONTHLY_ROUTES.flatMap((path) => [
      ["manager", path],
      ["finance", path],
    ]),
  )("allows the %s role on %s", async (actor, path) => {
    await setup().get(path, actor).expect(200);
  });
});

describe("F15 / US-015 / RN-13 / RN-17 monthly revenue route", () => {
  it("returns every month of the range with its source and the last sync", async () => {
    const { get, readMonthlyRevenue } = setup();
    await get("/dashboard/monthly-revenue?from=2026-08&to=2026-11").expect(
      200,
      {
        months: [
          { month: "2026-08", totalCents: 0, source: "SPREADSHEET" },
          { month: "2026-09", totalCents: 80_000, source: "SPREADSHEET" },
          { month: "2026-10", totalCents: 0, source: "ERP" },
          { month: "2026-11", totalCents: 50_000, source: "ERP" },
        ],
        lastSyncAt: "2026-12-04T12:00:00.000Z",
      },
    );
    expect(readMonthlyRevenue).toHaveBeenCalledExactlyOnceWith({
      from: monthStart("2026-08"),
      to: monthStart("2026-12"),
    });
  });

  it("uses January 2025 to the current Recife month without a range", async () => {
    const { get, readMonthlyRevenue } = setup();
    const response = await get("/dashboard/monthly-revenue").expect(200);
    const months = response.body.months.map(
      ({ month }: { month: string }) => month,
    );
    expect(months).toHaveLength(24);
    expect(months[0]).toBe("2025-01");
    expect(months.at(-1)).toBe("2026-12");
    expect(readMonthlyRevenue).toHaveBeenCalledExactlyOnceWith({
      from: monthStart("2025-01"),
      to: new Date("2027-01-01T03:00:00.000Z"),
    });
  });

  it("completes a range given only by its start", async () => {
    const response = await setup()
      .get("/dashboard/monthly-revenue?from=2026-11")
      .expect(200);
    expect(
      response.body.months.map(({ month }: { month: string }) => month),
    ).toEqual(["2026-11", "2026-12"]);
  });

  it("accepts the current month as a one-month range", async () => {
    const response = await setup()
      .get("/dashboard/monthly-revenue?from=2026-12&to=2026-12")
      .expect(200);
    expect(response.body.months).toEqual([
      { month: "2026-12", totalCents: 0, source: "ERP" },
    ]);
  });

  it("returns a null sync time when there is none", async () => {
    const response = await setup({
      monthly: { receivables: [], lastSyncAt: null },
    })
      .get("/dashboard/monthly-revenue?from=2026-11")
      .expect(200);
    expect(response.body.lastSyncAt).toBeNull();
  });

  it.each([
    "from=2026-13",
    "to=2026-1",
    "from=10%2F2026",
    "from=2026-10-01",
    "from=",
    "from=2026-11&to=2026-08",
    "from=2024-12",
    "to=2027-01",
    "from=2026-08&from=2026-09",
  ])("rejects the invalid query %s", async (query) => {
    const { get, readMonthlyRevenue } = setup();
    await get(`/dashboard/monthly-revenue?${query}`)
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(readMonthlyRevenue).not.toHaveBeenCalled();
  });
});

describe("F15 / US-015 / RN-13 / RN-17 month detail route", () => {
  it("returns the month by seller and by category, each adding up to the total", async () => {
    const { get, readMonthReceivables } = setup();
    await get("/dashboard/monthly-revenue/2026-11").expect(200, {
      month: "2026-11",
      totalCents: 15_000,
      bySeller: [
        {
          sellerCode: "Ana Souza",
          sellerName: "Ana Souza",
          totalCents: 10_000,
        },
        {
          sellerCode: "Bruno Lima",
          sellerName: "Bruno Lima",
          totalCents: 5_000,
        },
      ],
      byCategory: [
        { category: "Disjuntores", totalCents: 7_000 },
        { category: "Sem categoria identificada", totalCents: 5_000 },
        { category: "Cabos", totalCents: 3_000 },
      ],
    });
    expect(readMonthReceivables).toHaveBeenCalledExactlyOnceWith({
      from: monthStart("2026-11"),
      to: monthStart("2026-12"),
    });
  });

  it("returns an empty month", async () => {
    await setup({ month: [] })
      .get("/dashboard/monthly-revenue/2025-01")
      .expect(200, {
        month: "2025-01",
        totalCents: 0,
        bySeller: [],
        byCategory: [],
      });
  });

  it("accepts the current month", async () => {
    await setup().get("/dashboard/monthly-revenue/2026-12").expect(200);
  });

  it.each(["2026-13", "2026-1", "10-2026", "2024-12", "2027-01"])(
    "rejects the invalid month %s",
    async (month) => {
      const { get, readMonthReceivables } = setup();
      await get(`/dashboard/monthly-revenue/${month}`)
        .expect(400)
        .expect("Content-Type", /application\/problem\+json/);
      expect(readMonthReceivables).not.toHaveBeenCalled();
    },
  );
});

describe("F15 monthly revenue errors and OpenAPI", () => {
  it.each(MONTHLY_ROUTES)(
    "returns safe 500 Problem Details when %s fails to read",
    async (path) => {
      const { get, logs } = setup({
        readError: new Error("Internal Prisma context: monthly query"),
        log: true,
      });
      const response = await get(path)
        .expect(500)
        .expect("Content-Type", /application\/problem\+json/);
      expect(response.body).toMatchObject({
        status: 500,
        title: "Internal Server Error",
      });
      expect(response.body).not.toHaveProperty("stack");
      expect(response.text).not.toContain("Internal Prisma context");
      expect(logs()).not.toContain(token("manager"));
    },
  );

  it.each([
    ["/dashboard/monthly-revenue", "from", "query", false],
    ["/dashboard/monthly-revenue", "to", "query", false],
    ["/dashboard/monthly-revenue/{month}", "month", "path", true],
  ] as const)(
    "publishes the validated contract for %s with the %s parameter",
    async (path, name, location, required) => {
      const response = await setup().raw("/openapi.json").expect(200);
      const operation = response.body.paths[path]?.get;
      expect(operation).toMatchObject({
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            content: { "application/json": { schema: expect.any(Object) } },
          },
        },
      });
      expect(operation.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name, in: location, required }),
        ]),
      );
      for (const status of [400, 401, 403, 500]) {
        expect(
          operation.responses[status].content["application/problem+json"]
            .schema,
        ).toBeDefined();
      }
    },
  );
});
