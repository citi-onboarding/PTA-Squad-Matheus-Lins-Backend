import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fictionalOrderPdf } from "../../../tests/support/fictional-pdf.js";
import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import { PrismaDocumentRepository } from "./documents.repository.js";

const AT = new Date("2026-12-06T12:00:00.000Z");
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let repository: PrismaDocumentRepository;
const users = { seller: 0, otherSeller: 0, manager: 0 };

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

async function user(
  key: keyof typeof users,
  role: "SELLER" | "MANAGER",
  sellerCode: string | null,
) {
  users[key] = (
    await db().user.create({
      data: {
        name: `F23 ${key}`,
        email: `${key}@f23-documents.test`,
        passwordHash: "test-hash",
        role,
        sellerCode,
      },
    })
  ).id;
}

async function customer(
  code: string,
  legalName: string,
  cnpj: string,
  sellerCode: string,
) {
  await db().customer.create({
    data: {
      code,
      legalName,
      cnpj,
      city: "Recife",
      state: "PE",
      segment: "Construction",
      creditLimitCents: 1_000_000,
      sellerCode,
      registeredAt: new Date("2021-12-20T03:00:00.000Z"),
      status: "ACTIVE",
      erpUpdatedAt: AT,
    },
  });
}

async function receivable(
  number: number,
  customerCode: string,
  status: "OPEN" | "OVERDUE" | "PAID",
) {
  await db().receivable.create({
    data: {
      number,
      customerCode,
      installment: "1/1",
      amountCents: 150_000,
      issuedAt: new Date("2026-10-05T03:00:00.000Z"),
      dueAt: new Date("2026-11-05T03:00:00.000Z"),
      paidAt: status === "PAID" ? new Date("2026-11-04T03:00:00.000Z") : null,
      status,
    },
  });
}

async function upload(uploadedByUserId: number, minutes = 0) {
  const content = fictionalOrderPdf();
  return repository.create({
    fileName: `pedido-${String(minutes)}.pdf`,
    sizeBytes: content.length,
    content,
    uploadedByUserId,
    uploadedAt: later(minutes),
  });
}

