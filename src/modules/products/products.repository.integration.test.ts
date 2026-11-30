import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import { PrismaProductRepository } from "./products.repository.js";

let postgres: TestPostgres | undefined;
let database: Database | undefined;

function repository(): PrismaProductRepository {
  if (!database)
    throw new Error("The integration database was not initialized");
  return new PrismaProductRepository(database);
}

async function codesFor(term: string): Promise<string[]> {
  const products = await repository().searchActive(term);
  return products.map(({ code }) => code);
}

/** Byte order, like the `postgres:17-alpine` default collation used here. */
function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

const catalog = [
  { code: "P-CAB-01", description: "Cabo flexível 2,5mm", active: true },
  { code: "P-CAB-02", description: "CABO PP 3x1,5", active: true },
  { code: "P-CAB-03", description: "Cabo antigo", active: false },
  { code: "P-FIT-01", description: "Fita isolante elétrica", active: true },
  { code: "P-PCT-01", description: "Desconto 50% demo", active: true },
  { code: "P-UND-01", description: "Fio_terra 4mm", active: true },
  { code: "P-BSL-01", description: "Adaptador 1\\2", active: true },
  { code: "P-DIS-01", description: "Disjuntor 20A", active: true },
  { code: "P-TOM-00", description: "Tomada 20A", active: true },
  { code: "P-TOM-02", description: "Tomada 10A", active: true },
  { code: "P-TOM-01", description: "Tomada 10A", active: true },
];

beforeAll(async () => {
  postgres = await startPostgres(
    "products_test",
    process.env.PRODUCTS_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  await database.product.createMany({
    data: catalog.map((product) => ({
      ...product,
      category: "Electrical",
      unit: "UN",
      listPriceCents: 1_990,
      erpUpdatedAt: new Date("2026-11-10T09:00:00-03:00"),
    })),
  });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F05 / US-005 product search against PostgreSQL", () => {
  it("lists every active product, by description then code, without a term", async () => {
    const products = await repository().searchActive();

    expect(products.map(({ code }) => code)).toEqual(
      catalog
        .filter(({ active }) => active)
        .sort(
          (a, b) =>
            compare(a.description, b.description) || compare(a.code, b.code),
        )
        .map(({ code }) => code),
    );
  });

  it("returns only active products (RN-04)", async () => {
    expect((await codesFor("cabo")).sort()).toEqual(["P-CAB-01", "P-CAB-02"]);
  });

  it("matches part of the description in any letter case", async () => {
    expect(await codesFor("cabo pp")).toEqual(["P-CAB-02"]);
    expect(await codesFor("CABO FLEX")).toEqual(["P-CAB-01"]);
  });

  it("matches part of the code in any letter case", async () => {
    expect((await codesFor("p-cab-0")).sort()).toEqual([
      "P-CAB-01",
      "P-CAB-02",
    ]);
  });

  it("compares accents as written", async () => {
    expect(await codesFor("elétrica")).toEqual(["P-FIT-01"]);
    expect(await codesFor("eletrica")).toEqual([]);
  });

  it("treats %, _, and backslash as literal characters", async () => {
    expect(await codesFor("%")).toEqual(["P-PCT-01"]);
    expect(await codesFor("_")).toEqual(["P-UND-01"]);
    expect(await codesFor("\\")).toEqual(["P-BSL-01"]);
  });

  it("orders by description, then code", async () => {
    expect(await codesFor("tomada")).toEqual([
      "P-TOM-01",
      "P-TOM-02",
      "P-TOM-00",
    ]);
  });

  it("returns only the catalog fields", async () => {
    expect(await repository().searchActive("disjuntor")).toEqual([
      {
        code: "P-DIS-01",
        description: "Disjuntor 20A",
        unit: "UN",
        listPriceCents: 1_990,
      },
    ]);
  });
});
