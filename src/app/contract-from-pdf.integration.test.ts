import { createHash } from "node:crypto";

import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  recorded,
  recordedAnthropic,
  withAnswerText,
} from "../../tests/support/anthropic-fixtures.js";
import type { RecordedResponse } from "../../tests/support/anthropic-fixtures.js";
import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import { fictionalPdf } from "../../tests/support/fictional-pdf.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import { createDatabase } from "../shared/database/create-database.js";
import type { Database } from "../shared/database/create-database.js";
import { createApp } from "./create-app.js";

// F20 (US-020, task #19) end to end in PostgreSQL: a contract PDF becomes a
// proposal with exactly the fields of POST /contracts, its dates computed by
// the portal. Only the Anthropic HTTP is simulated; the contract answers are
// derived from a recorded response with fictional data.

const AT = new Date("2026-12-07T12:00:00.000Z");

let postgres: TestPostgres | undefined;
let database: Database | undefined;

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

const actors = {
  seller: { role: "SELLER", sellerCode: "V01" },
  manager: { role: "MANAGER", sellerCode: null },
} as const;
type Actor = keyof typeof actors;
const ids: Record<Actor, number> = { seller: 0, manager: 0 };
const token = (actor: Actor) => `f20-session-${actor}`;

/** CLI-001 is the seller's customer, CLI-009 another portfolio's. */
const CNPJ = { own: "11.222.333/0001-81", foreign: "44.555.666/0001-99" };

function recordedAnswer(): RecordedResponse {
  const [answer] = recorded("triage-order");
  if (!answer) throw new Error("The triage-order fixture has no response");
  return answer;
}

function classification(
  cnpj: string,
  type: "ORDER" | "CONTRACT" | "OTHER" = "CONTRACT",
): RecordedResponse {
  return withAnswerText(
    recordedAnswer(),
    JSON.stringify({
      readable: true,
      summary: "Contrato de fornecimento ficticio.",
      notes: [],
      type,
      typeReason: "O documento se intitula contrato de fornecimento.",
      cnpjs: [cnpj],
      customerName: "Cliente Ficticio",
    }),
  );
}

/** The model answers every value as text, empty when not stated. */
const value = (written: unknown, text?: string, page = 1) => ({
  value: String(written),
  page,
  text: text ?? String(written),
});
const none = { value: "", page: 0, text: "" };

/** CF-2025-019 of Ipojuca: 12 months counted from the signature. */
const ipojuca = {
  number: value("CF-2025-019", "Contrato de Fornecimento nº CF-2025-019"),
  startDate: value(
    "10/12/2025",
    "vigência de 12 (doze) meses contados da assinatura em 10/12/2025",
  ),
  endDate: none,
  termMonths: value(
    12,
    "vigência de 12 (doze) meses contados da assinatura em 10/12/2025",
  ),
  noticeDays: value(30, "aviso prévio de 30 (trinta) dias"),
  autoRenewal: value(false, "não será renovado automaticamente"),
  paymentTermDays: value([28], "pagamento em 28 dias"),
  minimumMonthlyVolume: value(
    "R$ 40.000,00 (quarenta mil reais) por mês",
    "volume mínimo de R$ 40.000,00 (quarenta mil reais) por mês",
  ),
  amendments: [],
};

const contractAnswer = (terms: object) =>
  withAnswerText(recordedAnswer(), JSON.stringify(terms));

const pdf = () =>
  fictionalPdf([["CONTRATO DE FORNECIMENTO", "Clausulas ficticias"]]);