beforeAll(async () => {
  postgres = await startPostgres("f23_documents");
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  repository = new PrismaDocumentRepository(database);
  await user("seller", "SELLER", "V01");
  await user("otherSeller", "SELLER", "V02");
  await user("manager", "MANAGER", null);
  await customer(
    "CLI-E2E-A",
    "Eletro Ficticia Agreste Ltda",
    "11222333000181",
    "V01",
  );
  await customer(
    "CLI-E2E-B",
    "Construtora Ficticia Litoral S.A.",
    "44555666000199",
    "V02",
  );
  await receivable(9001, "CLI-E2E-A", "OVERDUE");
  await receivable(9002, "CLI-E2E-A", "PAID");
  await receivable(9003, "CLI-E2E-B", "OPEN");
  for (const [number, customerCode] of [
    ["CF-E2E-010", "CLI-E2E-A"],
    ["CF-E2E-020", "CLI-E2E-B"],
  ] as const)
    await db().contract.create({
      data: {
        number,
        customerCode,
        startDate: new Date("2026-01-15T00:00:00.000Z"),
        endDate: new Date("2027-01-14T00:00:00.000Z"),
        noticeDays: 30,
        autoRenewal: false,
        paymentTermDays: [30, 60],
        minimumMonthlyVolumeCents: 6_000_000,
        hasAmendment: false,
        createdByUserId: users.manager,
      },
    });
  for (let index = 0; index < 12; index++)
    await db().product.create({
      data: {
        code: `P-CAB-${String(index).padStart(2, "0")}`,
        description: `Cabo flexivel ${String(index)}mm`,
        category: "Cables",
        unit: "RL",
        listPriceCents: 18_990,
        active: index !== 0,
        erpUpdatedAt: AT,
      },
    });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F23 / US-018 documents in PostgreSQL", () => {
  it("stores the PDF bytes and hands them only to the agent run, with the uploader", async () => {
    const id = await upload(users.seller);

    const forRun = await repository.findForRun(id);
    const detail = await repository.findById(id);

    expect(forRun?.content.equals(fictionalOrderPdf())).toBe(true);
    expect(forRun?.uploader).toEqual({
      id: users.seller,
      role: "SELLER",
      sellerCode: "V01",
    });
    expect(detail).toMatchObject({
      id,
      status: "RECEIVED",
      type: null,
      customerCode: null,
      confirmedBy: null,
      confirmedAt: null,
      runs: [],
      uploadedBy: { id: users.seller, name: "F23 seller" },
    });
    expect(detail).not.toHaveProperty("content");
  });

  it("lists one uploader's documents or all of them, newest first", async () => {
    const own = await upload(users.otherSeller, 30);
    const newest = await upload(users.otherSeller, 60);
    const managers = await upload(users.manager, 45);

    const listedOwn = await repository.list(users.otherSeller);
    const listedAll = await repository.list(null);

    expect(listedOwn.map((document) => document.id)).toEqual([newest, own]);
    expect(listedAll.slice(0, 3).map((document) => document.id)).toEqual([
      newest,
      managers,
      own,
    ]);
    expect(listedAll[0]).not.toHaveProperty("content");
  });

  it("records a run with its steps in order and the document's final status", async () => {
    const id = await upload(users.seller, 5);
    const runId = await repository.startRun({
      documentId: id,
      model: "claude-haiku-5-5",
      startedAt: AT,
    });
    expect((await repository.findById(id))?.status).toBe("PROCESSING");

    await repository.finishRun({
      runId,
      documentId: id,
      status: "DONE",
      finishedAt: later(1),
      inputTokens: 7_308,
      outputTokens: 293,
      estimatedCostMicroUsd: 652,
      result: { readable: true, summary: "Pedido 4471.", notes: [] },
      error: null,
      type: null,
      customerCode: null,
      steps: [
        {
          kind: "READ",
          tool: null,
          inputSummary: "pedido-5.pdf",
          outputSummary: "",
          at: AT,
        },
        {
          kind: "TOOL_CALL",
          tool: "query_customers",
          inputSummary: '{"search":"11222333000181"}',
          outputSummary: '[{"code":"CLI-E2E-A"}]',
          at: AT,
        },
        {
          kind: "CONCLUSION",
          tool: null,
          inputSummary: "",
          outputSummary: "Pedido 4471.",
          at: later(1),
        },
      ],
    });

    const detail = await repository.findById(id);
    expect(detail?.status).toBe("DONE");
    expect(detail?.runs).toEqual([
      {
        id: runId,
        model: "claude-haiku-5-5",
        startedAt: AT,
        finishedAt: later(1),
        inputTokens: 7_308,
        outputTokens: 293,
        estimatedCostMicroUsd: 652,
        result: { readable: true, summary: "Pedido 4471.", notes: [] },
        error: null,
        steps: [
          expect.objectContaining({ position: 1, kind: "READ" }),
          expect.objectContaining({
            position: 2,
            kind: "TOOL_CALL",
            tool: "query_customers",
          }),
          expect.objectContaining({ position: 3, kind: "CONCLUSION" }),
        ],
      },
    ]);
  });
});

