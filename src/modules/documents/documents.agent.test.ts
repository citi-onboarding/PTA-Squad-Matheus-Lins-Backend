import { describe, expect, it } from "vitest";

import { createTriageTools } from "./documents.agent.js";
import type { TriageQueries } from "./documents.agent.js";

function queriesSpy() {
  const calls: unknown[][] = [];
  const queries: TriageQueries = {
    queryCustomers: (...args) => {
      calls.push(["customers", ...args]);
      return Promise.resolve([{ code: "CLI-E2E-A" }]);
    },
    queryReceivables: (...args) => {
      calls.push(["receivables", ...args]);
      return Promise.resolve([]);
    },
    queryProducts: (...args) => {
      calls.push(["products", ...args]);
      return Promise.resolve([]);
    },
    queryContracts: (...args) => {
      calls.push(["contracts", ...args]);
      return Promise.resolve([{ number: "CF-2026-010" }]);
    },
  };
  return { queries, calls };
}

function tool(name: string, portfolio: string | null = "V01") {
  const spy = queriesSpy();
  const found = createTriageTools(spy.queries, portfolio).find(
    (candidate) => candidate.name === name,
  );
  if (!found) throw new Error(`Tool ${name} is not in the registry`);
  return { tool: found, calls: spy.calls };
}

describe("F23 / RN-19 the triage tool registry", () => {
  it("offers exactly the RN-19 tools", () => {
    const names = createTriageTools(queriesSpy().queries, null).map(
      (candidate) => candidate.name,
    );

    expect(names).toEqual([
      "query_customers",
      "query_receivables",
      "query_products",
      "query_contracts",
      "propose_order_draft",
      "propose_contract",
      "suggest_forward",
    ]);
  });

  it("scopes customer and receivable queries to the uploader's portfolio (RN-08)", async () => {
    const customers = tool("query_customers", "V01");
    const receivables = tool("query_receivables", null);

    await customers.tool.run({ search: "agreste" });
    await receivables.tool.run({ customerCode: "CLI-E2E-B" });

    expect(customers.calls).toEqual([["customers", "V01", "agreste"]]);
    expect(receivables.calls).toEqual([["receivables", null, "CLI-E2E-B"]]);
  });

  it("reads the stored contracts of a customer in the uploader's portfolio (RN-08)", async () => {
    const contracts = tool("query_contracts", "V01");

    await expect(
      contracts.tool.run({ customerCode: "CLI-E2E-A" }),
    ).resolves.toEqual([{ number: "CF-2026-010" }]);
    expect(contracts.calls).toEqual([["contracts", "V01", "CLI-E2E-A"]]);
  });

  it.each([
    ["propose_order_draft", { customerCode: "CLI-E2E-A", details: "10 RL" }],
    ["propose_contract", { customerCode: null, details: "CF-2026-010" }],
    ["suggest_forward", { to: "FINANCE", reason: "Boleto" }],
  ])("%s records the proposal and changes no data", async (name, input) => {
    const proposal = tool(name);

    await expect(proposal.tool.run(input)).resolves.toEqual({
      recorded: true,
    });
    expect(proposal.calls).toEqual([]);
  });
});
