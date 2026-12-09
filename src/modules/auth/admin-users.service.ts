import type { Role } from "../../shared/database/generated/enums.js";
import type { AdminUsersRepository } from "./admin-users.repository.js";
import type {
  AdminUserStatus,
  CreateAdminUser,
  UpdateAdminUser,
} from "./admin-users.schemas.js";
import { hashPassword, verifyPassword } from "./password.js";

type AccountRejection =
  "invalid" | "missing" | "duplicate" | "unknown-portfolio" | "own-account";

export class AdminUserError extends Error {
  constructor(
    public readonly reason: AccountRejection,
    detail: string,
  ) {
    super(detail);
  }
}

async function resolveSellerCode(
  role: Role,
  submitted: string | null | undefined,
  current: string | null,
  exists: AdminUsersRepository["sellerCodeExists"],
): Promise<string | null> {
  if (role !== "SELLER") {
    if (submitted !== undefined && submitted !== null)
      throw new AdminUserError(
        "invalid",
        "Only sellers can have a seller code.",
      );
    return null;
  }

  const code = submitted === undefined ? current : submitted;
  if (!code?.trim())
    throw new AdminUserError("invalid", "A seller code is required.");
  if (code.includes("\u0000") || !(await exists(code)))
    throw new AdminUserError(
      "unknown-portfolio",
      "The seller code does not exist.",
    );
  return code;
}

async function replacementPasswordHash(
  replacement: string | undefined,
  currentHash: string,
): Promise<string | undefined> {
  if (replacement === undefined) return undefined;
  if (await verifyPassword(replacement, currentHash))
    throw new AdminUserError(
      "invalid",
      "The replacement password must differ from the current password.",
    );
  return hashPassword(replacement);
}

export class AdminUsersService {
  constructor(
    private readonly repository: AdminUsersRepository,
    private readonly now: () => Date,
  ) {}

  list(status: AdminUserStatus) {
    return this.repository.list(status);
  }

  async create({ name, email, role, sellerCode, password }: CreateAdminUser) {
    const code = await resolveSellerCode(
      role,
      sellerCode,
      null,
      this.repository.sellerCodeExists,
    );
    const account = await this.repository.create({
      name,
      email,
      role,
      sellerCode: code,
      passwordHash: await hashPassword(password),
    });
    if (!account)
      throw new AdminUserError(
        "duplicate",
        "The login email is already registered.",
      );
    return account;
  }

  async update(administratorId: number, id: number, input: UpdateAdminUser) {
    const account = await this.repository.updateUnderLock(
      id,
      async ({ current, sellerCodeExists, emailInUse }) => {
        const role = input.role ?? current.role;
        const active = input.active ?? current.active;
        if (administratorId === id && role !== "ADMIN")
          throw new AdminUserError(
            "own-account",
            "An administrator cannot remove their own ADMIN role.",
          );
        if (administratorId === id && !active)
          throw new AdminUserError(
            "own-account",
            "An administrator cannot deactivate their own account.",
          );
        const email = input.email ?? current.email;
        if (email !== current.email && (await emailInUse(email, id)))
          throw new AdminUserError(
            "duplicate",
            "The login email is already registered.",
          );

        const sellerCode = await resolveSellerCode(
          role,
          input.sellerCode,
          current.sellerCode,
          sellerCodeExists,
        );
        const passwordHash = await replacementPasswordHash(
          input.password,
          current.passwordHash,
        );

        // A new login email or a deactivation also ends the sessions (task #28).
        const revoke =
          role !== current.role ||
          sellerCode !== current.sellerCode ||
          email !== current.email ||
          (current.active && !active) ||
          passwordHash !== undefined;
        return {
          changes: {
            ...(input.name === undefined ? {} : { name: input.name }),
            email,
            role,
            sellerCode,
            active,
            ...(passwordHash === undefined ? {} : { passwordHash }),
          },
          ...(revoke ? { revokedAt: this.now() } : {}),
        };
      },
    );
    if (account === "duplicate")
      throw new AdminUserError(
        "duplicate",
        "The login email is already registered.",
      );
    if (!account)
      throw new AdminUserError("missing", "The user account was not found.");
    return account;
  }
}
