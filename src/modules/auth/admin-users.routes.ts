import { Router } from "express";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  adminUserListQuerySchema,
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
  missing: [404, "Not Found"],
  duplicate: [409, "Conflict"],
  "unknown-portfolio": [422, "Unprocessable Entity"],
  "own-account": [422, "Unprocessable Entity"],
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
  parseJson: RequestHandler,
  limitRequests: RequestHandler,
): Router {
  const router = Router();
  const adminAccess = Router().use(
    limitRequests,
    requireAuth,
    requireRole("ADMIN"),
  );
  const parseBeforeAdminAccess = Router().use(parseJson, adminAccess);

  const parseAccountJson: RequestHandler = (request, response, next) => {
    parseJson(request, response, (error: unknown) => {
      if (
        error instanceof SyntaxError &&
        "type" in error &&
        error.type === "entity.parse.failed" &&
        "status" in error &&
        error.status === 400
      ) {
        next(new HttpProblem(400, "Bad Request", "Malformed JSON body."));
        return;
      }
      next(error);
    });
  };

  router.post("/", adminAccess, parseAccountJson, async (request, response) => {
    const created = await service.create(
      createAdminUserSchema.parse(request.body),
    );
    response.status(201).json(publicResponse(adminUserSchema, created));
  });
  router.patch(
    "/:id",
    adminAccess,
    parseAccountJson,
    async (request, response) => {
      if (!request.user) throw unauthorized();
      const { id } = adminUserParamsSchema.parse(request.params);
      const updated = await service.update(
        request.user.id,
        id,
        updateAdminUserSchema.parse(request.body),
      );
      response.json(publicResponse(adminUserSchema, updated));
    },
  );

  const authorizeInvalidPath: ErrorRequestHandler = (
    error: unknown,
    request,
    response,
    next,
  ) => {
    // Express decodes path parameters while matching, before route middleware.
    if (error instanceof URIError && !request.route) {
      const access =
        request.method === "PATCH" ? adminAccess : parseBeforeAdminAccess;
      access(request, response, (accessError: unknown) => {
        next(accessError ?? error);
      });
      return;
    }
    next(error);
  };
  router.use(authorizeInvalidPath);

  router.use(parseBeforeAdminAccess);
  router.get("/", async (request, response) => {
    const { status } = adminUserListQuerySchema.parse(request.query);
    response.json(
      publicResponse(adminUserListSchema, {
        items: await service.list(status),
      }),
    );
  });

  router.use(mapAccountError);
  return router;
}
