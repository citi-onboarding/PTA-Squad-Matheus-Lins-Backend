import { Writable } from "node:stream";

import { Client } from "pg";
import type { QueryConfig } from "pg";
import request from "supertest";
import type { Response } from "supertest";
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
  customers,
  evaluationTime,
} from "../../tests/support/customer-fixtures.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import { createPrismaAuthRepository } from "../modules/auth/auth.repository.js";
import type { AuthRepository } from "../modules/auth/auth.repository.js";
import { hashPassword, verifyPassword } from "../modules/auth/password.js";
import { seedInitialUsers } from "../modules/auth/seed-initial-users.js";
import { hashSessionToken } from "../modules/auth/session-token.js";
import { createDatabase } from "../shared/database/create-database.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

const originalPassword = "Initial8";
const replacementPassword = "Changed8";
const adminToken = "f01-admin-session";
const targetTokens = ["f01-target-one", "f01-target-two"] as const;
const unrelatedToken = "f01-unrelated-session";
const initialSellerCode = customers.own.sellerCode;
const otherSellerCode = customers.other.sellerCode;

let postgres: TestPostgres | undefined;
let database: Database;
let passwordHash: string;
let appLogs: string;
let app: ReturnType<typeof createApp>;
let admin: Awaited<ReturnType<typeof seedAccount>>;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function createTestApp(authRepository?: AuthRepository) {
  return createApp({
    database,
    ...(authRepository && { authRepository }),
    environment: {
      ...customerTestEnvironment(postgres?.url),
      LOG_LEVEL: "info",
    },
    logDestination: new Writable({
      write(chunk: Buffer, _encoding, callback) {
        appLogs += chunk.toString();
        callback();
      },
    }),
    now: evaluationTime,
  });
}

function seedAccount(
  name: string,
  role: Role,
  sellerCode: string | null = null,
  email = `${name.toLowerCase().replaceAll(" ", ".")}@example.test`,
) {
  return database.user.create({
    data: { name, email, role, sellerCode, passwordHash },
  });
}

async function seedSession(userId: number, token: string) {
  await database.session.create({
    data: {
      userId,
      tokenHash: hashSessionToken(token),
      lastSeenAt: evaluationTime(),
    },
  });
}

async function seedSeller() {
  const target = await seedAccount(
    "Target Seller",
    "SELLER",
    initialSellerCode,
  );
  for (const token of targetTokens) await seedSession(target.id, token);
  return target;
}

function createUser(body: Record<string, unknown>) {
  return request(app)
    .post("/users")
    .auth(adminToken, { type: "bearer" })
    .timeout({ deadline: 15_000 })
    .send(body);
}

function patchUser(id: number, body: Record<string, unknown>) {
  return request(app)
    .patch(`/users/${id}`)
    .auth(adminToken, { type: "bearer" })
    .timeout({ deadline: 15_000 })
    .send(body);
}

function profile(token: string) {
  return request(app).get("/auth/me").auth(token, { type: "bearer" });
}

function login(email: string, password: string, application = app) {
  return request(application)
    .post("/auth/login")
    .timeout({ deadline: 15_000 })
    .send({ email, password });
}

function accountInput(email: string, role: Role = "MANAGER") {
  return { name: "New Account", email, role, password: originalPassword };
}

async function expectPortfolio(token: string, visible: string, denied: string) {
  const listing = await request(app)
    .get("/customers")
    .auth(token, { type: "bearer" })
    .expect(200);
  expect(listing.body.items).toEqual([
    expect.objectContaining({ code: visible }),
  ]);
  await request(app)
    .get(`/customers/${encodeURIComponent(denied)}`)
    .auth(token, { type: "bearer" })
    .expect(403);
}

function testPgClient() {
  if (!postgres) throw new Error("Missing disposable PostgreSQL fixture.");
  return new Client({ connectionString: postgres.url });
}

async function waitForTwoBlockedWriters(
  observer: Client,
  gatePid: number,
  signal: AbortSignal,
) {
  const deadline = Date.now() + 5000;
  while (!signal.aborted && Date.now() < deadline) {
    // The second writer can wait on the first writer's row lock rather than
    // directly on the test transaction, so follow the chain of blockers.
    const result = await observer.query<{ waiting: number }>(
      `
      WITH RECURSIVE blocked(pid) AS (
        SELECT $1::integer
        UNION
        SELECT activity.pid
        FROM pg_stat_activity activity
        JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
        WHERE activity.datname = current_database()
      )
      SELECT (count(*) - 1)::int AS waiting FROM blocked
    `,
      [gatePid],
    );
    if (result.rows[0]?.waiting === 2) return;
  }
  if (!signal.aborted)
    throw new Error("Both account writes must reach the PostgreSQL lock.");
}

