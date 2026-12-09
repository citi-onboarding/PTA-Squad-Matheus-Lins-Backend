import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import {
  adminUserSelect,
  publicUserSelect,
  toPublicUser,
} from "./user-projection.js";
import type { PublicAdminUser, PublicUser } from "./user-projection.js";

/**
 * The one rule for a usable account (task #28): a deactivated account can
 * neither sign in nor authenticate a session, in the portal or the app.
 */
export function canSignIn(account: { active: boolean }): boolean {
  return account.active;
}

export interface AuthUser extends PublicAdminUser {
  passwordHash: string;
}

export interface StoredSession {
  id: number;
  lastSeenAt: Date;
  revokedAt: Date | null;
  user: AuthUser;
}

export interface NewSession {
  userId: number;
  tokenHash: string;
  verifiedPasswordHash: string;
  now: Date;
}

export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUser | null>;
  findUserById(id: number): Promise<PublicUser | null>;
  /** Null means stale credentials, and void supports adapters with no profile projection. */
  createSession(
    session: NewSession,
  ): Promise<PublicUser | null> | Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  touchSession(sessionId: number, now: Date): Promise<void>;
  revokeSession(tokenHash: string, now: Date): Promise<void>;
}

const credentialSelect = {
  ...publicUserSelect,
  passwordHash: true,
  active: true,
} as const;
const authUserSelect = { ...adminUserSelect, passwordHash: true } as const;

export function usersMatchingNormalizedEmail(email: string): Prisma.Sql {
  return Prisma.sql`
    FROM "User"
    WHERE LOWER(email) = ${email}
  `;
}

/** Serialize administrative updates and session issuance for the same user. */
export async function lockUserRow(
  tx: Prisma.TransactionClient,
  userId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE
  `;
  return rows.length > 0;
}

export function createPrismaAuthRepository(database: Database) {
  return {
    async findUserByEmail(email) {
      const [user] = await database.$queryRaw<AuthUser[]>`
        SELECT id, name, email, role, "sellerCode", active, "passwordHash"
        ${usersMatchingNormalizedEmail(email)}
        LIMIT 1
      `;
      return user ?? null;
    },
    findUserById: (id) =>
      database.user.findUnique({ where: { id }, select: publicUserSelect }),
    createSession: ({ userId, tokenHash, verifiedPasswordHash, now }) =>
      database.$transaction(
        async (tx) => {
          if (!(await lockUserRow(tx, userId))) return null;
          const user = await tx.user.findUniqueOrThrow({
            where: { id: userId },
            select: credentialSelect,
          });
          // Under the lock: a deactivation committed meanwhile wins (task #28).
          if (user.passwordHash !== verifiedPasswordHash || !canSignIn(user))
            return null;
          await tx.session.create({
            data: { userId, tokenHash, createdAt: now, lastSeenAt: now },
          });
          return toPublicUser(user);
        },
        { isolationLevel: "ReadCommitted" },
      ),
    findSessionByTokenHash: (tokenHash) =>
      database.session.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          lastSeenAt: true,
          revokedAt: true,
          user: { select: authUserSelect },
        },
      }),
    async touchSession(sessionId, now) {
      await database.session.update({
        where: { id: sessionId },
        data: { lastSeenAt: now },
      });
    },
    async revokeSession(tokenHash, now) {
      await database.session.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: now },
      });
    },
  } satisfies AuthRepository;
}