async function seed() {
  for (const [key, claims] of Object.entries(actors))
    ids[key as Actor] = (
      await db().user.create({
        data: {
          name: `F20 ${key}`,
          email: `${key}@f20-contract-pdf.test`,
          passwordHash: "test-hash",
          ...claims,
        },
      })
    ).id;
  for (const [code, cnpj, sellerCode] of [
    ["CLI-001", CNPJ.own, "V01"],
    ["CLI-009", CNPJ.foreign, "V02"],
  ] as const)
    await db().customer.create({
      data: {
        code,
        legalName: `Cliente Ficticio ${code}`,
        cnpj: cnpj.replace(/\D/g, ""),
        city: "Ipojuca",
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

function setup(responses: RecordedResponse[]) {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, claims] of Object.entries(actors))
    sessions.set(
      createHash("sha256")
        .update(token(actor as Actor))
        .digest("hex"),
      {
        id: ids[actor as Actor],
        lastSeenAt: AT,
        revokedAt: null,
        user: {
          id: ids[actor as Actor],
          name: `F20 ${actor}`,
          email: `${actor}@f20-contract-pdf.test`,
          passwordHash: "unused",
          active: true,
          ...claims,
        },
      },
    );
  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) =>
      Promise.resolve(sessions.get(hash) ?? null),
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };
  const anthropic = recordedAnthropic(responses);
  const pending: (() => Promise<void>)[] = [];
  const app = createApp({
    database: db(),
    environment: {
      ...customerTestEnvironment(postgres?.url),
      ANTHROPIC_API_KEY: "test-anthropic-key-f20",
      AI_BUDGET_USD: 1,
    },
    authRepository,
    aiFetch: anthropic.fetch,
    scheduleAgentRun: (run) => pending.push(run),
    now: () => AT,
  });
  const as = (actor: Actor) => {
    const auth = (test: request.Test) =>
      test.set("Authorization", `Bearer ${token(actor)}`);
    return {
      get: (path: string) => auth(request(app).get(path)),
      post: (path: string, body: object) =>
        auth(request(app).post(path)).send(body),
      upload: (content: Buffer) =>
        auth(request(app).post("/documents")).attach("file", content, {
          filename: "contrato.pdf",
          contentType: "application/pdf",
        }),
    };
  };
  const triage = async (actor: Actor) => {
    const created = await as(actor).upload(pdf()).expect(201);
    for (let task = pending.shift(); task; task = pending.shift()) await task();
    return created.body.id as number;
  };
  return { as, anthropic, triage };
}

beforeAll(async () => {
  postgres = await startPostgres("f20_contract_pdf");
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  await seed();
});