async function withTwoBlockedWriters<T>(
  lock: (gate: Client) => Promise<unknown>,
  startRequests: () => Promise<T>,
) {
  const gate = testPgClient();
  const observer = testPgClient();
  const abort = new AbortController();
  try {
    await gate.connect();
    await observer.connect();
    const { rows } = await gate.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid",
    );
    const gatePid = rows[0]?.pid;
    if (!gatePid) throw new Error("Missing PostgreSQL blocker process.");

    await gate.query("BEGIN");
    let responses: Promise<T> | undefined;
    let blocked: Promise<void> | undefined;
    try {
      await lock(gate);
      responses = startRequests();
      blocked = waitForTwoBlockedWriters(observer, gatePid, abort.signal);
      // Preserve the HTTP response when a missing route answers before it
      // reaches the lock so the Red assertion identifies the missing route.
      await Promise.race([responses, blocked]);
    } finally {
      abort.abort();
      try {
        await gate.query("ROLLBACK");
      } finally {
        await Promise.allSettled([responses, blocked]);
      }
    }
    return await responses;
  } finally {
    await Promise.all([observer.end(), gate.end()]);
  }
}

beforeAll(async () => {
  postgres = await startPostgres("f01_admin_users_test");
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  passwordHash = await hashPassword(originalPassword);
  await database.customer.createMany({
    data: [customers.own, customers.other],
  });
});

beforeEach(async () => {
  await database.session.deleteMany();
  await database.user.deleteMany();
  admin = await seedAccount("Administrator", "ADMIN");
  await seedSession(admin.id, adminToken);
  appLogs = "";
  app = createTestApp();
});

afterAll(async () => {
  try {
    await database?.$disconnect();
  } finally {
    await postgres?.stop();
  }
});

