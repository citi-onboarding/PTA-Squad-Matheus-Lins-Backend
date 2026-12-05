import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import type { Role } from "../../shared/database/generated/enums.js";
import { lockUserRow } from "./auth.repository.js";
import type { AuthUser } from "./auth.repository.js";

type PublicAccount = Omit<AuthUser, "passwordHash">;

interface AccountChanges {
  name?: string;
  role: Role;
  sellerCode: string | null;
  passwordHash?: string;
}

interface UpdatePlan {
  changes: AccountChanges;
  revokedAt?: Date;
}

type SellerCodeExists = (code: string) => Promise<boolean>;

export interface AdminUsersRepository {
  list(): Promise<PublicAccount[]>;
  sellerCodeExists: SellerCodeExists;
  create(account: Omit<AuthUser, "id">): Promise<PublicAccount | null>;
  update(
    id: number,
    plan: (
      current: AuthUser,
      sellerCodeExists: SellerCodeExists,
    ) => Promise<UpdatePlan>,
  ): Promise<PublicAccount | null>;
}

const publicFields = {
  id: true,
  name: true,
  email: true,
  role: true,
  sellerCode: true,
} as const;

function sellerExists(client: Prisma.TransactionClient): SellerCodeExists {
  return async (sellerCode) =>
    (await client.customer.findFirst({
      where: { sellerCode },
      select: { id: true },
    })) !== null;
}

export function createPrismaAdminUsersRepository(
  database: Database,
): AdminUsersRepository {
  return {
    list: () =>
      database.user.findMany({
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: publicFields,
      }),
    sellerCodeExists: sellerExists(database),
    async create(data) {
      const duplicate = await database.user.findFirst({
        where: { email: { equals: data.email, mode: "insensitive" } },
        select: { id: true },
      });
      if (duplicate) return null;

      try {
        return await database.user.create({ data, select: publicFields });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
          return null;
        throw error;
      }
    },
    update: (id, plan) =>
      database.$transaction(
        async (tx) => {
          if (!(await lockUserRow(tx, id))) return null;
          const current = await tx.user.findUniqueOrThrow({
            where: { id },
            select: { ...publicFields, passwordHash: true },
          });
          const { changes, revokedAt } = await plan(current, sellerExists(tx));
          const updated = await tx.user.update({
            where: { id },
            data: changes,
            select: publicFields,
          });
          if (revokedAt) {
            await tx.session.updateMany({
              where: { userId: id, revokedAt: null },
              data: { revokedAt },
            });
          }
          return updated;
        },
        { isolationLevel: "ReadCommitted" },
      ),
  };
}
