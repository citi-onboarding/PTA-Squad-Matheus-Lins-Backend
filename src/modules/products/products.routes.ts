import { Router } from "express";
import type { RequestHandler } from "express";

import { validate } from "../../shared/http/validate.js";
import type { ProductRepository } from "./products.repository.js";
import {
  productSearchQuerySchema,
  productSearchResultSchema,
} from "./products.schemas.js";
import type { ProductSearchQuery } from "./products.schemas.js";

export interface ProductsRouterDependencies {
  repository: ProductRepository;
  requireAuth: RequestHandler;
}

export function createProductsRouter({
  repository,
  requireAuth,
}: ProductsRouterDependencies): Router {
  const router = Router();

  router.get(
    "/",
    requireAuth,
    validate({ query: productSearchQuerySchema }),
    async (request, response) => {
      // `validate` has already replaced the query with the parsed value.
      const { q } = request.query as ProductSearchQuery;
      const items = await repository.searchActive(q);
      response.json(productSearchResultSchema.parse({ items }));
    },
  );

  return router;
}
