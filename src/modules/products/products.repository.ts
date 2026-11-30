import type { Database } from "../../shared/database/create-database.js";

/** What the catalog shows of a product. */
export interface CatalogProduct {
  code: string;
  description: string;
  unit: string;
  listPriceCents: number;
}

export interface ProductRepository {
  /**
   * Every active product, or, with `term`, the active products whose code or
   * description contains it in any letter case.
   */
  searchActive(term?: string): Promise<CatalogProduct[]>;
}

export class PrismaProductRepository implements ProductRepository {
  constructor(private readonly database: Database) {}

  searchActive(term?: string): Promise<CatalogProduct[]> {
    return this.database.product.findMany({
      where: { active: true, ...(term === undefined ? {} : matching(term)) },
      orderBy: [{ description: "asc" }, { code: "asc" }],
      select: {
        code: true,
        description: true,
        unit: true,
        listPriceCents: true,
      },
    });
  }
}

/** Code or description contains `term`, any letter case. */
function matching(term: string) {
  // Prisma sends `contains` to ILIKE as is, so `%`, `_`, and the escape
  // character itself must be escaped to match literally.
  const literal = term.replace(/[\\%_]/g, "\\$&");
  const contains = { contains: literal, mode: "insensitive" as const };
  return { OR: [{ code: contains }, { description: contains }] };
}
