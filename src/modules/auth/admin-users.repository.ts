import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import type { Role } from "../../shared/database/generated/enums.js";
import {
  lockUserRow,
  usersMatchingNormalizedEmail,
} from "./auth.repository.js";
import type { AuthUser } from "./auth.repository.js";

import type { AdminUserStatus } from "./admin-users.schemas.js";
import { adminUserSelect } from "./user-projection.js";
import type { PublicAdminUser } from "./user-projection.js";

interface AccountChanges {
  name?: string;
  email: string;
  role: Role;
  sellerCode: string | null;
  active: boolean;
  passwordHash?: string;
}

interface UpdatePlan {
  changes: AccountChanges;
  revokedAt?: Date;
}

type SellerCodeExists = (code: string) => Promise<boolean>;
/** Whether another account already signs in with this normalized email. */
type EmailInUse = (email: string, exceptId: number) => Promise<boolean>;

export interface AdminUsersRepository {
  list(status: AdminUserStatus): Promise<PublicAdminUser[]>;
  sellerCodeExists: SellerCodeExists;
  create(
    account: Omit<AuthUser, "id" | "active">,
  ): Promise<PublicAdminUser | null>;
  /** Evaluate current state and apply the plan while holding the user lock. */
  updateUnderLock(
    id: number,
    planUpdate: (context: {
      current: AuthUser;
      sellerCodeExists: SellerCodeExists;
      emailInUse: EmailInUse;
    }) => Promise<UpdatePlan>,
  ): Promise<PublicAdminUser | "duplicate" | null>;
}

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
    list: (status) =>
      database.user.findMany({
        ...(status !== "all" && { where: { active: status === "active" } }),
        orderBy: [{ active: "desc" }, { name: "asc" }, { id: "asc" }],
        select: adminUserSelect,
      }),
    sellerCodeExists: sellerExists(database),
    async create(data) {
      const [{ duplicate }] = await database.$queryRaw<
        [{ duplicate: boolean }]
      >`
        SELECT EXISTS (SELECT 1 ${usersMatchingNormalizedEmail(data.email)}) AS duplicate
      `;
      if (duplicate) return null;

      try {
        return await database.user.create({ data, select: adminUserSelect });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
          return null;
        throw error;
      }
    },
    updateUnderLock: (id, planUpdate) =>
      database.$transaction(
        async (tx) => {
          if (!(await lockUserRow(tx, id))) return null;
          const current = await tx.user.findUniqueOrThrow({
            where: { id },
            select: { ...adminUserSelect, passwordHash: true },
          });
          const { changes, revokedAt } = await planUpdate({
            current,
            sellerCodeExists: sellerExists(tx),
            emailInUse: async (email, exceptId) => {
              const [{ taken }] = await tx.$queryRaw<[{ taken: boolean }]>`
                SELECT EXISTS (
                  SELECT 1 ${usersMatchingNormalizedEmail(email)} AND id <> ${exceptId}
                ) AS taken
              `;
              return taken;
            },
          });
          let updated: PublicAdminUser;
          try {
            updated = await tx.user.update({
              where: { id },
              data: changes,
              select: adminUserSelect,
            });
          } catch (error) {
            // A concurrent change took the same email first.
            if (
              error instanceof Prisma.PrismaClientKnownRequestError &&
              error.code === "P2002"
            )
              return "duplicate";
            throw error;
          }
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