describe("F01 / US-001 / RN-08 / RN-14 review regressions", () => {
  it("preserves mixed-case seed identities and remains idempotent", async () => {
    const legacyManager = await seedAccount(
      "Existing Manager",
      "MANAGER",
      null,
      "Fernanda.Cavalcanti@DistriLux.Test",
    );
    const legacySeller = await seedAccount(
      "Existing Seller",
      "SELLER",
      initialSellerCode,
      "V01@DistriLux.Test",
    );

    await seedInitialUsers(database, replacementPassword);
    const accounts = await database.user.findMany({ orderBy: { id: "asc" } });

    expect(accounts.length).toBe(6);
    expect(accounts.map(({ email }) => email).sort()).toEqual(
      [
        admin.email,
        legacyManager.email,
        legacySeller.email,
        "lucas.moura@distrilux.test",
        "sergio.barros@distrilux.test",
        "v02@distrilux.test",
      ].sort(),
    );
    expect(accounts).toEqual(
      expect.arrayContaining([legacyManager, legacySeller]),
    );

    await seedInitialUsers(database, originalPassword);
    expect(await database.user.findMany({ orderBy: { id: "asc" } })).toEqual(
      accounts,
    );
  });

  it("reports ambiguous seed identities without exposing or changing accounts", async () => {
    const legacySeller = await seedAccount(
      "Existing Seller",
      "SELLER",
      initialSellerCode,
      "V01@DistriLux.Test",
    );
    const equivalentAccount = await seedAccount(
      "Equivalent Account",
      "MANAGER",
      null,
      "v01@distrilux.test",
    );

    await expect
      .soft(seedInitialUsers(database, replacementPassword))
      .rejects.toThrow(
        /^Conflicting seed account identities\. Resolve duplicate accounts before retrying\.$/,
      );
    expect(await database.user.count()).toBe(3);
    expect(await database.user.findMany({ orderBy: { id: "asc" } })).toEqual([
      admin,
      legacySeller,
      equivalentAccount,
    ]);
  });

  it.each(["POST", "PATCH"])(
    "rejects a seller code containing U+0000 on %s before querying the portfolio",
    async (method) => {
      const target = await seedSeller();
      const email = "invalid-portfolio@example.test";
      const sellerCode = "INVALID-PORTFOLIO\u0000SUFFIX";
      const before = await accountState();
      const query = vi.spyOn(Client.prototype, "query");
      let response: Response;
      let portfolioQueries: number;
      try {
        response = await (method === "POST"
          ? createUser({ ...accountInput(email, "SELLER"), sellerCode })
          : patchUser(target.id, { name: "Must Not Persist", sellerCode }));
        portfolioQueries = query.mock.calls.filter(
          ([statement]: [string | QueryConfig, ...unknown[]]) =>
            (typeof statement === "string"
              ? statement
              : statement.text
            ).includes('"Customer"'),
        ).length;
      } finally {
        query.mockRestore();
      }

      expectSafeProblem(response, 422, ["INVALID-PORTFOLIO", email]);
      expect.soft(portfolioQueries).toBe(0);
      expect.soft(response.body.detail).toBe("The seller code does not exist.");
      expect(await accountState()).toEqual(before);
      for (const token of targetTokens) await profile(token).expect(200);
    },
  );

  const plainEmail = "reviewxops@example.test";
  const specialEmails = ["review_ops@example.test", "review+ops@example.test"];

  it.each(specialEmails)(
    "provisions distinct email identity %s",
    async (email) => {
      const first = await createUser(accountInput(plainEmail)).expect(201);
      const second = await createUser({
        ...accountInput(`  ${email.toUpperCase()}  `),
        password: replacementPassword,
      }).expect(201);

      expect(first.body.email).toBe(plainEmail);
      expect(second.body.email).toBe(email);
      expect(second.body.id).not.toBe(first.body.id);
      expect(
        await database.user.count({
          where: { email: { in: [plainEmail, email] } },
        }),
      ).toBe(2);
    },
  );

  it.each(specialEmails)(
    "uses only the credentials for the literal email %s",
    async (email) => {
      const first = await seedAccount(
        "Plain Email",
        "MANAGER",
        null,
        plainEmail,
      );
      const second = await database.user.create({
        data: {
          name: "Special Email",
          role: "FINANCE",
          email,
          passwordHash: await hashPassword(replacementPassword),
        },
      });
      const identities = [
        {
          id: first.id,
          email: plainEmail,
          password: originalPassword,
          wrong: replacementPassword,
        },
        {
          id: second.id,
          email,
          password: replacementPassword,
          wrong: originalPassword,
        },
      ];

      for (const identity of identities) {
        const signedIn = await login(
          `  ${identity.email.toUpperCase()}  `,
          identity.password,
        );
        expect.soft(signedIn.status, `sign in to ${identity.email}`).toBe(200);
        expect.soft(signedIn.body.user?.id).toBe(identity.id);
        if (signedIn.status === 200) {
          const session = await profile(signedIn.body.token).expect(200);
          expect.soft(session.body.id).toBe(identity.id);
        }

        const rejected = await login(identity.email, identity.wrong);
        expect
          .soft(
            rejected.status,
            `reject other credentials for ${identity.email}`,
          )
          .toBe(401);
        expect
          .soft(rejected.headers["content-type"])
          .toMatch(/application\/problem\+json/);
        expect
          .soft("token" in rejected.body, "rejected login issued a token")
          .toBe(false);
      }
      expect
        .soft(
          await database.session.findMany({
            where: { userId: { in: [first.id, second.id] } },
            orderBy: { userId: "asc" },
            select: { userId: true },
          }),
        )
        .toEqual([{ userId: first.id }, { userId: second.id }]);
    },
  );

  it("matches an equivalent mixed-case legacy email with an underscore", async () => {
    const email = "Legacy_Ops@example.test";
    const legacy = await seedAccount("Legacy Account", "MANAGER", null, email);

    await createUser(accountInput("  LEGACY_OPS@example.test  ")).expect(409);
    const signedIn = await login(
      "  LEGACY_ops@EXAMPLE.TEST  ",
      originalPassword,
    ).expect(200);
    expect(signedIn.body.user.id).toBe(legacy.id);
    expect(await database.user.count()).toBe(2);
  });

  it("commits one normalized special-character email across concurrent creates", async () => {
    const email = "race_ops+admin@example.test";
    const responses = await withTwoBlockedWriters(
      (gate) => gate.query('LOCK TABLE "User" IN SHARE MODE'),
      () =>
        Promise.all([
          createUser(accountInput(email)),
          createUser(accountInput(`  ${email.toUpperCase()}  `)),
        ]),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(await database.user.count({ where: { email } })).toBe(1);
  });

  async function accountState() {
    return {
      users: await database.user.findMany({ orderBy: { id: "asc" } }),
      sessions: await database.session.findMany({
        orderBy: { id: "asc" },
        select: { id: true, revokedAt: true },
      }),
    };
  }

  function expectSafeProblem(
    response: Response,
    status: number,
    secrets: string[],
  ) {
    const requestId = response.headers["x-request-id"];
    expect.soft(response.status).toBe(status);
    expect
      .soft(response.headers["content-type"])
      .toMatch(/application\/problem\+json/);
    expect.soft(requestId).toEqual(expect.any(String));
    expect.soft(response.body).toMatchObject({
      status: response.status,
      requestId,
      type: expect.any(String),
      title: expect.any(String),
      detail: expect.any(String),
    });
    for (const secret of [
      ...secrets,
      adminToken,
      ...targetTokens,
      passwordHash,
    ]) {
      expect
        .soft(
          response.text.includes(secret),
          "Problem Details exposed a protected value",
        )
        .toBe(false);
      expect
        .soft(
          appLogs.includes(secret),
          "request logs exposed a protected value",
        )
        .toBe(false);
    }
    const diagnostics = /"(?:body|stack|err)"\s*:|SyntaxError/;
    expect
      .soft(
        diagnostics.test(response.text),
        "Problem Details exposed diagnostics",
      )
      .toBe(false);
    expect
      .soft(diagnostics.test(appLogs), "request logs exposed diagnostics")
      .toBe(false);
    expect.soft(appLogs).toContain(requestId);
    expect.soft(appLogs).toContain(`"statusCode":${response.status}`);
  }

  describe.each(["post", "patch"] as const)(
    "%s administrative writes",
    (method) => {
      function writeAccount(targetId: number) {
        const path = method === "post" ? "/users" : `/users/${targetId}`;
        const write = request(app)[method](path);
        return write.type("application/json").timeout({ deadline: 15_000 });
      }

      function validInput(name: string) {
        return method === "post"
          ? {
              ...accountInput("private-parser@example.test"),
              name,
              password: replacementPassword,
            }
          : { name, role: "FINANCE", password: replacementPassword };
      }

      it.each([
        { caller: "ADMIN", status: 400 },
        { caller: "absent session", status: 401 },
        { caller: "invalid session", status: 401 },
        { caller: "SELLER", status: 403 },
        { caller: "MANAGER", status: 403 },
        { caller: "FINANCE", status: 403 },
      ] as const)(
        "returns $status for truncated JSON from $caller without a write or disclosure",
        async ({ caller, status }) => {
          const target = await seedSeller();
          let token: string | undefined;
          if (caller === "ADMIN") {
            token = adminToken;
          } else if (caller !== "absent session") {
            token = unrelatedToken;
            if (caller !== "invalid session") {
              const user = await seedAccount(
                "Other Caller",
                caller,
                caller === "SELLER" ? otherSellerCode : null,
              );
              await seedSession(user.id, token);
            }
          }

          const before = await accountState();
          const name = "Private Truncated Account";
          const payload = JSON.stringify(validInput(name)).slice(0, -1);
          const write = writeAccount(target.id);
          if (token) write.auth(token, { type: "bearer" });
          // Superagent sends a string verbatim, including with this content type.
          const response = await write.send(payload);

          expectSafeProblem(response, status, [
            name,
            replacementPassword,
            "private-parser@example.test",
            unrelatedToken,
          ]);
          expect(await accountState()).toEqual(before);
        },
      );

      it("rejects invalid fields in valid JSON without changing persisted state", async () => {
        const target = await seedSeller();
        const before = await accountState();
        const response = await writeAccount(target.id)
          .auth(adminToken, { type: "bearer" })
          .send({ ...validInput("Unused Name"), name: 42 });

        expectSafeProblem(response, 400, [
          replacementPassword,
          "private-parser@example.test",
        ]);
        expect(await accountState()).toEqual(before);
      });

      it("rejects U+0000 in a name without changing persisted state", async () => {
        const target = await seedSeller();
        const before = await accountState();
        const response = await writeAccount(target.id)
          .auth(adminToken, { type: "bearer" })
          .send(validInput("Private\u0000Name"));

        expectSafeProblem(response, 400, [
          "Private\\u0000Name",
          replacementPassword,
          "private-parser@example.test",
        ]);
        expect(await accountState()).toEqual(before);
      });

      it("accepts valid JSON with an accented name and preserves it exactly", async () => {
        const target = await seedSeller();
        const name = "João Gonçalves de Sá";
        const response = await writeAccount(target.id)
          .auth(adminToken, { type: "bearer" })
          .send(validInput(name))
          .expect(method === "post" ? 201 : 200);

        const stored = await database.user.findUniqueOrThrow({
          where: { id: method === "post" ? response.body.id : target.id },
        });
        expect(stored.name).toBe(name);
        expect(response.body.name).toBe(name);
        expect(response.text).not.toContain(replacementPassword);
        expect(appLogs).not.toContain(replacementPassword);
        expect(appLogs).not.toContain(name);
      });
    },
  );
});

describe("F01 / US-001 / RN-08 / RN-14 account persistence", () => {
  it.each(["ADMIN", "MANAGER", "FINANCE", "SELLER"] as const)(
    "provisions %s with the normalized identity, public projection and a salted password hash",
    async (role) => {
      const email = `account-${role.toLowerCase()}@example.test`;
      const sellerCode = role === "SELLER" ? initialSellerCode : null;
      const input = accountInput(`  ${email.toUpperCase()}  `, role);
      const response = await createUser({
        ...input,
        ...(sellerCode && { sellerCode }),
      }).expect(201);

      const stored = await database.user.findUniqueOrThrow({
        where: { email },
      });
      expect(response.body).toEqual({
        id: stored.id,
        name: input.name,
        email,
        role,
        sellerCode,
        active: true,
      });
      expect(response.text).not.toContain(originalPassword);
      expect(response.text).not.toContain(stored.passwordHash);
      for (const protectedValue of [
        input.name,
        email,
        originalPassword,
        stored.passwordHash,
        adminToken,
      ]) {
        expect(appLogs).not.toContain(protectedValue);
      }
      expect(appLogs).toContain(response.headers["x-request-id"]);
      expect(appLogs).toContain('"statusCode":201');
      expect(stored.passwordHash).not.toBe(originalPassword);
      expect(stored.passwordHash).not.toBe(passwordHash);
      expect(await verifyPassword(originalPassword, stored.passwordHash)).toBe(
        true,
      );
      expect(
        await verifyPassword(replacementPassword, stored.passwordHash),
      ).toBe(false);
      expect(
        await database.session.count({ where: { userId: stored.id } }),
      ).toBe(0);
    },
  );

  it("authenticates a newly provisioned seller and restricts customer access to the assigned portfolio", async () => {
    const email = "new-seller@example.test";
    await createUser({
      ...accountInput(email, "SELLER"),
      sellerCode: initialSellerCode,
    }).expect(201);

    const signedIn = await login(email.toUpperCase(), originalPassword).expect(
      200,
    );
    await expectPortfolio(
      signedIn.body.token,
      customers.own.code,
      customers.other.code,
    );
  });

  it("orders users by name and then ID even when records were inserted out of order", async () => {
    const last = await seedAccount("Zulu", "FINANCE");
    const first = await seedAccount(
      "Aaron",
      "MANAGER",
      null,
      "aaron.one@example.test",
    );
    const second = await seedAccount(
      "Aaron",
      "ADMIN",
      null,
      "aaron.two@example.test",
    );
    const list = await request(app)
      .get("/users")
      .auth(adminToken, { type: "bearer" })
      .expect(200);

    expect(list.body.items).toEqual(
      [first, second, admin, last].map(
        ({ id, name, email, role, sellerCode }) => ({
          id,
          name,
          email,
          role,
          sellerCode,
          active: true,
        }),
      ),
    );
    expect(list.text).not.toContain(passwordHash);
  });

  it.each(["canonical", "Mixed.Case"])(
    "rejects duplicates against a %s stored email",
    async (localPart) => {
      const storedEmail = `${localPart}@example.test`;
      await seedAccount("Existing", "FINANCE", null, storedEmail);

      await createUser(accountInput(`  ${storedEmail.toUpperCase()}  `))
        .expect(409)
        .expect("Content-Type", /application\/problem\+json/);
      expect(
        await database.user.count({
          where: { email: { equals: storedEmail, mode: "insensitive" } },
        }),
      ).toBe(1);
    },
  );

  it("commits one account when two equivalent creates reach the database concurrently", async () => {
    const email = "racing-user@example.test";
    const responses = await withTwoBlockedWriters(
      (gate) => gate.query('LOCK TABLE "User" IN SHARE MODE'),
      () =>
        Promise.all([
          createUser(accountInput(email)),
          createUser(accountInput(`  ${email.toUpperCase()}  `)),
        ]),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(
      await database.user.count({
        where: { email: { equals: email, mode: "insensitive" } },
      }),
    ).toBe(1);
  });

  it.each(["V-NOT-IN-ERP", initialSellerCode.toLowerCase()])(
    "returns 422 for a non-matching seller code (%s) on create and leaves no account",
    async (sellerCode) => {
      const email = "invalid-seller@example.test";
      const response = await createUser({
        ...accountInput(email, "SELLER"),
        sellerCode,
      })
        .expect(422)
        .expect("Content-Type", /application\/problem\+json/);
      expect(response.body.detail).toMatch(/seller|portfolio/i);
      expect(response.body.detail).toMatch(
        /not (found|exist)|unknown|no match/i,
      );
      expect(response.text).not.toContain(sellerCode);
      expect(await database.user.findUnique({ where: { email } })).toBeNull();
    },
  );

  it("changes only the name for a partial update and preserves the hash and working password", async () => {
    const seller = await seedSeller();
    const response = await patchUser(seller.id, {
      name: "Renamed Seller",
    }).expect(200);

    expect(response.body).toEqual({
      id: seller.id,
      name: "Renamed Seller",
      email: seller.email,
      role: seller.role,
      sellerCode: seller.sellerCode,
      active: true,
    });
    expect(response.text).not.toContain(seller.passwordHash);
    expect(
      await database.user.findUnique({ where: { id: seller.id } }),
    ).toEqual({ ...seller, name: "Renamed Seller" });
    await login(seller.email, originalPassword).expect(200);
    for (const token of targetTokens) await profile(token).expect(200);
  });

  it("promotes a user to a seller, then reassigns the portfolio visible after sign-in", async () => {
    const target = await seedAccount("Promoted", "MANAGER");
    await patchUser(target.id, {
      role: "SELLER",
      sellerCode: initialSellerCode,
    })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          role: "SELLER",
          sellerCode: initialSellerCode,
        });
      });
    const firstLogin = await login(target.email, originalPassword).expect(200);
    await expectPortfolio(
      firstLogin.body.token,
      customers.own.code,
      customers.other.code,
    );

    await patchUser(target.id, { sellerCode: otherSellerCode })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          role: "SELLER",
          sellerCode: otherSellerCode,
        });
      });
    await profile(firstLogin.body.token).expect(401);
    const secondLogin = await login(target.email, originalPassword).expect(200);
    await expectPortfolio(
      secondLogin.body.token,
      customers.other.code,
      customers.own.code,
    );
  });

  it.each([{}, { sellerCode: null }])(
    "clears the portfolio when leaving SELLER (%j)",
    async (patch) => {
      const target = await seedSeller();

      await patchUser(target.id, { role: "FINANCE", ...patch })
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({ role: "FINANCE", sellerCode: null });
        });
      expect(
        await database.user.findUnique({ where: { id: target.id } }),
      ).toEqual({ ...target, role: "FINANCE", sellerCode: null });
    },
  );

  it.each([
    { role: "FINANCE", sellerCode: initialSellerCode },
    { sellerCode: null },
    { sellerCode: " " },
  ])(
    "rejects an inconsistent seller transition without persisting other edits (%j)",
    async (patch) => {
      const target = await seedSeller();

      await patchUser(target.id, { name: "Must Not Persist", ...patch }).expect(
        400,
      );
      expect(
        await database.user.findUnique({ where: { id: target.id } }),
      ).toEqual(target);
      for (const token of targetTokens) await profile(token).expect(200);
    },
  );

  it("rejects a promotion to seller without a portfolio", async () => {
    const manager = await seedAccount("Manager", "MANAGER");

    await patchUser(manager.id, {
      role: "SELLER",
      name: "Must Not Persist",
    }).expect(400);
    expect(
      await database.user.findUnique({ where: { id: manager.id } }),
    ).toEqual(manager);
  });

  it("rejects a missing portfolio on update with 422 and does not modify either account or sessions", async () => {
    const target = await seedSeller();
    const response = await patchUser(target.id, {
      sellerCode: "V-NOT-IN-ERP",
      name: "Must Not Persist",
    })
      .expect(422)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body.detail).toMatch(/seller|portfolio/i);
    expect(response.text).not.toContain("V-NOT-IN-ERP");
    expect(
      await database.user.findUnique({ where: { id: target.id } }),
    ).toEqual(target);
    for (const token of targetTokens) await profile(token).expect(200);
  });

  it("distinguishes an unknown user from an unknown route", async () => {
    await patchUser(admin.id + 10_000, { name: "Missing Account" })
      .expect(404)
      .expect("Content-Type", /application\/problem\+json/)
      .expect(({ body }) => {
        expect(body.detail).toMatch(/user|account/i);
        expect(body.detail).not.toMatch(/route/i);
      });
  });

  it("refuses self-demotion atomically while permitting valid self-edits", async () => {
    const response = await patchUser(admin.id, {
      role: "FINANCE",
      name: "Must Not Persist",
      password: replacementPassword,
    })
      .expect(422)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body.detail).toMatch(/own|yourself|self|administrator/i);
    expect(await database.user.findUnique({ where: { id: admin.id } })).toEqual(
      admin,
    );
    await profile(adminToken).expect(200);

    await patchUser(admin.id, { name: "Renamed Admin" }).expect(200);
    await profile(adminToken)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ name: "Renamed Admin", role: "ADMIN" });
      });
  });

  it("serializes overlapping updates that would otherwise give a non-seller a portfolio", async () => {
    const target = await seedSeller();
    const [transition, assignment] = await withTwoBlockedWriters(
      (gate) =>
        gate.query('SELECT id FROM "User" WHERE id = $1 FOR UPDATE', [
          target.id,
        ]),
      () =>
        Promise.all([
          patchUser(target.id, { role: "FINANCE" }),
          patchUser(target.id, { sellerCode: otherSellerCode }),
        ]),
    );

    expect(transition.status).toBe(200);
    expect([200, 400]).toContain(assignment.status);
    expect(
      await database.user.findUnique({ where: { id: target.id } }),
    ).toEqual({ ...target, role: "FINANCE", sellerCode: null });
  });
});

