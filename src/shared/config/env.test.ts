import { describe, expect, it } from "vitest";

import { parseEnvironment } from "./env.js";

const validEnvironment = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/test",
  CORS_ORIGINS: "http://localhost:5173, https://example.com ",
  ERP_BASE_URL: "https://pta-erp-api.onrender.com",
  ERP_API_KEY: "test-erp-key",
};

describe("parseEnvironment", () => {
  it("parses defaults and a comma-separated CORS allowlist", () => {
    const environment = parseEnvironment(validEnvironment);

    expect(environment.SERVER_PORT).toBe(3001);
    expect(environment.corsOrigins).toEqual([
      "http://localhost:5173",
      "https://example.com",
    ]);
  });

  it("leaves the churn scoring off without CHURN_DATABASE_URL and runs python3 by default", () => {
    for (const environment of [
      parseEnvironment(validEnvironment),
      parseEnvironment({ ...validEnvironment, CHURN_DATABASE_URL: "" }),
    ]) {
      expect(environment.CHURN_DATABASE_URL).toBeUndefined();
      expect(environment.CHURN_PYTHON).toBe("python3");
    }
  });

  it("reads the churn scoring connection and Python, and rejects a non-PostgreSQL URL", () => {
    const environment = parseEnvironment({
      ...validEnvironment,
      CHURN_DATABASE_URL: "postgresql://churn_scoring:secret@db:5432/distrilux",
      CHURN_PYTHON: "/opt/churn-venv/bin/python",
    });
    expect(environment.CHURN_DATABASE_URL).toBe(
      "postgresql://churn_scoring:secret@db:5432/distrilux",
    );
    expect(environment.CHURN_PYTHON).toBe("/opt/churn-venv/bin/python");
    expect(() =>
      parseEnvironment({
        ...validEnvironment,
        CHURN_DATABASE_URL: "mysql://db/distrilux",
      }),
    ).toThrow();
  });

  it("rejects invalid database URLs", () => {
    expect(() =>
      parseEnvironment({
        ...validEnvironment,
        DATABASE_URL: "mysql://localhost/test",
      }),
    ).toThrow();
  });

  it("exposes the ERP base URL and API key", () => {
    const environment = parseEnvironment(validEnvironment);

    expect(environment.ERP_BASE_URL).toBe("https://pta-erp-api.onrender.com");
    expect(environment.ERP_API_KEY).toBe("test-erp-key");
  });

  it("rejects an ERP base URL that is not a URL", () => {
    expect(() =>
      parseEnvironment({ ...validEnvironment, ERP_BASE_URL: "not-a-url" }),
    ).toThrow();
  });

  it("rejects a missing ERP API key", () => {
    expect(() =>
      parseEnvironment({ ...validEnvironment, ERP_API_KEY: undefined }),
    ).toThrow();
  });

  it("rejects an empty ERP API key", () => {
    expect(() =>
      parseEnvironment({ ...validEnvironment, ERP_API_KEY: "" }),
    ).toThrow();
  });

  it("trusts no proxy unless TRUST_PROXY is set", () => {
    expect(parseEnvironment(validEnvironment).TRUST_PROXY).toBe(0);
    expect(
      parseEnvironment({ ...validEnvironment, TRUST_PROXY: "1" }).TRUST_PROXY,
    ).toBe(1);
  });

  it.each(["-1", "1.5", "yes"])(
    "rejects TRUST_PROXY %s, which is not a hop count",
    (value) => {
      expect(() =>
        parseEnvironment({ ...validEnvironment, TRUST_PROXY: value }),
      ).toThrow();
    },
  );

  it("defaults the ERP sync to every 60 minutes, retry after 10, enabled", () => {
    const environment = parseEnvironment(validEnvironment);

    expect(environment.SYNC_INTERVAL_MINUTES).toBe(60);
    expect(environment.SYNC_RETRY_MINUTES).toBe(10);
    expect(environment.SYNC_ENABLED).toBe(true);
  });

  it("reads the ERP sync settings", () => {
    const environment = parseEnvironment({
      ...validEnvironment,
      SYNC_INTERVAL_MINUTES: "5",
      SYNC_RETRY_MINUTES: "1",
      SYNC_ENABLED: "false",
    });

    expect(environment.SYNC_INTERVAL_MINUTES).toBe(5);
    expect(environment.SYNC_RETRY_MINUTES).toBe(1);
    expect(environment.SYNC_ENABLED).toBe(false);
  });

  it.each([
    ["SYNC_INTERVAL_MINUTES", "4"],
    ["SYNC_INTERVAL_MINUTES", "7.5"],
    ["SYNC_RETRY_MINUTES", "0"],
    ["SYNC_ENABLED", "yes"],
  ])("rejects %s=%s", (name, value) => {
    expect(() =>
      parseEnvironment({ ...validEnvironment, [name]: value }),
    ).toThrow();
  });

  it("rejects an empty CORS allowlist", () => {
    expect(() =>
      parseEnvironment({ ...validEnvironment, CORS_ORIGINS: " , " }),
    ).toThrow("CORS_ORIGINS must contain at least one origin.");
  });
});

describe("F23 / RN-14 Anthropic settings", () => {
  it("leaves the AI key and model unset when they are missing or empty", () => {
    for (const input of [
      validEnvironment,
      { ...validEnvironment, ANTHROPIC_API_KEY: "", AI_MODEL: "" },
      { ...validEnvironment, ANTHROPIC_API_KEY: "   " },
    ]) {
      const environment = parseEnvironment(input);
      expect(environment.ANTHROPIC_API_KEY).toBeUndefined();
      expect(environment.AI_MODEL).toBeUndefined();
    }
  });

  it("limits the AI spending to US$ 1 by default, the local budget of the task", () => {
    expect(parseEnvironment(validEnvironment).AI_BUDGET_USD).toBe(1);
    expect(
      parseEnvironment({ ...validEnvironment, AI_BUDGET_USD: "" })
        .AI_BUDGET_USD,
    ).toBe(1);
  });

  it("reads the AI budget in US$ and rejects a negative one", () => {
    expect(
      parseEnvironment({ ...validEnvironment, AI_BUDGET_USD: "5" })
        .AI_BUDGET_USD,
    ).toBe(5);
    expect(() =>
      parseEnvironment({ ...validEnvironment, AI_BUDGET_USD: "-1" }),
    ).toThrow();
  });

  it("reads the AI key and one of the priced models", () => {
    const environment = parseEnvironment({
      ...validEnvironment,
      ANTHROPIC_API_KEY: "test-anthropic-key",
      AI_MODEL: "claude-sonnet-5-5",
    });

    expect(environment.ANTHROPIC_API_KEY).toBe("test-anthropic-key");
    expect(environment.AI_MODEL).toBe("claude-sonnet-5-5");
  });

  it("rejects a model without a price", () => {
    expect(() =>
      parseEnvironment({
        ...validEnvironment,
        AI_MODEL: "claude-opus-5-5",
      }),
    ).toThrow();
  });
});
