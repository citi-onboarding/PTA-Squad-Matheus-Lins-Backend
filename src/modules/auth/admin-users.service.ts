import type { Role } from "../../shared/database/generated/enums.js";
import type { AdminUsersRepository } from "./admin-users.repository.js";
import type {
  CreateAdminUser,
  UpdateAdminUser,
} from "./admin-users.schemas.js";
import { hashPassword, verifyPassword } from "./password.js";

type AccountRejection =
  "invalid" | "forbidden" | "missing" | "duplicate" | "unknown-portfolio";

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
  if (!(await exists(code)))
    throw new AdminUserError(
      "unknown-portfolio",
      "The seller code does not exist.",
    );
  return code;
}

export class AdminUsersService {
  constructor(
    private readonly repository: AdminUsersRepository,
    private readonly now: () => Date,
  ) {}

  list() {
    return this.repository.list();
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
    const account = await this.repository.update(
      id,
      async (current, exists) => {
        const role = input.role ?? current.role;
        if (administratorId === id && role !== "ADMIN")
          throw new AdminUserError(
            "forbidden",
            "An administrator cannot remove their own ADMIN role.",
          );

        const sellerCode = await resolveSellerCode(
          role,
          input.sellerCode,
          current.sellerCode,
          exists,
        );
        const password = input.password;
        if (
          password !== undefined &&
          (await verifyPassword(password, current.passwordHash))
        )
          throw new AdminUserError(
            "invalid",
            "The replacement password must differ from the current password.",
          );

        const revoke =
          role !== current.role ||
          sellerCode !== current.sellerCode ||
          password !== undefined;
        return {
          changes: {
            ...(input.name === undefined ? {} : { name: input.name }),
            role,
            sellerCode,
            ...(password === undefined
              ? {}
              : { passwordHash: await hashPassword(password) }),
          },
          ...(revoke ? { revokedAt: this.now() } : {}),
        };
      },
    );
    if (!account)
      throw new AdminUserError("missing", "The user account was not found.");
    return account;
  }
}