describe("F01 / US-001 / RN-08 / RN-14 session invalidation", () => {
  it.each([
    ["role", { role: "MANAGER" }, "MANAGER", null],
    ["portfolio", { sellerCode: otherSellerCode }, "SELLER", otherSellerCode],
  ])(
    "revokes every affected session on a %s change and preserves unrelated sessions",
    async (_case, patch, expectedRole, expectedCode) => {
      const target = await seedSeller();
      const unrelated = await seedAccount("Unrelated", "FINANCE");
      await seedSession(unrelated.id, unrelatedToken);

      await patchUser(target.id, patch).expect(200);
      for (const token of targetTokens) await profile(token).expect(401);
      expect(
        await database.session.count({
          where: { userId: target.id, revokedAt: { not: null } },
        }),
      ).toBe(2);
      await profile(unrelatedToken).expect(200);
      await profile(adminToken).expect(200);
      const signedIn = await login(target.email, originalPassword).expect(200);
      expect(signedIn.body.user.role).toBe(expectedRole);
      if (expectedCode === otherSellerCode) {
        await expectPortfolio(
          signedIn.body.token,
          customers.other.code,
          customers.own.code,
        );
      }
    },
  );

  it.each([
    { role: "SELLER" },
    { sellerCode: initialSellerCode },
    { role: "SELLER", sellerCode: initialSellerCode },
  ])("preserves sessions for identical assignments (%j)", async (patch) => {
    const target = await seedSeller();

    await patchUser(target.id, patch).expect(200);
    for (const token of targetTokens) await profile(token).expect(200);
    expect(
      await database.session.count({
        where: { userId: target.id, revokedAt: null },
      }),
    ).toBe(2);
  });

  it("rejects the same current password with 400 and preserves the existing account and sessions", async () => {
    const target = await seedSeller();

    await patchUser(target.id, {
      password: originalPassword,
      name: "Must Not Persist",
    })
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(
      await database.user.findUnique({ where: { id: target.id } }),
    ).toEqual(target);
    for (const token of targetTokens) await profile(token).expect(200);
    await login(target.email, originalPassword).expect(200);
  });

  it("revokes both the requesting admin session and other sessions when an admin changes their own password", async () => {
    await seedSession(admin.id, "f01-admin-second-session");
    const other = await seedAccount("Unrelated", "MANAGER");
    await seedSession(other.id, unrelatedToken);

    const response = await patchUser(admin.id, {
      password: replacementPassword,
    }).expect(200);
    const persisted = await database.user.findUniqueOrThrow({
      where: { id: admin.id },
    });
    expect(
      await verifyPassword(replacementPassword, persisted.passwordHash),
    ).toBe(true);
    expect(response.text).not.toContain(replacementPassword);
    expect(response.text).not.toContain(persisted.passwordHash);
    for (const protectedValue of [
      originalPassword,
      replacementPassword,
      persisted.passwordHash,
      adminToken,
    ]) {
      expect(appLogs).not.toContain(protectedValue);
    }
    expect(appLogs).toContain(response.headers["x-request-id"]);
    await profile(adminToken).expect(401);
    await profile("f01-admin-second-session").expect(401);
    await profile(unrelatedToken).expect(200);
    await login(admin.email, originalPassword).expect(401);
    await login(admin.email, replacementPassword).expect(200);
  });

  it("rolls back account fields and leaves all sessions active if revocation fails", async () => {
    const target = await seedSeller();
    const sessionsBefore = await database.session.findMany({
      where: { userId: target.id },
      orderBy: { id: "asc" },
    });
    await database.$executeRawUnsafe("CREATE SEQUENCE f01_revocation_attempt");
    try {
      await database.$executeRawUnsafe(`
        CREATE FUNCTION f01_reject_session_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          PERFORM nextval('f01_revocation_attempt');
          RAISE EXCEPTION 'F01 forced revocation failure';
        END;
        $$
      `);
      await database.$executeRawUnsafe(`
        CREATE TRIGGER f01_reject_session_revocation
        BEFORE UPDATE OF "revokedAt" ON "Session"
        FOR EACH ROW WHEN (OLD."revokedAt" IS NULL AND NEW."revokedAt" IS NOT NULL)
        EXECUTE FUNCTION f01_reject_session_revocation()
      `);
      const response = await patchUser(target.id, {
        role: "FINANCE",
        name: "Must Roll Back",
        password: replacementPassword,
      })
        .expect(500)
        .expect("Content-Type", /application\/problem\+json/);

      // Sequence increments survive rollback and prove that the injected
      // revocation failure was reached, even if an earlier error also returns 500.
      const [attempt] = await database.$queryRaw<{ is_called: boolean }[]>`
        SELECT is_called FROM f01_revocation_attempt
      `;
      expect(attempt?.is_called).toBe(true);
      expect(response.text).not.toContain("F01 forced revocation failure");
      expect(
        await database.user.findUnique({ where: { id: target.id } }),
      ).toEqual(target);
      expect(
        await database.session.findMany({
          where: { userId: target.id },
          orderBy: { id: "asc" },
        }),
      ).toEqual(sessionsBefore);
      for (const token of targetTokens) await profile(token).expect(200);
      await login(target.email, originalPassword).expect(200);
      await login(target.email, replacementPassword).expect(401);
    } finally {
      try {
        await database.$executeRawUnsafe(
          "DROP FUNCTION IF EXISTS f01_reject_session_revocation() CASCADE",
        );
      } finally {
        await database.$executeRawUnsafe(
          "DROP SEQUENCE f01_revocation_attempt",
        );
      }
    }
  });

  it.each([
    "password update commits first",
    "login inserts its session first",
  ] as const)(
    "rejects stale credentials after an overlapping login when %s",
    async (ordering) => {
      const target = await seedSeller();
      const arrived = deferred();
      const release = deferred();
      const repository = createPrismaAuthRepository(database);
      const instrumented = createTestApp({
        ...repository,
        async createSession(...args) {
          if (ordering === "password update commits first") {
            arrived.resolve();
            await release.promise;
            return repository.createSession(...args);
          }
          const stored = repository.createSession(...args);
          await stored;
          arrived.resolve();
          await release.promise;
          return stored;
        },
      });
      const pendingLogin = login(
        target.email,
        originalPassword,
        instrumented,
      ).then((result) => result);
      try {
        const checkpoint = await Promise.race([
          arrived.promise.then(() => "session boundary"),
          pendingLogin.then(({ status }) => status),
        ]);
        expect(checkpoint).toBe("session boundary");

        const sessionsAtBoundary = await database.session.count({
          where: { userId: target.id, revokedAt: null },
        });
        expect(sessionsAtBoundary).toBe(
          ordering === "password update commits first" ? 2 : 3,
        );
        await patchUser(target.id, { password: replacementPassword }).expect(
          200,
        );
      } finally {
        release.resolve();
        await pendingLogin;
      }

      const signedIn = await pendingLogin;
      if (ordering === "password update commits first") {
        expect(signedIn.status).toBe(401);
        expect(signedIn.body).not.toHaveProperty("token");
      } else {
        expect(signedIn.status).toBe(200);
        await profile(signedIn.body.token).expect(401);
      }
      expect(
        await database.session.count({
          where: { userId: target.id, revokedAt: null },
        }),
      ).toBe(0);
      for (const token of targetTokens) await profile(token).expect(401);
      await login(target.email, originalPassword).expect(401);
      await login(target.email, replacementPassword).expect(200);
    },
  );
});

