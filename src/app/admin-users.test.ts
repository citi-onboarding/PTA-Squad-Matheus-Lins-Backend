import { Writable } from "node:stream";

import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  customerTestEnvironment,
  evaluationTime,
} from "../../tests/support/customer-fixtures.js";
import type { AuthRepository } from "../modules/auth/auth.repository.js";
import { hashSessionToken } from "../modules/auth/session-token.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

const roles = ["ADMIN", "SELLER", "MANAGER", "FINANCE"] as const;
const password = "admin-users-test-secret";
const credentialHash = "stored-password-hash-fixture";
const account = {
  id: 1,
  name: "Synthetic Admin",
  email: "synthetic-admin@example.test",
  role: "ADMIN",
  sellerCode: null,
  active: true,
} as const;

const createBody = {
  name: "New Account",
  email: "new-account@example.test",
  role: "MANAGER",
  password,
};

function token(role: Role | "expired" | "revoked" | "unknown") {
  return `account-session-${role}`;
}

function setup({
  users = [{ ...account, passwordHash: credentialHash }],
  readError,
}: {
  users?: (typeof account & { passwordHash: string })[];
  readError?: Error;
} = {}) {
  const findMany = vi.fn(
    ({ select }: { select?: Record<string, boolean> } = {}) => {
      if (readError) return Promise.reject(readError);
      return Promise.resolve(
        select
          ? users.map((user) =>
              Object.fromEntries(
                Object.entries(user).filter(([field]) => select[field]),
              ),
            )
          : users,
      );
    },
  );
  const create = vi.fn(() =>
    Promise.reject(new Error("Unexpected account write")),
  );
  const update = vi.fn(() =>
    Promise.reject(new Error("Unexpected account write")),
  );
  const database = {
    user: { findMany, create, update },
  } as unknown as Database;

  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) => {
      const role = roles.find(
        (candidate) => hash === hashSessionToken(token(candidate)),
      );
      const expired = hash === hashSessionToken(token("expired"));
      const revoked = hash === hashSessionToken(token("revoked"));
      return Promise.resolve(
        role || expired || revoked
          ? {
              id: 1,
              lastSeenAt: expired ? new Date(0) : evaluationTime(),
              revokedAt: revoked ? evaluationTime() : null,
              user: {
                ...account,
                role: role ?? "ADMIN",
                sellerCode: role === "SELLER" ? "V01" : null,
                passwordHash: credentialHash,
              },
            }
          : null,
      );
    },
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };

  let logs = "";
  const app = createApp({
    database,
    authRepository,
    environment: { ...customerTestEnvironment(), LOG_LEVEL: "info" },
    now: evaluationTime,
    logDestination: new Writable({
      write(chunk: Buffer, _encoding, callback) {
        logs += chunk.toString();
        callback();
      },
    }),
  });
  return { app, logs: () => logs, findMany, create, update };
}

const endpoints = [
  { method: "get", path: "/users", body: undefined },
  { method: "post", path: "/users", body: createBody },
  { method: "patch", path: "/users/1", body: { name: "Renamed" } },
] as const;

