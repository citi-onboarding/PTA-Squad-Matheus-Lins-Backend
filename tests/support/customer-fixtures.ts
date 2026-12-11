import type { Environment } from "../../src/shared/config/env.js";

export const evaluationTime = () => new Date("2026-11-30T15:00:00.000Z");
export const dueAt = new Date("2026-11-20T03:00:00.000Z");
export const registeredAt = new Date("2024-01-12T03:00:00.000Z");

const baseCustomer = {
  city: "Recife",
  state: "PE",
  segment: "Electrical",
  creditLimitCents: 1_000_000,
  sellerCode: "V01",
  registeredAt,
  erpUpdatedAt: evaluationTime(),
  /** When the row was last stored from the ERP (F03 `lastUpdatedAt`). */
  syncedAt: new Date("2026-11-30T12:00:00.000Z"),
};

export const customers = {
  own: {
    ...baseCustomer,
    code: "CLI-Á01",
    legalName: "Árvore Elétrica",
    cnpj: "01234567000189",
    status: "ACTIVE",
  },
  blocked: {
    ...baseCustomer,
    code: "CLI-Á03",
    legalName: "Árvore Elétrica",
    cnpj: "22345678000123",
    status: "BLOCKED",
  },
  inactive: {
    ...baseCustomer,
    code: "CLI-Z01",
    legalName: "Zênite 50%_ Industrial",
    cnpj: "33456789000134",
    status: "INACTIVE",
  },
  other: {
    ...baseCustomer,
    code: "CLI-Á02",
    legalName: "Árvore Elétrica",
    cnpj: "01234567000260",
    sellerCode: "V02",
    status: "ACTIVE",
  },
} as const;

const baseReceivable = {
  customerCode: customers.own.code,
  installment: "1/2",
  issuedAt: new Date("2026-11-01T03:00:00.000Z"),
  dueAt,
  paidAt: null,
};

export const receivables = {
  open: {
    ...baseReceivable,
    number: 9000,
    amountCents: 500_000,
    status: "OPEN",
    dueAt: new Date("2026-12-20T03:00:00.000Z"),
  },
  overdue: {
    ...baseReceivable,
    number: 9001,
    amountCents: 250_000,
    status: "OVERDUE",
  },
  paid: {
    ...baseReceivable,
    number: 9002,
    amountCents: 800_000,
    status: "PAID",
    paidAt: dueAt,
  },
  other: {
    ...baseReceivable,
    customerCode: customers.other.code,
    number: 9003,
    amountCents: 1_200_000,
    status: "OVERDUE",
  },
} as const;

export function customerTestEnvironment(
  databaseUrl = "postgresql://unused@localhost/unused",
): Environment {
  return {
    NODE_ENV: "test",
    SERVER_HOST: "0.0.0.0",
    SERVER_PORT: 3001,
    LOG_LEVEL: "silent",
    CORS_ORIGINS: "http://localhost:5173",
    DATABASE_URL: databaseUrl,
    ERP_BASE_URL: "https://erp.example.test",
    ERP_API_KEY: "customer-test-placeholder",
    TRUST_PROXY: 0,
    SYNC_INTERVAL_MINUTES: 60,
    SYNC_RETRY_MINUTES: 10,
    SYNC_ENABLED: false,
    AI_BUDGET_USD: 1,
    CHURN_PYTHON: "python3",
    corsOrigins: ["http://localhost:5173"],
  };
}
