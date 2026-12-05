import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type { Role } from "../../shared/database/generated/enums.js";

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  sellerCode: string | null;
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

type SessionUser = Pick<AuthUser, "id" | "name" | "email" | "role">;

export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUser | null>;
  findUserById(id: number): Promise<AuthUser | null>;
  /** Null means stale credentials, and void supports adapters with no profile projection. */
  createSession(
    session: NewSession,
  ): Promise<SessionUser | null> | Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  touchSession(sessionId: number, now: Date): Promise<void>;
  revokeSession(tokenHash: string, now: Date): Promise<void>;
}

const userFields = {
  id: true,
  name: true,
  email: true,
  role: true,
  sellerCode: true,
  passwordHash: true,
} as const;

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
    findUserByEmail: (email) =>
      database.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: userFields,
      }),
    findUserById: (id) =>
      database.user.findUnique({ where: { id }, select: userFields }),
    createSession: ({ userId, tokenHash, verifiedPasswordHash, now }) =>
      database.$transaction(
        async (tx) => {
          if (!(await lockUserRow(tx, userId))) return null;
          const user = await tx.user.findUniqueOrThrow({
            where: { id: userId },
            select: userFields,
          });
          if (user.passwordHash !== verifiedPasswordHash) return null;
          await tx.session.create({
            data: { userId, tokenHash, createdAt: now, lastSeenAt: now },
          });
          const { id, name, email, role } = user;
          return { id, name, email, role };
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
          user: { select: userFields },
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