// Added by the PM on 2026-12-08: the login email can change, so a test
// account becomes the real person's account, and an account is deactivated
// instead of deleted (F01, US-001, RN-08).
describe("F01 / US-001 / RN-08 email change and deactivation", () => {
  function listUsers(status?: string) {
    return request(app)
      .get("/users")
      .query(status === undefined ? {} : { status })
      .auth(adminToken, { type: "bearer" });
  }

  it("turns a seller test account into the real seller's account", async () => {
    const target = await seedSeller();

    const response = await patchUser(target.id, {
      email: "  Paty.Real@DistriLux.com.br ",
      password: replacementPassword,
    }).expect(200);

    expect(response.body).toEqual({
      id: target.id,
      name: target.name,
      email: "paty.real@distrilux.com.br",
      role: "SELLER",
      sellerCode: initialSellerCode,
      active: true,
    });
    for (const token of targetTokens) await profile(token).expect(401);
    await login(target.email, replacementPassword).expect(401);
    const signedIn = await login(
      "paty.real@distrilux.com.br",
      replacementPassword,
    ).expect(200);
    await expectPortfolio(
      signedIn.body.token,
      customers.own.code,
      customers.other.code,
    );
  });

  it("refuses an email used by another account and changes nothing", async () => {
    const target = await seedSeller();
    const other = await seedAccount("Other", "MANAGER");

    await patchUser(target.id, {
      email: other.email.toUpperCase(),
      name: "Must Not Persist",
    })
      .expect(409)
      .expect("Content-Type", /application\/problem\+json/);
    expect(
      await database.user.findUnique({ where: { id: target.id } }),
    ).toEqual(target);
    for (const token of targetTokens) await profile(token).expect(200);
  });

  it("keeps the sessions when the same email is sent again", async () => {
    const target = await seedSeller();

    await patchUser(target.id, { email: target.email.toUpperCase() }).expect(
      200,
    );
    for (const token of targetTokens) await profile(token).expect(200);
  });

  it("deactivates an account, ends its sessions, and keeps it listed", async () => {
    const target = await seedSeller();

    await patchUser(target.id, { active: false })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ id: target.id, active: false });
      });
    for (const token of targetTokens) await profile(token).expect(401);
    const list = await listUsers().expect(200);
    expect(list.body.items).toContainEqual(
      expect.objectContaining({ id: target.id, active: false }),
    );
  });

  it("answers a deactivated account's sign-in like a wrong password", async () => {
    const target = await seedSeller();
    await patchUser(target.id, { active: false }).expect(200);
    const sessions = await database.session.count();

    const deactivated = await login(target.email, originalPassword).expect(401);
    const wrong = await login(target.email, "Wrong-password").expect(401);

    expect(deactivated.body.detail).toBe(wrong.body.detail);
    expect(deactivated.body.title).toBe(wrong.body.title);
    expect(await database.session.count()).toBe(sessions);
  });

  it("rejects a session of an account deactivated directly in the database", async () => {
    const target = await seedSeller();
    await database.user.update({
      where: { id: target.id },
      data: { active: false },
    });

    for (const token of targetTokens) await profile(token).expect(401);
  });

  it("reactivates an account with the same password and portfolio", async () => {
    const target = await seedSeller();
    await patchUser(target.id, { active: false }).expect(200);

    await patchUser(target.id, { active: true })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ id: target.id, active: true });
      });
    const signedIn = await login(target.email, originalPassword).expect(200);
    await expectPortfolio(
      signedIn.body.token,
      customers.own.code,
      customers.other.code,
    );
  });

  it("refuses the administrator's own deactivation with the reason", async () => {
    const response = await patchUser(admin.id, {
      active: false,
      name: "Must Not Persist",
    })
      .expect(422)
      .expect("Content-Type", /application\/problem\+json/);

    expect(response.body.detail).toMatch(/own|yourself|self|deactivat/i);
    expect(await database.user.findUnique({ where: { id: admin.id } })).toEqual(
      admin,
    );
    await profile(adminToken).expect(200);
  });

  it("lists active accounts first and filters by status", async () => {
    const zulu = await seedAccount("Zulu", "MANAGER");
    const alpha = await seedAccount("Alpha", "FINANCE");
    const bravo = await seedAccount("Bravo", "MANAGER");
    await patchUser(alpha.id, { active: false }).expect(200);

    const ids = (response: Response) =>
      (response.body.items as { id: number }[]).map(({ id }) => id);
    expect(ids(await listUsers().expect(200))).toEqual([
      admin.id,
      bravo.id,
      zulu.id,
      alpha.id,
    ]);
    expect(ids(await listUsers("all").expect(200))).toEqual([
      admin.id,
      bravo.id,
      zulu.id,
      alpha.id,
    ]);
    expect(ids(await listUsers("active").expect(200))).toEqual([
      admin.id,
      bravo.id,
      zulu.id,
    ]);
    expect(ids(await listUsers("inactive").expect(200))).toEqual([alpha.id]);
    await listUsers("deleted")
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
  });
});
