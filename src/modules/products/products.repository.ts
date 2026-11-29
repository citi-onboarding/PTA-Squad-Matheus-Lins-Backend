import type { Database } from "../../shared/database/create-database.js";

/** What the catalog shows of a product. */
export interface CatalogProduct {
  code: string;
  description: string;
  unit: string;
  listPriceCents: number;
}

export interface ProductRepository {
  /** Active products whose code or description contains `term`, any letter case. */
  searchActive(term: string): Promise<CatalogProduct[]>;
}

export class PrismaProductRepository implements ProductRepository {
  constructor(private readonly database: Database) {}

  searchActive(term: string): Promise<CatalogProduct[]> {
    // Prisma sends `contains` to ILIKE as is, so `%`, `_`, and the escape
    // character itself must be escaped to match literally.
    const literal = term.replace(/[\\%_]/g, "\\$&");
    const contains = { contains: literal, mode: "insensitive" as const };
    return this.database.product.findMany({
      where: {
        active: true,
        OR: [{ code: contains }, { description: contains }],
      },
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