describe("F23 / RN-08 / RN-19 the agent's queries see the uploader's portfolio", () => {
  it("finds a seller's customer by CNPJ, name, or code, and never another portfolio's", async () => {
    for (const search of ["11.222.333/0001-81", "agreste", "cli-e2e-a"]) {
      const found = await repository.queryCustomers("V01", search);
      expect(found).toEqual([
        {
          code: "CLI-E2E-A",
          legalName: "Eletro Ficticia Agreste Ltda",
          cnpj: "11222333000181",
          city: "Recife",
          state: "PE",
          status: "ACTIVE",
        },
      ]);
    }
    expect(await repository.queryCustomers("V01", "Litoral")).toEqual([]);
    expect(await repository.queryCustomers("V01", "Ficticia")).toHaveLength(1);
  });

  it("finds customers of every portfolio for the manager", async () => {
    const found = await repository.queryCustomers(null, "Ficticia");

    expect(found.map((row) => (row as { code: string }).code)).toEqual([
      "CLI-E2E-A",
      "CLI-E2E-B",
    ]);
  });

  it("lists unpaid receivables only for a customer in the portfolio", async () => {
    expect(await repository.queryReceivables("V01", "CLI-E2E-A")).toEqual([
      {
        number: 9001,
        customerCode: "CLI-E2E-A",
        installment: "1/1",
        amountCents: 150_000,
        dueAt: "2026-11-05T03:00:00.000Z",
        status: "OVERDUE",
      },
    ]);
    expect(await repository.queryReceivables("V01", "CLI-E2E-B")).toEqual([]);
    expect(await repository.queryReceivables(null, "CLI-E2E-B")).toHaveLength(
      1,
    );
  });

  it("lists the stored contracts only for a customer in the portfolio", async () => {
    expect(await repository.queryContracts("V01", "CLI-E2E-A")).toEqual([
      {
        number: "CF-E2E-010",
        customerCode: "CLI-E2E-A",
        startDate: "2026-01-15",
        endDate: "2027-01-14",
        noticeDays: 30,
        autoRenewal: false,
        paymentTermDays: [30, 60],
        minimumMonthlyVolumeCents: 6_000_000,
        hasAmendment: false,
      },
    ]);
    expect(await repository.queryContracts("V01", "CLI-E2E-B")).toEqual([]);
    expect(await repository.queryContracts(null, "CLI-E2E-B")).toHaveLength(1);
  });

  it("finds products by description or code, at most 10", async () => {
    const found = await repository.queryProducts("cabo flexivel");

    expect(found).toHaveLength(10);
    expect(found[0]).toEqual({
      code: "P-CAB-00",
      description: "Cabo flexivel 0mm",
      unit: "RL",
      listPriceCents: 18_990,
      active: false,
    });
    expect(await repository.queryProducts("p-cab-11")).toHaveLength(1);
  });
});

describe("F23 / US-023 startup closes interrupted documents", () => {
  it("marks RECEIVED and PROCESSING documents FAILED with the error interrupted and leaves finished ones", async () => {
    await db().agentStep.deleteMany();
    await db().agentRun.deleteMany();
    await db().document.deleteMany();
    const received = await upload(users.seller, 70);
    const processing = await upload(users.seller, 71);
    const done = await upload(users.seller, 72);
    await repository.startRun({
      documentId: processing,
      model: "claude-haiku-5-5",
      startedAt: AT,
    });
    const doneRun = await repository.startRun({
      documentId: done,
      model: "claude-haiku-5-5",
      startedAt: AT,
    });
    await repository.finishRun({
      runId: doneRun,
      documentId: done,
      status: "DONE",
      finishedAt: AT,
      inputTokens: 1,
      outputTokens: 1,
      estimatedCostMicroUsd: 1,
      result: { readable: true, summary: "Ok.", notes: [] },
      error: null,
      type: null,
      customerCode: null,
      steps: [],
    });

    const closed = await repository.failInterrupted({
      at: later(90),
      model: "claude-haiku-5-5",
    });

    expect(closed).toBe(2);
    for (const id of [received, processing]) {
      const detail = await repository.findById(id);
      expect(detail?.status).toBe("FAILED");
      expect(detail?.runs).toEqual([
        expect.objectContaining({
          finishedAt: later(90),
          error: "interrupted",
          result: null,
        }),
      ]);
    }
    expect((await repository.findById(done))?.status).toBe("DONE");
  });
});

describe("F23 / AI_BUDGET_USD what the agent runs cost", () => {
  it("sums the estimated cost of every recorded run", async () => {
    const before = await repository.totalEstimatedCostMicroUsd();
    const runId = await repository.startRun({
      documentId: await upload(users.seller, 30),
      model: "claude-haiku-5-5",
      startedAt: AT,
    });
    await repository.finishRun({
      runId,
      documentId: (
        await db().agentRun.findUniqueOrThrow({ where: { id: runId } })
      ).documentId,
      status: "FAILED",
      finishedAt: later(31),
      inputTokens: 13_783,
      outputTokens: 321,
      estimatedCostMicroUsd: 1_539,
      result: null,
      error: "The AI run reached its limit of 6 requests.",
      type: null,
      customerCode: null,
      steps: [],
    });

    expect(await repository.totalEstimatedCostMicroUsd()).toBe(before + 1_539);
  });
});

