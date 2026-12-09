import { createHash } from "node:crypto";

import request from "supertest";
import { describe, expect, it } from "vitest";

import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type {
  ChurnContactView,
  ChurnRiskRepository,
  ChurnRiskScope,
  ChurnRiskSnapshot,
  LatestChurnRisk,
  NewChurnContact,
} from "../modules/churn-risks/churn-risks.repository.js";
import type { Database } from "../shared/database/create-database.js";
import type {
  ChurnBand,
  CustomerStatus,
  Role,
} from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

const NOW = new Date("2026-12-04T15:00:00.000Z");
const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const monthsAgo = (months: number) => {
  const date = new Date(NOW);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
};

const actors = {
  patricia: { id: 1, role: "SELLER", sellerCode: "V01", name: "Patrícia Lins" },
  ana: { id: 2, role: "SELLER", sellerCode: "V01", name: "Ana Prado" },
  rafael: { id: 3, role: "SELLER", sellerCode: "V02", name: "Rafael Souza" },
  manager: { id: 4, role: "MANAGER", sellerCode: null, name: "Marina Costa" },
  finance: { id: 5, role: "FINANCE", sellerCode: null, name: "Fábio Nunes" },
  admin: { id: 6, role: "ADMIN", sellerCode: null, name: "Lucas Moura" },
  unassigned: { id: 7, role: "SELLER", sellerCode: null, name: "Sem Código" },
} satisfies Record<
  string,
  { id: number; role: Role; sellerCode: string | null; name: string }
>;
type Actor = keyof typeof actors;
const token = (actor: Actor) => `churn-session-${actor}`;

interface FakeCustomer {
  code: string;
  legalName: string;
  segment: string;
  sellerCode: string;
  status: CustomerStatus;
}

const customers: FakeCustomer[] = [
  {
    code: "C-100",
    legalName: "Construtora Boa Vista",
    segment: "Construtora",
    sellerCode: "V01",
    status: "ACTIVE",
  },
  {
    code: "C-200",
    legalName: "Eletro Recife",
    segment: "Varejo",
    sellerCode: "V01",
    status: "ACTIVE",
  },
  {
    code: "C-300",
    legalName: "Construtora Olinda",
    segment: "Construtora",
    sellerCode: "V02",
    status: "ACTIVE",
  },
  {
    code: "C-400",
    legalName: "Inativa Materiais",
    segment: "Varejo",
    sellerCode: "V01",
    status: "INACTIVE",
  },
  {
    code: "C-500",
    legalName: "Bloqueada Comércio",
    segment: "Varejo",
    sellerCode: "V01",
    status: "BLOCKED",
  },
  {
    code: "C-700",
    legalName: "Sem Vendedor Indústria",
    segment: "Indústria",
    sellerCode: "V09",
    status: "ACTIVE",
  },
];

interface FakeRisk {
  customerCode: string;
  calculatedAt: Date;
  probability: number;
  band: ChurnBand;
  mainReason: string;
}

interface FakeReceivable {
  customerCode: string;
  issuedAt: Date;
  amountCents: number;
}

interface FakeContact {
  id: number;
  customerCode: string;
  userId: number;
  contactedAt: Date;
  note: string | null;
}

/**
 * In-memory stand-in for PostgreSQL behind the churn routes. It mirrors the
 * documented repository contract; the integration test proves the real queries.
 */
class InMemoryChurnStore implements ChurnRiskRepository {
  readonly risks: FakeRisk[] = [];
  readonly receivables: FakeReceivable[] = [];
  readonly contacts: FakeContact[] = [];
  readonly scopes: ChurnRiskScope[] = [];
  reads = 0;
  private nextContactId = 1;

  risk(
    customerCode: string,
    probability: number,
    band: ChurnBand,
    calculatedAt = daysAgo(3),
    mainReason = "Sem compras há 75 dias",
  ) {
    this.risks.push({
      customerCode,
      calculatedAt,
      probability,
      band,
      mainReason,
    });
    return this;
  }

  contact(customerCode: string, by: Actor, contactedAt: Date, note = "") {
    this.contacts.push({
      id: this.nextContactId++,
      customerCode,
      userId: actors[by].id,
      contactedAt,
      note: note || null,
    });
    return this;
  }

