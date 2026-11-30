import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import type { Role } from "../../shared/database/generated/enums.js";
import { problemHandler } from "../../shared/http/problem.js";
import { requireAuth } from "../../shared/http/require-auth.js";
import type {
  CatalogProduct,
  ProductRepository,
} from "./products.repository.js";
import { createProductsRouter } from "./products.routes.js";

const TOKENS: Record<string, Role> = {
  "seller-token": "SELLER",
  "manager-token": "MANAGER",
  "finance-token": "FINANCE",
  "admin-token": "ADMIN",
};

/** Returns its products for any term and records the terms it received. */
class InMemoryProductRepository implements ProductRepository {
  readonly terms: (string | undefined)[] = [];

  constructor(private readonly products: CatalogProduct[] = []) {}

  searchActive(term?: string): Promise<CatalogProduct[]> {
    this.terms.push(term);
    return Promise.resolve(this.products);
  }
}

const cable: CatalogProduct = {
  code: "P-CAB-01",
  description: "Cabo flexível 2,5mm",
  unit: "RL",
  listPriceCents: 18_990,
};

function setup(products: CatalogProduct[] = [cable]) {
  const repository = new InMemoryProductRepository(products);
  const app = express();
  app.use(
    "/products",
    createProductsRouter({
      repository,
      requireAuth: requireAuth((token) => {
        const role = TOKENS[token];
        return Promise.resolve(role ? { id: 1, role, sellerCode: null } : null);
      }),
    }),
  );
  app.use(problemHandler);
  return { app, repository };
}

function search(app: express.Express, query: string) {
  return request(app)
    .get(`/products${query}`)
    .set("Authorization", "Bearer seller-token");
}

describe("F05 / US-005 GET /products", () => {
  it("responds 401 without a token and never searches", async () => {
    const { app, repository } = setup();

    const response = await request(app).get("/products?q=cabo").expect(401);

    expect(response.type).toBe("application/problem+json");
    expect(repository.terms).toEqual([]);
  });

  it("responds 401 with a token that matches no session", async () => {
    const { app } = setup();

    await request(app)
      .get("/products?q=cabo")
      .set("Authorization", "Bearer unknown-token")
      .expect(401);
  });

  it.each(Object.entries(TOKENS))(
    "responds 200 to a signed-in user (%s, %s)",
    async (token) => {
      const { app } = setup();

      await request(app)
        .get("/products?q=cabo")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
    },
  );

  it("lists every active product without q", async () => {
    const { app, repository } = setup();

    const response = await search(app, "").expect(200);

    expect(repository.terms).toEqual([undefined]);
    expect(response.body).toEqual({ items: [cable] });
  });

  it.each([
    ["with an empty q", "?q="],
    ["with a q of only spaces", "?q=%20%20%20"],
    ["with a q of 101 characters", `?q=${"a".repeat(101)}`],
  ])("responds 400 %s and never searches", async (_case, query) => {
    const { app, repository } = setup();

    const response = await search(app, query).expect(400);

    expect(response.type).toBe("application/problem+json");
    expect(repository.terms).toEqual([]);
  });

  it("accepts a q of 100 characters", async () => {
    const { app } = setup();

    await search(app, `?q=${"a".repeat(100)}`).expect(200);
  });

  it("searches with the trimmed term", async () => {
    const { app, repository } = setup();

    await search(app, "?q=%20%20cabo%20").expect(200);

    expect(repository.terms).toEqual(["cabo"]);
  });

  it("returns the products with exactly the catalog fields", async () => {
    const withExtraField = { ...cable, active: true, category: "Cabos" };
    const { app } = setup([withExtraField]);

    const response = await search(app, "?q=cabo").expect(200);

    expect(response.body).toEqual({
      items: [
        {
          code: "P-CAB-01",
          description: "Cabo flexível 2,5mm",
          unit: "RL",
          listPriceCents: 18_990,
        },
      ],
    });
  });

  it("returns an empty list when nothing matches", async () => {
    const { app } = setup([]);

    const response = await search(app, "?q=nothing").expect(200);

    expect(response.body).toEqual({ items: [] });
  });
});