describe("F18 / US-018 / ADR 0015 customer identification in PostgreSQL", () => {
  beforeAll(async () => {
    await customer(
      "CLI-E2E-C",
      "Eletro Agreste Materiais ME",
      "66777888000102",
      "V07",
    );
  });

  /** Opens and finishes a DONE run with the given classification. */
  async function triagedDocument(customerCode: string | null) {
    const documentId = await upload(users.seller, 100);
    const runId = await repository.startRun({
      documentId,
      model: "claude-haiku-5-5",
      startedAt: AT,
    });
    await repository.finishRun({
      runId,
      documentId,
      status: "DONE",
      finishedAt: later(101),
      inputTokens: 4_070,
      outputTokens: 479,
      estimatedCostMicroUsd: 748,
      result: { readable: true, type: "ORDER", customerOptions: [] },
      error: null,
      type: "ORDER",
      customerCode,
      steps: [],
    });
    return documentId;
  }

  it("lists every portfolio's customers with identification fields only and the owning seller's name", async () => {
    const identities = await repository.listCustomerIdentities();

    expect(identities).toEqual([
      {
        code: "CLI-E2E-A",
        legalName: "Eletro Ficticia Agreste Ltda",
        cnpj: "11222333000181",
        sellerCode: "V01",
        sellerName: "F23 seller",
      },
      {
        code: "CLI-E2E-B",
        legalName: "Construtora Ficticia Litoral S.A.",
        cnpj: "44555666000199",
        sellerCode: "V02",
        sellerName: "F23 otherSeller",
      },
      {
        code: "CLI-E2E-C",
        legalName: "Eletro Agreste Materiais ME",
        cnpj: "66777888000102",
        sellerCode: "V07",
        sellerName: null,
      },
    ]);
  });

  it("stores the type and the identified customer when the run finishes, and reads the customer back", async () => {
    const id = await triagedDocument("CLI-E2E-B");

    const detail = await repository.findById(id);

    expect(detail).toMatchObject({
      status: "DONE",
      type: "ORDER",
      customerCode: "CLI-E2E-B",
      confirmedBy: null,
      customer: {
        code: "CLI-E2E-B",
        legalName: "Construtora Ficticia Litoral S.A.",
        cnpj: "44555666000199",
        sellerCode: "V02",
        sellerName: "F23 otherSeller",
      },
    });
    expect(detail?.customer).not.toHaveProperty("creditLimitCents");
  });

  it("records the chosen customer with who chose it, once", async () => {
    const id = await triagedDocument(null);

    const first = await repository.chooseCustomer({
      documentId: id,
      customerCode: "CLI-E2E-C",
      userId: users.manager,
      at: later(110),
    });
    const second = await repository.chooseCustomer({
      documentId: id,
      customerCode: "CLI-E2E-A",
      userId: users.seller,
      at: later(111),
    });

    expect([first, second]).toEqual([true, false]);
    expect(await repository.findById(id)).toMatchObject({
      customerCode: "CLI-E2E-C",
      confirmedBy: { id: users.manager, name: "F23 manager" },
      confirmedAt: later(110),
      customer: { code: "CLI-E2E-C", sellerName: null },
    });
  });

  it("refuses a choice for a document whose customer was identified by CNPJ", async () => {
    const id = await triagedDocument("CLI-E2E-A");

    const chosen = await repository.chooseCustomer({
      documentId: id,
      customerCode: "CLI-E2E-C",
      userId: users.seller,
      at: later(120),
    });

    expect(chosen).toBe(false);
    expect((await repository.findById(id))?.customerCode).toBe("CLI-E2E-A");
  });
});

describe("F18 / US-018 the stored PDF for the file route", () => {
  it("reads the stored bytes, the file name, and the uploader", async () => {
    const content = fictionalOrderPdf();
    const id = await repository.create({
      fileName: "Pedido reposição.pdf",
      sizeBytes: content.length,
      content,
      uploadedByUserId: users.otherSeller,
      uploadedAt: later(200),
    });

    const file = await repository.findFile(id);

    expect(file).toEqual({
      fileName: "Pedido reposição.pdf",
      content,
      uploadedByUserId: users.otherSeller,
      forwardedTo: null,
    });
    expect(Buffer.isBuffer(file?.content)).toBe(true);
  });

  it("answers null for an unknown document", async () => {
    expect(await repository.findFile(999_999)).toBeNull();
  });
});