describe("F01 / US-001 / RN-08 administrative accounts", () => {
  it("lists the public account projection for an administrator", async () => {
    const { app } = setup();

    const response = await request(app)
      .get("/users")
      .auth(token("ADMIN"), { type: "bearer" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [account] });
  });

  it("returns an empty public account collection", async () => {
    const { app } = setup({ users: [] });

    await request(app)
      .get("/users")
      .auth(token("ADMIN"), { type: "bearer" })
      .expect(200, { items: [] });
  });

  describe.each(endpoints)("$method $path", ({ method, path, body }) => {
    it.each([
      ["missing", undefined],
      ["malformed", "Basic fixture"],
      ["unknown", `Bearer ${token("unknown")}`],
      ["idle-expired", `Bearer ${token("expired")}`],
      ["revoked", `Bearer ${token("revoked")}`],
    ])("returns 401 for a %s session", async (_kind, authorization) => {
      const { app, findMany, create, update } = setup();
      const call = request(app)[method](path);
      if (body) call.send(body);
      if (authorization) call.set("Authorization", authorization);

      await call
        .expect(401)
        .expect("Content-Type", /application\/problem\+json/);
      expect(findMany).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
      "returns 403 for %s",
      async (role) => {
        const { app, findMany, create, update } = setup();
        const client = request(app);
        const call = client[method](path).auth(token(role), { type: "bearer" });
        if (body) call.send(body);

        await call
          .expect(403)
          .expect("Content-Type", /application\/problem\+json/);
        expect(findMany).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      },
    );
  });

  it.each([
    ["missing name", { ...createBody, name: undefined }],
    ["blank name", { ...createBody, name: "  " }],
    ["invalid email", { ...createBody, email: "no-at-sign" }],
    ["unsupported role", { ...createBody, role: "OWNER" }],
    ["missing password", { ...createBody, password: undefined }],
    ["non-string password", { ...createBody, password: 12345678 }],
    ["short password", { ...createBody, password: "1234567" }],
    ["missing seller code", { ...createBody, role: "SELLER" }],
    ["blank seller code", { ...createBody, role: "SELLER", sellerCode: " " }],
    ["null seller code", { ...createBody, role: "SELLER", sellerCode: null }],
    ["incompatible code", { ...createBody, sellerCode: "V01" }],
  ])("rejects a create with %s", async (_name, body) => {
    const { app, create } = setup();

    await request(app)
      .post("/users")
      .auth(token("ADMIN"), { type: "bearer" })
      .send(body)
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ["empty input", {}],
    ["unknown field beside a valid one", { name: "Renamed", unknown: true }],
    // The email is editable since 2026-12-08 (PM), but must be valid.
    ["invalid email", { email: "not-an-email" }],
    ["non-boolean active", { active: "false" }],
    ["immutable id", { id: 5 }],
    ["password hash", { passwordHash: "injected" }],
    ["short password", { password: "1234567" }],
    ["non-string name", { name: 5 }],
    ["unsupported role", { role: "OWNER" }],
    ["non-string seller code", { sellerCode: 5 }],
  ])("rejects a patch with %s", async (_name, body) => {
    const { app, update } = setup();

    await request(app)
      .patch("/users/1")
      .auth(token("ADMIN"), { type: "bearer" })
      .send(body)
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(update).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "1.5", "word"])(
    "rejects the invalid user ID %s",
    async (id) => {
      const { app, update } = setup();

      await request(app)
        .patch(`/users/${id}`)
        .auth(token("ADMIN"), { type: "bearer" })
        .send({ name: "Renamed" })
        .expect(400);
      expect(update).not.toHaveBeenCalled();
    },
  );

  it("keeps submitted account details and credentials out of validation errors and logs", async () => {
    const { app, logs } = setup();
    const response = await request(app)
      .post("/users")
      .auth(token("ADMIN"), { type: "bearer" })
      .send({ ...createBody, role: "invalid" });

    expect(response.status).toBe(400);
    for (const secret of [
      password,
      createBody.name,
      createBody.email,
      token("ADMIN"),
      credentialHash,
    ]) {
      expect(response.text).not.toContain(secret);
      expect(logs()).not.toContain(secret);
    }
    expect(logs()).toContain(response.headers["x-request-id"]);
    expect(logs()).toContain('"statusCode":400');
  });

  it("maps a persistence error to an internal problem without exposing its details", async () => {
    const internal = `storage diagnostic with ${account.email} and ${credentialHash}`;
    const { app, logs } = setup({ readError: new Error(internal) });
    const response = await request(app)
      .get("/users")
      .auth(token("ADMIN"), { type: "bearer" });

    expect(response.status).toBe(500);
    expect(response.headers["content-type"]).toMatch(
      /application\/problem\+json/,
    );
    for (const secret of [
      internal,
      account.email,
      credentialHash,
      token("ADMIN"),
    ]) {
      expect(response.text).not.toContain(secret);
      expect(logs()).not.toContain(secret);
    }
    expect(logs()).toContain(response.headers["x-request-id"]);
    expect(logs()).toContain('"statusCode":500');
  });
});
