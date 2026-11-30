import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";

export const productSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional().openapi({
    description:
      "Part of the product code or description, any letter case; accents are compared as written. Without it, every active product is returned.",
    example: "cabo",
  }),
});

export type ProductSearchQuery = z.infer<typeof productSearchQuerySchema>;

export const catalogProductSchema = z
  .object({
    code: z.string(),
    description: z.string(),
    unit: z.string(),
    listPriceCents: z.number().int().openapi({
      description: "ERP list price in integer cents, as last synchronized.",
    }),
  })
  .openapi("CatalogProduct");

export const productSearchResultSchema = z
  .object({ items: z.array(catalogProductSchema) })
  .openapi("ProductSearchResult");

openApiRegistry.registerPath({
  method: "get",
  path: "/products",
  tags: ["products"],
  summary: "Search active products",
  description:
    "Active products, all of them without `q` or those whose code or description contains `q`, ordered by description and then code (US-005, RN-04). Any signed-in role.",
  security: [{ bearerAuth: [] }],
  request: { query: productSearchQuerySchema },
  responses: {
    200: {
      description: "Matching active products",
      content: { "application/json": { schema: productSearchResultSchema } },
    },
    400: {
      description: "`q` is present but blank, or longer than 100 characters",
    },
    401: { description: "Missing, unknown, revoked, or expired token" },
  },
});
