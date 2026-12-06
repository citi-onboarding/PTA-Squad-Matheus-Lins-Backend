import { createHash } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  contractEvaluationTime,
  sampleAnswerKey,
  sampleContracts,
  sampleCustomers,
} from "../../tests/support/contract-fixtures.js";
import type { ContractBody } from "../../tests/support/contract-fixtures.js";
import {
  customerTestEnvironment,
  customers,
} from "../../tests/support/customer-fixtures.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import { PrismaClient } from "../shared/database/generated/client.js";
import { createApp } from "./create-app.js";

let postgres: TestPostgres | undefined;
let database: PrismaClient;
let app: ReturnType<typeof createApp>;
let managerId = 0;

const tokenOf = (actor: string) => `f21-integration-${actor}`;

function as(actor: "manager" | "seller") {
  const auth = `Bearer ${tokenOf(actor)}`;
  return {
    get: (path: string) => request(app).get(path).set("Authorization", auth),
    post: (body: object) =>
      request(app).post("/contracts").set("Authorization", auth).send(body),
  };
}

const extra: ContractBody = {
  number: "CF-2027-100",
  customerCode: "CLI-SOBRAL",
  startDate: "2026-04-01",
  endDate: "2027-03-31",
  noticeDays: 60,
  autoRenewal: false,
  paymentTermDays: [30, 60, 90],
  minimumMonthlyVolumeCents: 4_500_000,
  hasAmendment: false,
  documentId: 7,
};

beforeAll(async () => {
  postgres = await startPostgres(
    "f21_contracts_test",
    process.env.F21_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = new PrismaClient({
    adapter: new PrismaPg({ connectionString: postgres.url }),
  });

  await database.customer.createMany({
    data: sampleCustomers.map(({ code, legalName }, index) => ({
      ...customers.own,
      code,
      legalName,
      cnpj: String(70000000000000 + index),
    })),
  });

  for (const actor of ["manager", "seller"] as const) {
    const user = await database.user.create({
      data: {
        name: actor === "manager" ? "Fernanda Cavalcanti" : "Patrícia Lins",
        email: `${actor}@f21.example.test`,
        passwordHash: "unused-session-fixture",
        role: actor === "manager" ? "MANAGER" : "SELLER",
        sellerCode: actor === "seller" ? "V01" : null,
      },
    });
    if (actor === "manager") managerId = user.id;
    await database.session.create({
      data: {
        userId: user.id,
        tokenHash: createHash("sha256").update(tokenOf(actor)).digest("hex"),
        lastSeenAt: contractEvaluationTime(),
      },
    });
  }

  app = createApp({
    database,
    environment: customerTestEnvironment(postgres.url),
    now: contractEvaluationTime,
  });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F21 / US-021 / RN-11 contracts against PostgreSQL", () => {
  it("stores the 6 sample contracts and lists them with the answer-key states", async () => {
    for (const contract of sampleContracts)
      await as("manager").post(contract).expect(201);

    const response = await as("manager").get("/contracts").expect(200);

    expect(
      response.body.items.map(
        (item: { number: string; noticeDeadline: string; status: string }) => [
          item.number,
          item.noticeDeadline,
          item.status,
        ],
      ),
    ).toEqual(sampleAnswerKey);
    expect(response.body.items[4]).toMatchObject({
      number: "CF-2026-005",
      customerName: "Serviços Elétricos Palmares Ltda",
      autoRenewal: true,
      paymentTermDays: [30, 60, 90],
      createdBy: { id: managerId, name: "Fernanda Cavalcanti" },
    });
  });

  it("keeps calendar dates as calendar dates", async () => {
    const rows = await database.$queryRaw<
      { startDate: string; endDate: string }[]
    >`SELECT "startDate"::text AS "startDate", "endDate"::text AS "endDate" FROM "Contract" WHERE "number" = 'CF-2026-002'`;
    expect(rows).toEqual([{ startDate: "2026-01-15", endDate: "2027-01-14" }]);
    const stored = await as("manager").get(
      "/contracts?customerCode=CLI-SOBRAL",
    );
    expect(stored.body.items[0]).toMatchObject({
      startDate: "2026-01-15",
      endDate: "2027-01-14",
    });
  });

  it("reads one contract with its customer, creator, and document id", async () => {
    const created = await as("manager").post(extra).expect(201);
    const response = await as("manager")
      .get(`/contracts/${created.body.id}`)
      .expect(200);
    expect(response.body).toMatchObject({
      number: "CF-2027-100",
      customerName: "Construções Sobral S.A.",
      noticeDeadline: "2027-01-30",
      status: "ON_TIME",
      documentId: 7,
      createdBy: { id: managerId, name: "Fernanda Cavalcanti" },
      createdAt: contractEvaluationTime().toISOString(),
    });
    await as("manager").get("/contracts/999999").expect(404);
  });

  it("filters by customer in the database", async () => {
    const response = await as("manager")
      .get("/contracts?customerCode=CLI-SOBRAL")
      .expect(200);
    expect(
      response.body.items.map(({ number }: { number: string }) => number),
    ).toEqual(["CF-2026-002", "CF-2027-100"]);
  });

  it("stores one contract when two posts of the same number race", async () => {
    const body = { ...extra, number: "CF-RACE-001" };
    const statuses = (
      await Promise.all([as("manager").post(body), as("manager").post(body)])
    ).map(({ status }) => status);
    expect(statuses.sort()).toEqual([201, 409]);
    expect(
      await database.contract.count({ where: { number: "CF-RACE-001" } }),
    ).toBe(1);
  });

  it("answers 404 for an unknown customer and stores nothing", async () => {
    const before = await database.contract.count();
    await as("manager")
      .post({ ...extra, number: "CF-NO-CUSTOMER", customerCode: "CLI-NONE" })
      .expect(404);
    expect(await database.contract.count()).toBe(before);
  });

  it("refuses a seller without storing", async () => {
    const before = await database.contract.count();
    await as("seller")
      .post({ ...extra, number: "CF-SELLER" })
      .expect(403);
    await as("seller").get("/contracts").expect(403);
    expect(await database.contract.count()).toBe(before);
  });
});
