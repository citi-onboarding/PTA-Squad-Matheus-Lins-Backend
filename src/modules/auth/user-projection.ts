import type { Prisma } from "../../shared/database/generated/client.js";

export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
} as const satisfies Prisma.UserSelect;

export const adminUserSelect = {
  ...publicUserSelect,
  sellerCode: true,
  active: true,
} as const satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{
  select: typeof publicUserSelect;
}>;

export type PublicAdminUser = Prisma.UserGetPayload<{
  select: typeof adminUserSelect;
}>;

export function toPublicUser({
  id,
  name,
  email,
  role,
}: PublicUser): PublicUser {
  return { id, name, email, role };
}