  private view(contact: FakeContact): ChurnContactView {
    const user = Object.values(actors).find(({ id }) => id === contact.userId);
    return {
      id: contact.id,
      customerCode: contact.customerCode,
      contactedAt: contact.contactedAt,
      user: { id: contact.userId, name: user?.name ?? "Unknown" },
      note: contact.note,
    };
  }

  readSnapshot<T>(read: (snapshot: ChurnRiskSnapshot) => Promise<T>) {
    this.reads++;
    return read({
      listLatestRisks: (scope) => {
        this.scopes.push(scope);
        const latest: LatestChurnRisk[] = [];
        for (const customer of customers) {
          if (customer.status !== "ACTIVE") continue;
          if (
            scope.portfolio !== null &&
            customer.sellerCode !== scope.portfolio
          )
            continue;
          if (
            scope.sellerCode !== undefined &&
            customer.sellerCode !== scope.sellerCode
          )
            continue;
          if (scope.segment !== undefined && customer.segment !== scope.segment)
            continue;
          const [risk] = this.risks
            .filter(({ customerCode }) => customerCode === customer.code)
            .sort(
              (a, b) => b.calculatedAt.getTime() - a.calculatedAt.getTime(),
            );
          if (!risk) continue;
          latest.push({
            customerCode: customer.code,
            customerName: customer.legalName,
            segment: customer.segment,
            sellerCode: customer.sellerCode,
            band: risk.band,
            probability: risk.probability,
            mainReason: risk.mainReason,
            calculatedAt: risk.calculatedAt,
          });
        }
        return Promise.resolve(latest);
      },
      summarizePurchases: (codes, since) =>
        Promise.resolve(
          codes.flatMap((customerCode) => {
            const titles = this.receivables.filter(
              (title) => title.customerCode === customerCode,
            );
            if (titles.length === 0) return [];
            return [
              {
                customerCode,
                lastPurchaseAt: new Date(
                  Math.max(...titles.map(({ issuedAt }) => issuedAt.getTime())),
                ),
                revenueCents: titles
                  .filter(({ issuedAt }) => issuedAt >= since)
                  .reduce((sum, { amountCents }) => sum + amountCents, 0),
              },
            ];
          }),
        ),
      listSellers: (codes) =>
        Promise.resolve(
          Object.values(actors)
            .sort((a, b) => a.id - b.id)
            .flatMap(({ role, sellerCode, name }) =>
              role === "SELLER" &&
              sellerCode !== null &&
              codes.includes(sellerCode)
                ? [{ sellerCode, name }]
                : [],
            ),
        ),
      listContacts: (codes, userId) =>
        Promise.resolve(
          this.contacts
            .filter(
              (contact) =>
                codes.includes(contact.customerCode) &&
                (userId === null || contact.userId === userId),
            )
            .sort(
              (a, b) =>
                b.contactedAt.getTime() - a.contactedAt.getTime() ||
                b.id - a.id,
            )
            .map((contact) => this.view(contact)),
        ),
    });
  }

  findCustomerSellerCode(code: string) {
    this.reads++;
    return Promise.resolve(
      customers.find((customer) => customer.code === code)?.sellerCode ?? null,
    );
  }

  addContact(contact: NewChurnContact) {
    const stored = { id: this.nextContactId++, ...contact };
    this.contacts.push(stored);
    return Promise.resolve(this.view(stored));
  }
}

