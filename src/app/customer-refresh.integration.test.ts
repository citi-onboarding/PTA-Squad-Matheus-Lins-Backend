import { createHash } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  customerTestEnvironment,
  evaluationTime,
} from "../../tests/support/customer-fixtures.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import { PrismaClient } from "../shared/database/generated/client.js";
import { createErpClient } from "../shared/erp/erp-client.js";
import { createApp } from "./create-app.js";

/**
 * F03 / US-003 against PostgreSQL: the `lastUpdatedAt` read and a refresh that
 * runs the real F06 refresher and the real ERP client. Only the ERP HTTP is
 * simulated.
 */

const CODE = "C3001";
const STORED_SYNCED_AT = new Date("2026-11-25T10:00:00.000Z");
const ERP_UPDATED_AT = "2026-11-30T08:00:00-03:00";

type ErpMode = "answers" | "down" | "daily-limit" | "invalid-receivable";

/** The app clock of every request; a refresh confirms data at this time. */
const APP_NOW = evaluationTime().toISOString();
const REFRESH_ENTITY = `customer-refresh:${CODE}`;

let postgres: TestPostgres | undefined;
let database: PrismaClient;
let erpMode: ErpMode = "answers";
const erpFetch = vi.fn<typeof fetch>();

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function erpCustomer() {
  return {
    codigo: CODE,
    razaoSocial: "Refresh Elétrica",
    cnpj: "23775684000107",
    cidade: "Recife",
    uf: "PE",
    segmento: "Construction",
    limiteCreditoCentavos: 1_000_000,
    vendedor: "V01",
    dataCadastro: "2021-12-20",
    status: "BLOQUEADO",
    atualizadoEm: ERP_UPDATED_AT,
  };
}

function erpTitle(valorCentavos: unknown) {
  return {
    numero: 7001,
    cliente: CODE,
    pedidoErp: 4501,
    parcela: "1/1",
    valorCentavos,
    emissao: "2026-10-05",
    vencimento: "2026-11-20",
    pagamento: null,
    status: "VENCIDO",
    atualizadoEm: ERP_UPDATED_AT,
  };
}

/** Simulates only the ERP HTTP; the ERP client and refresher are real. */
function answerErp(input: string | URL | Request): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (erpMode === "down")
    return Promise.resolve(json({ status: 503 }, 503, { "Retry-After": "0" }));
  if (erpMode === "daily-limit")
    return Promise.resolve(
      json({ status: 429 }, 429, { "Retry-After": "3600" }),
    );
  if (url.pathname === `/v1/clientes/${CODE}`)
    return Promise.resolve(json(erpCustomer()));
  if (url.pathname === "/v1/titulos") {
    const titles = [
      erpTitle(erpMode === "invalid-receivable" ? "not cents" : 300_000),
    ];
    return Promise.resolve(
      json({
        dados: titles,
        pagina: 1,
        tamanho: 50,
        total: titles.length,
        totalPaginas: 1,
      }),
    );
  }
  return Promise.resolve(json({ status: 404 }, 404));
}

let app: ReturnType<typeof createApp>;

const refresh = () =>
  request(app)
    .post(`/customers/${CODE}/refresh`)
    .set("Authorization", "Bearer f03-integration-seller");
const detail = () =>
  request(app)
    .get(`/customers/${CODE}`)
    .set("Authorization", "Bearer f03-integration-seller");

/** How many refresh confirmations of the customer are recorded (design D5). */
function refreshConfirmations() {
  return database.syncRun.count({ where: { entity: REFRESH_ENTITY } });
}

async function storedState() {
  return {
    customer: await database.customer.findUniqueOrThrow({
      where: { code: CODE },
    }),
    receivables: await database.receivable.findMany({
      where: { customerCode: CODE },
      orderBy: { number: "asc" },
    }),
  };
}

beforeAll(async () => {
  postgres = await startPostgres(
    "f03_refresh_test",
    process.env.F03_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = new PrismaClient({
    adapter: new PrismaPg({ connectionString: postgres.url }),
  });

  const user = await database.user.create({
    data: {
      name: "seller",
      email: "seller@f03.example.test",
      passwordHash: "unused-session-fixture",
      role: "SELLER",
      sellerCode: "V01",
    },
  });
  await database.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash("sha256")
        .update("f03-integration-seller")
        .digest("hex"),
      lastSeenAt: evaluationTime(),
    },
  });

  erpFetch.mockImplementation(answerErp);
  app = createApp({
    database,
    environment: customerTestEnvironment(postgres.url),
    now: evaluationTime,
    erp: createErpClient({
      baseUrl: "https://erp.test",
      apiKey: "test-erp-key",
      fetch: erpFetch,
    }),
  });
});

