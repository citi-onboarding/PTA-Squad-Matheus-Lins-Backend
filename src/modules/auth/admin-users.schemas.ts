import { Role } from "../../shared/database/generated/enums.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { problemResponse } from "../../shared/http/problem.schemas.js";
import { publicUserFields } from "./user-profile.schemas.js";

const editableFields = {
  name: z
    .string()
    .min(1)
    .refine((name) => name.trim().length > 0)
    .refine((name) => !name.includes("\u0000"), "Name must not contain U+0000.")
    .openapi({ description: "Nonblank name without U+0000." }),
  role: z.enum(Role),
  sellerCode: z.string().nullable(),
  password: z.string().min(8),
};

export const createAdminUserSchema = z
  .strictObject(
    {
      ...editableFields,
      sellerCode: editableFields.sellerCode.optional(),
      email: z
        .string()
        .trim()
        .toLowerCase()
        .pipe(z.email())
        .openapi({ format: "email" }),
    },
    { error: "Unsupported account fields." },
  )
  .openapi("CreateAdminUser");

export const updateAdminUserSchema = z
  .strictObject(editableFields, { error: "Unsupported account fields." })
  .partial()
  .refine(
    (body) => Object.keys(body).length > 0,
    "At least one field is required.",
  )
  .openapi("UpdateAdminUser", { minProperties: 1 });

export const adminUserParamsSchema = z.object({
  id: z.preprocess(
    (value) =>
      typeof value === "string" && /^[0-9]+$/.test(value)
        ? Number(value)
        : value,
    z.number().int().positive().max(2_147_483_647),
  ),
});

export const adminUserSchema = z
  .strictObject({
    ...publicUserFields,
    sellerCode: z.string().nullable(),
  })
  .openapi("PublicAdminUser");

export const adminUserListSchema = z
  .strictObject({ items: z.array(adminUserSchema) })
  .openapi("AdminUserList");

export type CreateAdminUser = z.infer<typeof createAdminUserSchema>;
export type UpdateAdminUser = z.infer<typeof updateAdminUserSchema>;

const adminUserAccess = {
  tags: ["users"],
  security: [{ bearerAuth: [] }],
};

const unauthorized = problemResponse(
  "Missing, invalid, expired, or revoked session",
);
const forbidden = problemResponse("Administrator access is required");
const internal = problemResponse("An unexpected error occurred");

openApiRegistry.registerPath({
  ...adminUserAccess,
  method: "get",
  path: "/users",
  summary: "List accounts as an administrator",
  responses: {
    200: {
      description: "Accounts ordered by name and ID",
      content: { "application/json": { schema: adminUserListSchema } },
    },
    401: unauthorized,
    403: forbidden,
    500: internal,
  },
});

openApiRegistry.registerPath({
  ...adminUserAccess,
  method: "post",
  path: "/users",
  summary: "Provision an account as an administrator",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createAdminUserSchema } },
    },
  },
  responses: {
    201: {
      description: "Account created",
      content: { "application/json": { schema: adminUserSchema } },
    },
    400: problemResponse(
      "Malformed JSON, invalid account fields, or incompatible role and portfolio",
    ),
    401: unauthorized,
    403: forbidden,
    409: problemResponse("The login email is already registered"),
    422: problemResponse("The seller code does not exist"),
    500: internal,
  },
});

openApiRegistry.registerPath({
  ...adminUserAccess,
  method: "patch",
  path: "/users/{id}",
  summary: "Partially update an account as an administrator",
  request: {
    params: adminUserParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: updateAdminUserSchema } },
    },
  },
  responses: {
    200: {
      description: "Updated account",
      content: { "application/json": { schema: adminUserSchema } },
    },
    400: problemResponse(
      "Malformed JSON, invalid ID, account fields, or replacement password",
    ),
    401: unauthorized,
    403: problemResponse(
      "Administrator access is required or self-demotion was refused",
    ),
    404: problemResponse("Account not found"),
    422: problemResponse("The seller code does not exist"),
    500: internal,
  },
});