beforeEach(async () => {
  await db().contract.deleteMany();
  await db().agentStep.deleteMany();
  await db().agentRun.deleteMany();
  await db().document.deleteMany();
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F20 / US-020 contract proposal", () => {
  it("proposes CF-2025-019 ending on 2026-12-09, computed, in one 2,048-token call without tools", async () => {
    const { as, anthropic, triage } = setup([
      classification(CNPJ.own),
      contractAnswer(ipojuca),
    ]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.status).toBe("DONE");
    expect(body.contractProposal).toMatchObject({
      number: "CF-2025-019",
      customerCode: "CLI-001",
      startDate: "2025-12-10",
      endDate: "2026-12-09",
      endDateComputed: true,
      noticeDays: 30,
      autoRenewal: false,
      paymentTermDays: [28],
      minimumMonthlyVolumeCents: 4_000_000,
      hasAmendment: false,
    });
    expect(body.contractProposal.fields.endDate.source).toEqual({
      page: 1,
      text: "vigência de 12 (doze) meses contados da assinatura em 10/12/2025",
    });
    expect(body.proposal).toBeNull();
    expect(anthropic.requests).toHaveLength(2);
    expect(anthropic.requests[1]).toMatchObject({ max_tokens: 2048 });
    expect(anthropic.requests[1]?.tools ?? []).toEqual([]);
  });

  it("converts dates in words and applies an amendment that extends the term", async () => {
    const { as, triage } = setup([
      classification(CNPJ.own),
      contractAnswer({
        ...ipojuca,
        startDate: value("primeiro de novembro de dois mil e vinte e cinco"),
        endDate: value("31 de outubro de 2026"),
        termMonths: none,
        amendments: [
          {
            date: value("15 de setembro de 2026"),
            endDate: value("31 de outubro de 2027", "Termo Aditivo nº 1", 2),
            termMonths: none,
            noticeDays: none,
            autoRenewal: none,
            paymentTermDays: none,
            minimumMonthlyVolume: none,
          },
        ],
      }),
    ]);

    const id = await triage("seller");

    const { contractProposal } = (
      await as("seller").get(`/documents/${String(id)}`)
    ).body;
    expect(contractProposal).toMatchObject({
      startDate: "2025-11-01",
      endDate: "2027-10-31",
      endDateComputed: false,
      hasAmendment: true,
    });
  });

  it("leaves a missing field and an impossible date for review, and still ends DONE", async () => {
    const { as, triage } = setup([
      classification(CNPJ.own),
      contractAnswer({
        ...ipojuca,
        startDate: value("31 de fevereiro de 2026"),
        noticeDays: none,
      }),
    ]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.status).toBe("DONE");
    expect(body.contractProposal).toMatchObject({
      startDate: null,
      endDate: null,
      noticeDays: null,
    });
    for (const field of ["startDate", "endDate", "noticeDays"])
      expect(body.contractProposal.fields[field].needsReview).toBe(true);
  });

  it("hides the proposal from a seller when the customer is in another portfolio, but not from the manager", async () => {
    const { as, triage } = setup([
      classification(CNPJ.foreign),
      contractAnswer(ipojuca),
    ]);

    const id = await triage("seller");

    expect(
      (await as("seller").get(`/documents/${String(id)}`)).body
        .contractProposal,
    ).toBeNull();
    expect(
      (await as("manager").get(`/documents/${String(id)}`)).body
        .contractProposal,
    ).toMatchObject({ customerCode: "CLI-009" });
  });

  it("makes no contract extraction for an order", async () => {
    const { as, triage } = setup([
      classification(CNPJ.own, "ORDER"),
      withAnswerText(recordedAnswer(), JSON.stringify({ lines: [] })),
    ]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.type).toBe("ORDER");
    expect(body.contractProposal).toBeNull();
  });

  it("makes no second call for a document of another type", async () => {
    const { as, anthropic, triage } = setup([
      classification(CNPJ.own, "OTHER"),
    ]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.status).toBe("DONE");
    expect(body.type).toBe("OTHER");
    expect(body.contractProposal).toBeNull();
    expect(anthropic.requests).toHaveLength(1);
  });

  it("ends FAILED with no proposal when the contract answer is invalid twice", async () => {
    const invalid = withAnswerText(recordedAnswer(), '{"number": 7}');
    const { as, triage } = setup([classification(CNPJ.own), invalid, invalid]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.status).toBe("FAILED");
    expect(body.contractProposal).toBeNull();
  });

  it("builds CF-2025-019 from a real recorded reading, with its amendment", async () => {
    const { as, triage } = setup([
      classification(CNPJ.own),
      ...recorded("extraction-contract-terms"),
    ]);

    const id = await triage("seller");

    const { contractProposal } = (
      await as("seller").get(`/documents/${String(id)}`)
    ).body;
    expect(contractProposal).toMatchObject({
      number: "CF-2025-019",
      startDate: "2025-12-10",
      endDate: "2026-12-09",
      endDateComputed: true,
      noticeDays: 30,
      autoRenewal: false,
      paymentTermDays: [30, 60],
      minimumMonthlyVolumeCents: 4_000_000,
      hasAmendment: true,
    });
    expect(contractProposal.fields.paymentTermDays.source.page).toBe(2);
  });

  it("produces a proposal that POST /contracts accepts as is", async () => {
    const { as, triage } = setup([
      classification(CNPJ.own),
      contractAnswer(ipojuca),
    ]);
    const id = await triage("manager");

    const { contractProposal } = (
      await as("manager").get(`/documents/${String(id)}`)
    ).body;
    // The POST /contracts fields only: drop what the review screen uses.
    const record = Object.fromEntries(
      Object.entries(contractProposal as Record<string, unknown>).filter(
        ([key]) => key !== "endDateComputed" && key !== "fields",
      ),
    );

    await as("manager")
      .post("/contracts", { ...record, documentId: id })
      .expect(201);
  });
});