beforeEach(async () => {
  erpMode = "answers";
  await database.syncRun.deleteMany();
  await database.receivable.deleteMany();
  await database.customer.deleteMany();
  await database.customer.create({
    data: {
      code: CODE,
      legalName: "Refresh Elétrica",
      cnpj: "23775684000107",
      city: "Recife",
      state: "PE",
      segment: "Construction",
      creditLimitCents: 1_000_000,
      sellerCode: "V01",
      registeredAt: new Date("2021-12-20T03:00:00.000Z"),
      status: "ACTIVE",
      erpUpdatedAt: new Date("2026-11-29T11:00:00.000Z"),
    },
  });
  // `syncedAt` is set by Prisma on every write; backdate it with SQL.
  await database.$executeRaw`UPDATE "Customer" SET "syncedAt" = ${STORED_SYNCED_AT} WHERE code = ${CODE}`;
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

async function run(
  entity: string,
  result: "SUCCESS" | "FAILURE",
  finishedAt: string,
  type: "ERP_SYNC" | "HISTORY_LOAD" = "ERP_SYNC",
  itemsRejected = 0,
) {
  await database.syncRun.create({
    data: {
      type,
      entity,
      result,
      itemsRead: 10,
      itemsRejected,
      startedAt: new Date(new Date(finishedAt).getTime() - 60_000),
      finishedAt: new Date(finishedAt),
    },
  });
}

describe("F03 / US-003 lastUpdatedAt against PostgreSQL", () => {
  it("uses the earlier of the last successful ERP syncs, ignoring failures and history loads", async () => {
    await run("customers", "SUCCESS", "2026-12-02T12:00:00.000Z");
    await run("receivables", "SUCCESS", "2026-12-02T11:30:00.000Z");
    await run("customers", "FAILURE", "2026-12-02T13:00:00.000Z");
    await run(
      "receivables",
      "SUCCESS",
      "2026-12-02T14:00:00.000Z",
      "HISTORY_LOAD",
    );

    const response = await detail().expect(200);
    expect(response.body.lastUpdatedAt).toBe("2026-12-02T11:30:00.000Z");
  });

  it("skips a successful sync that rejected records", async () => {
    await run("customers", "SUCCESS", "2026-12-02T12:00:00.000Z");
    await run("receivables", "SUCCESS", "2026-12-02T11:00:00.000Z");
    await run(
      "receivables",
      "SUCCESS",
      "2026-12-02T13:00:00.000Z",
      "ERP_SYNC",
      1,
    );

    const response = await detail().expect(200);
    expect(response.body.lastUpdatedAt).toBe("2026-12-02T11:00:00.000Z");
  });

  it("uses the stored customer time without a successful sync", async () => {
    const response = await detail().expect(200);
    expect(response.body.lastUpdatedAt).toBe(STORED_SYNCED_AT.toISOString());
  });
});

describe("F03 / US-003 / RN-15 refresh against PostgreSQL", () => {
  it("stores the ERP customer and receivables and answers the recalculated detail", async () => {
    const response = await refresh().expect(200);
    expect(response.body).toMatchObject({
      code: CODE,
      status: "BLOCKED",
      availableLimitCents: 700_000,
      overdueAmountCents: 300_000,
    });
    // The refresh confirms the data at the app time, not at the database
    // clock that stamps `syncedAt` (design D5).
    expect(response.body.lastUpdatedAt).toBe(APP_NOW);
    expect(
      await database.syncRun.findMany({
        where: { entity: REFRESH_ENTITY },
        select: {
          type: true,
          result: true,
          itemsRead: true,
          itemsRejected: true,
          startedAt: true,
          finishedAt: true,
        },
      }),
    ).toEqual([
      {
        type: "ERP_SYNC",
        result: "SUCCESS",
        itemsRead: 2,
        itemsRejected: 0,
        startedAt: new Date(APP_NOW),
        finishedAt: new Date(APP_NOW),
      },
    ]);

    const stored = await storedState();
    expect(stored.customer.status).toBe("BLOCKED");
    expect(stored.receivables.map(({ number }) => number)).toEqual([7001]);
    const after = await detail().expect(200);
    expect(after.body.availableLimitCents).toBe(700_000);
    expect(after.body.lastUpdatedAt).toBe(response.body.lastUpdatedAt);
  });

  it("keeps the refresh time when a later sync stores only the customer record", async () => {
    await refresh().expect(200);
    // A customer sync rewrites the row and moves `syncedAt` to the real clock.
    await database.customer.update({
      where: { code: CODE },
      data: { city: "Olinda" },
    });

    const response = await detail().expect(200);
    expect(response.body.city).toBe("Olinda");
    expect(response.body.lastUpdatedAt).toBe(APP_NOW);
  });

  it("confirms nothing when the ERP returns an older customer version", async () => {
    const newerErpUpdate = new Date("2026-12-01T09:00:00.000Z");
    await database.customer.update({
      where: { code: CODE },
      data: { erpUpdatedAt: newerErpUpdate },
    });
    await database.$executeRaw`UPDATE "Customer" SET "syncedAt" = ${STORED_SYNCED_AT} WHERE code = ${CODE}`;

    const response = await refresh().expect(200);
    expect(response.body.status).toBe("ACTIVE");
    expect(response.body.lastUpdatedAt).toBe(STORED_SYNCED_AT.toISOString());
    expect(await refreshConfirmations()).toBe(0);
  });

  it.each([
    ["the ERP is down", "down"],
    ["the ERP usage limit is reached", "daily-limit"],
    ["the ERP returns an invalid receivable", "invalid-receivable"],
  ] as const)(
    "answers 503 with lastUpdatedAt and keeps the stored data when %s",
    async (_label, mode) => {
      erpMode = mode;
      const before = await storedState();

      const response = await refresh()
        .expect(503)
        .expect("Content-Type", /application\/problem\+json/);
      expect(response.body.lastUpdatedAt).toBe(STORED_SYNCED_AT.toISOString());
      expect(await storedState()).toEqual(before);
      expect(await refreshConfirmations()).toBe(0);
    },
  );
});