function setup(store = new InMemoryChurnStore()) {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, claims] of Object.entries(actors)) {
    const hash = createHash("sha256")
      .update(token(actor as Actor))
      .digest("hex");
    sessions.set(hash, {
      id: claims.id,
      lastSeenAt: NOW,
      revokedAt: null,
      user: {
        ...claims,
        email: `${actor}@example.test`,
        passwordHash: "unused",
        active: true,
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
  const app = createApp({
    database: {} as Database,
    authRepository,
    churnRiskRepository: store,
    now: () => NOW,
    environment: customerTestEnvironment(),
  });
  return {
    store,
    list: (query = "", actor: Actor = "manager") =>
      request(app)
        .get(`/churn-risks${query}`)
        .set("Authorization", `Bearer ${token(actor)}`),
    record: (customerCode: string, body: object, actor: Actor = "patricia") =>
      request(app)
        .post(`/churn-risks/${encodeURIComponent(customerCode)}/contacts`)
        .set("Authorization", `Bearer ${token(actor)}`)
        .send(body),
    anonymous: () => request(app),
  };
}

const codes = (response: { body: { items: { customerCode: string }[] } }) =>
  response.body.items.map(({ customerCode }) => customerCode);

describe("F27 / US-027 / RN-08 customers at risk", () => {
  it("shows only the latest calculation of each customer", async () => {
    const { list, store } = setup();
    store
      .risk("C-100", 0.5, "MEDIUM", new Date("2026-11-24T09:00:00.000Z"))
      .risk("C-100", 0.81, "HIGH", new Date("2026-12-01T09:00:00.000Z"));

    const response = await list().expect(200);

    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      customerCode: "C-100",
      band: "HIGH",
      probability: 0.81,
      calculatedAt: "2026-12-01T09:00:00.000Z",
    });
  });

  it("sorts by probability, highest first, then by customer code", async () => {
    const { list, store } = setup();
    store
      .risk("C-100", 0.55, "MEDIUM")
      .risk("C-200", 0.91, "HIGH")
      .risk("C-300", 0.74, "HIGH")
      .risk("C-700", 0.74, "HIGH");

    expect(codes(await list().expect(200))).toEqual([
      "C-200",
      "C-300",
      "C-700",
      "C-100",
    ]);
  });

  it("gives a seller only their own portfolio", async () => {
    const { list, store } = setup();
    store.risk("C-100", 0.8, "HIGH").risk("C-300", 0.9, "HIGH");

    expect(codes(await list("", "patricia").expect(200))).toEqual(["C-100"]);
    expect(store.scopes.at(-1)).toMatchObject({ portfolio: "V01" });
  });

  it.each(["manager", "finance"] as const)(
    "gives %s every portfolio",
    async (actor) => {
      const { list, store } = setup();
      store.risk("C-100", 0.8, "HIGH").risk("C-300", 0.9, "HIGH");

      expect(codes(await list("", actor).expect(200))).toEqual([
        "C-300",
        "C-100",
      ]);
    },
  );

  it("leaves out inactive and blocked customers", async () => {
    const { list, store } = setup();
    store
      .risk("C-400", 0.9, "HIGH")
      .risk("C-500", 0.9, "HIGH")
      .risk("C-100", 0.8, "HIGH");

    expect(codes(await list().expect(200))).toEqual(["C-100"]);
  });

  it("carries seller, last purchase, revenue of 12 months, and no contact", async () => {
    const { list, store } = setup();
    store.risk(
      "C-100",
      0.82,
      "HIGH",
      new Date("2026-12-01T09:00:00.000Z"),
      "Sem compras há 75 dias",
    );
    store.receivables.push(
      { customerCode: "C-100", issuedAt: monthsAgo(13), amountCents: 900_000 },
      { customerCode: "C-100", issuedAt: monthsAgo(6), amountCents: 120_000 },
      { customerCode: "C-100", issuedAt: daysAgo(10), amountCents: 30_050 },
    );

    const response = await list().expect(200);

    expect(response.body).toEqual({
      items: [
        {
          customerCode: "C-100",
          customerName: "Construtora Boa Vista",
          segment: "Construtora",
          seller: { code: "V01", name: "Patrícia Lins" },
          band: "HIGH",
          probability: 0.82,
          mainReason: "Sem compras há 75 dias",
          calculatedAt: "2026-12-01T09:00:00.000Z",
          lastPurchaseAt: daysAgo(10).toISOString(),
          revenueLast12MonthsCents: 150_050,
          lastContact: null,
        },
      ],
    });
  });

  it("uses nulls and zero for a customer without receivables or seller user", async () => {
    const { list, store } = setup();
    store.risk("C-700", 0.8, "HIGH");

    const [item] = (await list().expect(200)).body.items;

    expect(item).toMatchObject({
      seller: { code: "V09", name: null },
      lastPurchaseAt: null,
      revenueLast12MonthsCents: 0,
      lastContact: null,
    });
  });

  it("answers 200 with an empty list when nothing is at risk", async () => {
    const { list, store } = setup();
    store.risk("C-100", 0.1, "LOW").risk("C-200", 0.2, "LOW");

    await list("", "patricia").expect(200, { items: [] });
  });

  it.each(["admin", "unassigned"] as const)(
    "refuses the %s session on both routes",
    async (actor) => {
      const { list, record, store } = setup();
      store.risk("C-100", 0.8, "HIGH");

      await list("", actor)
        .expect(403)
        .expect("Content-Type", /application\/problem\+json/);
      await record("C-100", { note: "Ligou" }, actor).expect(403);
      expect(store.reads).toBe(0);
      expect(store.contacts).toHaveLength(0);
    },
  );

  it("requires a session on both routes", async () => {
    const { anonymous, store } = setup();

    await anonymous()
      .get("/churn-risks")
      .expect(401)
      .expect("Content-Type", /application\/problem\+json/);
    await anonymous().post("/churn-risks/C-100/contacts").send({}).expect(401);
    expect(store.reads).toBe(0);
  });
});

describe("F27 / RN-18 no route writes risk results", () => {
  it.each(["post", "put", "patch", "delete"] as const)(
    "answers 404 to %s on the risk collection and on a customer's risk",
    async (method) => {
      const { anonymous, store } = setup();
      store.risk("C-100", 0.8, "HIGH");
      const auth = `Bearer ${token("manager")}`;

      for (const path of ["/churn-risks", "/churn-risks/C-100"]) {
        const client = anonymous();
        await client[method](path)
          .set("Authorization", auth)
          .send({ band: "LOW", probability: 0.1 })
          .expect(404)
          .expect("Content-Type", /application\/problem\+json/);
      }
      expect(store.risks).toEqual([
        expect.objectContaining({ customerCode: "C-100", band: "HIGH" }),
      ]);
    },
  );
});

describe("F27 / US-027 at-risk filters", () => {
  const seeded = () => {
    const context = setup();
    context.store
      .risk("C-100", 0.8, "HIGH")
      .risk("C-200", 0.5, "MEDIUM")
      .risk("C-300", 0.2, "LOW");
    return context;
  };

  it("returns HIGH and MEDIUM by default", async () => {
    expect(codes(await seeded().list().expect(200))).toEqual([
      "C-100",
      "C-200",
    ]);
  });

  it("ignores an older band of the customer", async () => {
    const { list, store } = setup();
    store
      .risk("C-100", 0.9, "HIGH", new Date("2026-11-24T09:00:00.000Z"))
      .risk("C-100", 0.2, "LOW", new Date("2026-12-01T09:00:00.000Z"));

    await list().expect(200, { items: [] });
  });

  it.each([
    ["LOW", ["C-300"]],
    ["HIGH", ["C-100"]],
    ["MEDIUM", ["C-200"]],
  ])("returns band %s on request", async (band, expected) => {
    expect(codes(await seeded().list(`?band=${band}`).expect(200))).toEqual(
      expected,
    );
  });

  it("filters the manager's list by seller and segment, highest first", async () => {
    const { list, store } = setup();
    store
      .risk("C-100", 0.6, "MEDIUM")
      .risk("C-200", 0.9, "HIGH")
      .risk("C-300", 0.95, "HIGH");

    const response = await list("?sellerCode=V01&segment=Construtora").expect(
      200,
    );

    expect(codes(response)).toEqual(["C-100"]);
    expect(store.scopes.at(-1)).toEqual({
      portfolio: null,
      sellerCode: "V01",
      segment: "Construtora",
    });
  });

  it("trims the seller and segment filters", async () => {
    const { list, store } = seeded();
    await list("?sellerCode=%20V01%20&segment=%20Varejo%20").expect(200);
    expect(store.scopes.at(-1)).toMatchObject({
      sellerCode: "V01",
      segment: "Varejo",
    });
  });

  it("gives a seller filtering by another seller an empty list", async () => {
    await seeded()
      .list("?sellerCode=V02", "patricia")
      .expect(200, { items: [] });
  });

  it.each([
    "?band=CRITICAL",
    "?band=high",
    "?segment=%20%20",
    "?sellerCode=",
    "?band=HIGH&band=LOW",
  ])("answers 400 for %s", async (query) => {
    const { list, store } = seeded();
    await list(query)
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(store.reads).toBe(0);
  });
});

describe("F27 / US-027 / RN-08 contacts", () => {
  it("records a seller's contact with the server time, and the manager sees it", async () => {
    const { list, record, store } = setup();
    store.risk("C-100", 0.8, "HIGH");

    const created = await record("C-100", {
      note: "  Ligou, vai comprar na semana que vem  ",
    }).expect(201);

    expect(created.body).toEqual({
      id: expect.any(Number),
      customerCode: "C-100",
      contactedAt: NOW.toISOString(),
      note: "Ligou, vai comprar na semana que vem",
      user: { id: 1, name: "Patrícia Lins" },
    });
    const [item] = (await list().expect(200)).body.items;
    expect(item.lastContact).toEqual({
      contactedAt: NOW.toISOString(),
      user: { id: 1, name: "Patrícia Lins" },
      note: "Ligou, vai comprar na semana que vem",
    });
  });

  it.each([{}, { note: "   " }, { note: null }])(
    "stores a missing or blank note as null (%o)",
    async (body) => {
      const { record } = setup();
      const response = await record("C-100", body, "manager").expect(201);
      expect(response.body.note).toBeNull();
    },
  );

  it("accepts a note of 500 characters and refuses 501", async () => {
    const { record, store } = setup();

    await record("C-100", { note: "a".repeat(501) })
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(store.contacts).toHaveLength(0);

    await record("C-100", { note: "a".repeat(500) }).expect(201);
    expect(store.contacts).toHaveLength(1);
  });

  it("refuses a note that is not text", async () => {
    const { record, store } = setup();
    await record("C-100", { note: 42 }).expect(400);
    expect(store.contacts).toHaveLength(0);
  });

  it.each(["C-300", "C-999"])(
    "answers 404 to a seller for customer %s outside the portfolio or unknown",
    async (code) => {
      const { record, store } = setup();
      await record(code, { note: "Ligou" })
        .expect(404)
        .expect("Content-Type", /application\/problem\+json/);
      expect(store.contacts).toHaveLength(0);
    },
  );

  it("answers 404 to the manager for an unknown customer", async () => {
    await setup().record("C-999", {}, "manager").expect(404);
  });

  it.each(["manager", "finance"] as const)(
    "lets %s record a contact for any customer, even without a risk result",
    async (actor) => {
      const { record } = setup();
      const response = await record("C-300", { note: "Visita" }, actor).expect(
        201,
      );
      expect(response.body.user.id).toBe(actors[actor].id);
    },
  );

  it("has no route to edit or delete a contact", async () => {
    const { anonymous } = setup();
    const auth = `Bearer ${token("manager")}`;
    await anonymous()
      .patch("/churn-risks/C-100/contacts/1")
      .set("Authorization", auth)
      .send({ note: "x" })
      .expect(404);
    await anonymous()
      .delete("/churn-risks/C-100/contacts/1")
      .set("Authorization", auth)
      .expect(404);
  });
});

describe("F27 / US-027 last visible contact", () => {
  it("hides another seller's contact and shows the seller their own", async () => {
    const { list, store } = setup();
    store
      .risk("C-100", 0.8, "HIGH")
      .risk("C-200", 0.7, "HIGH")
      .contact("C-100", "ana", daysAgo(1), "Ana ligou")
      .contact("C-200", "patricia", daysAgo(2), "Patrícia ligou");

    const items = (await list("", "patricia").expect(200)).body.items;

    expect(items).toMatchObject([
      { customerCode: "C-100", lastContact: null },
      {
        customerCode: "C-200",
        lastContact: { user: { id: 1 }, note: "Patrícia ligou" },
      },
    ]);
  });

  it("shows the manager the most recent contact by anyone", async () => {
    const { list, store } = setup();
    store
      .risk("C-100", 0.8, "HIGH")
      .contact("C-100", "manager", new Date("2026-12-01T13:00:00.000Z"), "1ª")
      .contact("C-100", "ana", new Date("2026-12-03T13:00:00.000Z"), "2ª")
      .contact(
        "C-100",
        "manager",
        new Date("2026-12-02T13:00:00.000Z"),
        "meio",
      );

    const [item] = (await list().expect(200)).body.items;

    expect(item.lastContact).toEqual({
      contactedAt: "2026-12-03T13:00:00.000Z",
      user: { id: 2, name: "Ana Prado" },
      note: "2ª",
    });
  });
});