describe("F24 / US-024 the forward of an OTHER document in PostgreSQL", () => {
  /** Opens and finishes a DONE run with the given type and summary. */
  async function finishedDocument(
    type: "ORDER" | "OTHER",
    minutes: number,
    summary = "Reclamação de entrega.",
  ) {
    const documentId = await upload(users.seller, minutes);
    const runId = await repository.startRun({
      documentId,
      model: "claude-haiku-5-5",
      startedAt: later(minutes),
    });
    await repository.finishRun({
      runId,
      documentId,
      status: "DONE",
      finishedAt: later(minutes + 1),
      inputTokens: 4_070,
      outputTokens: 479,
      estimatedCostMicroUsd: 748,
      result: { readable: true, type, summary, customerOptions: [] },
      error: null,
      type,
      customerCode: null,
      steps: [],
    });
    return documentId;
  }

  // MANAGER, so the finance inbox test below keeps only its own documents.
  it("returns the forward destination with the stored file (task #44)", async () => {
    const id = await finishedDocument("OTHER", 220);
    await repository.forward({
      documentId: id,
      to: "MANAGER",
      userId: users.seller,
      note: null,
      at: later(230),
    });

    expect(await repository.findFile(id)).toMatchObject({
      forwardedTo: "MANAGER",
    });
  });

  it("records the forward once, with who, when and the note", async () => {
    const id = await finishedDocument("OTHER", 200);

    const first = await repository.forward({
      documentId: id,
      to: "MANAGER",
      userId: users.seller,
      note: "Ver com a logística.",
      at: later(210),
    });
    const second = await repository.forward({
      documentId: id,
      to: "FINANCE",
      userId: users.manager,
      note: null,
      at: later(211),
    });

    expect([first, second]).toEqual([true, false]);
    expect((await repository.findById(id))?.forwarded).toEqual({
      to: "MANAGER",
      by: { id: users.seller, name: "F23 seller" },
      at: later(210),
      note: "Ver com a logística.",
    });
  });

  it("lets only one of two simultaneous forwards win", async () => {
    const id = await finishedDocument("OTHER", 220);

    const results = await Promise.all(
      (["MANAGER", "FINANCE"] as const).map((to) =>
        repository.forward({
          documentId: id,
          to,
          userId: users.seller,
          note: null,
          at: later(230),
        }),
      ),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("refuses to forward an ORDER document", async () => {
    const id = await finishedDocument("ORDER", 240);

    const forwarded = await repository.forward({
      documentId: id,
      to: "MANAGER",
      userId: users.seller,
      note: null,
      at: later(250),
    });

    expect(forwarded).toBe(false);
    expect((await repository.findById(id))?.forwarded).toBeNull();
  });

  it("lists one destination's documents, newest forward first, with the latest run's result", async () => {
    const older = await finishedDocument("OTHER", 260, "Aviso de mudança.");
    const newer = await finishedDocument("OTHER", 270, "Carta de cobrança.");
    const elsewhere = await finishedDocument("OTHER", 280);
    for (const [documentId, to, minutes] of [
      [older, "FINANCE", 300],
      [newer, "FINANCE", 310],
      [elsewhere, "MANAGER", 320],
    ] as const)
      await repository.forward({
        documentId,
        to,
        userId: users.manager,
        note: null,
        at: later(minutes),
      });

    // Only this test's documents: the concurrent forward above lands on
    // MANAGER or FINANCE at random, so other FINANCE entries may exist.
    const mine = new Set([older, newer, elsewhere]);
    const inbox = (await repository.listInbox("FINANCE")).filter((entry) =>
      mine.has(entry.id),
    );

    expect(inbox.map((entry) => entry.id)).toEqual([newer, older]);
    expect(inbox[0]).toEqual({
      id: newer,
      fileName: "pedido-270.pdf",
      forwardedBy: { id: users.manager, name: "F23 manager" },
      forwardedAt: later(310),
      note: null,
      result: expect.objectContaining({ summary: "Carta de cobrança." }),
    });
  });
});
