import { Router } from "express";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  adminUserListSchema,
  adminUserParamsSchema,
  adminUserSchema,
  createAdminUserSchema,
  updateAdminUserSchema,
} from "./admin-users.schemas.js";
import { AdminUserError } from "./admin-users.service.js";
import type { AdminUsersService } from "./admin-users.service.js";

const accountProblems = {
  invalid: [400, "Bad Request"],
  forbidden: [403, "Forbidden"],
  missing: [404, "Not Found"],
  duplicate: [409, "Conflict"],
  "unknown-portfolio": [422, "Unprocessable Entity"],
} as const;

const mapAccountError: ErrorRequestHandler = (
  error,
  _request,
  _response,
  next,
) => {
  if (error instanceof AdminUserError) {
    const [status, title] = accountProblems[error.reason];
    next(new HttpProblem(status, title, error.message));
    return;
  }
  next(error);
};

function publicResponse<T>(schema: ZodType<T>, value: unknown): T {
  const validated = schema.safeParse(value);
  if (!validated.success)
    throw new Error("Invalid administrative account response.");
  return validated.data;
}

export function createAdminUsersRouter(
  service: AdminUsersService,
  requireAuth: RequestHandler,
): Router {
  const router = Router();
  router.use(requireAuth, requireRole("ADMIN"));

  router.get("/", async (_request, response) => {
    response.json(
      publicResponse(adminUserListSchema, { items: await service.list() }),
    );
  });
  router.post("/", async (request, response) => {
    const created = await service.create(
      createAdminUserSchema.parse(request.body),
    );
    response.status(201).json(publicResponse(adminUserSchema, created));
  });
  router.patch("/:id", async (request, response) => {
    if (!request.user) throw unauthorized();
    const { id } = adminUserParamsSchema.parse(request.params);
    const updated = await service.update(
      request.user.id,
      id,
      updateAdminUserSchema.parse(request.body),
    );
    response.json(publicResponse(adminUserSchema, updated));
  });

  router.use(mapAccountError);
  return router;
}
