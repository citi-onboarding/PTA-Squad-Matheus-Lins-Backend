import { createHash } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  customerTestEnvironment,
  customers,
} from "../../tests/support/customer-fixtures.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import { PrismaClient } from "../shared/database/generated/client.js";
import { createApp } from "./create-app.js";

/** 2026-12-09 at noon in Recife. */
const NOW = new Date("2026-12-09T15:00:00.000Z");

let postgres: TestPostgres | undefined;
let database: PrismaClient;
let app: ReturnType<typeof createApp>;
let managerId = 0;
const contractIds: Record<string, number> = {};

const tokenOf = (actor: string) => `f22-integration-${actor}`;

function as(actor: "manager" | "seller") {
  const auth = `Bearer ${tokenOf(actor)}`;
  return {
    list: () =>
      request(app).get("/contract-notices").set("Authorization", auth),
    handle: (contractId: number, body: object = {}) =>
      request(app)
        .post(`/contract-notices/${contractId}/handled`)
        .set("Authorization", auth)
        .send(body),
  };
}

/** A `@db.Date` value for a calendar date. */
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

beforeAll(async () => {
  postgres = await startPostgres(
    "f22_contract_notices_test",
    process.env.F22_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = new PrismaClient({
    adapter: new PrismaPg({ connectionString: postgres.url }),
  });

  await database.customer.create({
    data: { ...customers.own, code: "CLI-F22", legalName: "Cliente F22 Ltda" },
  });

  for (const actor of ["manager", "seller"] as const) {
    const user = await database.user.create({
      data: {
        name: actor === "manager" ? "Fernanda Cavalcanti" : "Patrícia Lins",
        email: `${actor}@f22.example.test`,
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
        lastSeenAt: NOW,
      },
    });
  }

  // End dates with 60 days of notice: deadlines 2026-12-29 (due), 2026-12-08
  // (overdue), 2027-01-09 (31 days, on time), and an expired contract.
  for (const [number, endDate] of [
    ["CF-DUE", "2027-02-27"],
    ["CF-OVERDUE", "2027-02-06"],
    ["CF-ON-TIME", "2027-03-10"],
    ["CF-EXPIRED", "2026-12-08"],
    ["CF-RACE", "2027-02-20"],
  ] as const) {
    const created = await database.contract.create({
      data: {
        number,
        customerCode: "CLI-F22",
        startDate: day("2026-01-01"),
        endDate: day(endDate),
        noticeDays: 60,
        autoRenewal: false,
        paymentTermDays: [30],
        minimumMonthlyVolumeCents: 100_000,
        hasAmendment: false,
        createdByUserId: managerId,
      },
    });
    contractIds[number] = created.id;
  }

  app = createApp({
    database,
    environment: customerTestEnvironment(postgres.url),
    now: () => NOW,
  });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

const id = (number: string) => contractIds[number] ?? 0;

describe("F22 / US-022 / RN-11 contract notices against PostgreSQL", () => {
  it("lists the due and overdue contracts by the closest deadline", async () => {
    const response = await as("manager").list().expect(200);

    expect(
      response.body.items.map(
        (item: { number: string; noticeDeadline: string; status: string }) => [
          item.number,
          item.noticeDeadline,
          item.status,
        ],
      ),
    ).toEqual([
      ["CF-OVERDUE", "2026-12-08", "NOTICE_OVERDUE"],
      ["CF-RACE", "2026-12-22", "NOTICE_DUE"],
      ["CF-DUE", "2026-12-29", "NOTICE_DUE"],
    ]);
    expect(response.body.items[2]).toMatchObject({
      contractId: id("CF-DUE"),
      customerCode: "CLI-F22",
      customerName: "Cliente F22 Ltda",
      endDate: "2027-02-27",
    });
  });

  it("stores the handling for the current deadline, without a blank note", async () => {
    const response = await as("manager")
      .handle(id("CF-DUE"), { note: "   " })
      .expect(201);

    expect(response.body).toEqual({
      handledBy: { id: managerId, name: "Fernanda Cavalcanti" },
      handledAt: NOW.toISOString(),
    });
    const rows = await database.$queryRaw<
      { noticeDeadline: string; handledByUserId: number; note: string | null }[]
    >`SELECT "noticeDeadline"::text AS "noticeDeadline", "handledByUserId", "note" FROM "ContractNoticeHandling" WHERE "contractId" = ${id("CF-DUE")}`;
    expect(rows).toEqual([
      { noticeDeadline: "2026-12-29", handledByUserId: managerId, note: null },
    ]);
    const queue = await as("manager").list().expect(200);
    expect(
      queue.body.items.map(({ number }: { number: string }) => number),
    ).not.toContain("CF-DUE");
  });

  it("keeps one handling when two requests for the same deadline race", async () => {
    const statuses = (
      await Promise.all([
        as("manager").handle(id("CF-RACE"), { note: "primeira" }),
        as("manager").handle(id("CF-RACE"), { note: "segunda" }),
      ])
    ).map(({ status }) => status);

    expect(statuses.sort()).toEqual([201, 409]);
    expect(
      await database.contractNoticeHandling.count({
        where: { contractId: id("CF-RACE") },
      }),
    ).toBe(1);
  });

  it("brings the notice back when the stored deadline changes", async () => {
    // Seven fewer days of notice move the deadline from 2026-12-29 to 2027-01-05.
    await database.contract.update({
      where: { id: id("CF-DUE") },
      data: { noticeDays: 53 },
    });

    const response = await as("manager").list().expect(200);
    expect(response.body.items).toContainEqual(
      expect.objectContaining({
        number: "CF-DUE",
        noticeDeadline: "2027-01-05",
        status: "NOTICE_DUE",
      }),
    );
    await as("manager")
      .handle(id("CF-DUE"), { note: "Novo prazo" })
      .expect(201);
    expect(
      await database.contractNoticeHandling.count({
        where: { contractId: id("CF-DUE") },
      }),
    ).toBe(2);
  });

  it("answers 409 for on-time and expired contracts and stores nothing", async () => {
    await as("manager").handle(id("CF-ON-TIME")).expect(409);
    await as("manager").handle(id("CF-EXPIRED")).expect(409);
    await as("manager").handle(999_999).expect(404);
    expect(
      await database.contractNoticeHandling.count({
        where: { contractId: { in: [id("CF-ON-TIME"), id("CF-EXPIRED")] } },
      }),
    ).toBe(0);
  });

  it("refuses a seller without storing", async () => {
    const before = await database.contractNoticeHandling.count();
    await as("seller").list().expect(403);
    await as("seller").handle(id("CF-OVERDUE")).expect(403);
    expect(await database.contractNoticeHandling.count()).toBe(before);
  });
});
