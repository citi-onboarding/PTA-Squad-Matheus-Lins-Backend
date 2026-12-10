import { Router } from "express";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  contractNoticeListSchema,
  contractNoticeParamsSchema,
  handleNoticeBodySchema,
  noticeHandledSchema,
} from "./contract-notices.schemas.js";
import { NoticeRuleError } from "./contract-notices.service.js";
import type {
  ContractNoticeService,
  NoticeErrorCode,
} from "./contract-notices.service.js";

const problems: Record<NoticeErrorCode, [number, string]> = {
  NOT_FOUND: [404, "Not Found"],
  NOT_IN_QUEUE: [409, "Conflict"],
  ALREADY_HANDLED: [409, "Conflict"],
};

/** Maps a broken notice rule to its HTTP problem; other errors pass on. */
const ruleProblems: ErrorRequestHandler = (
  error,
  _request,
  _response,
  next,
) => {
  if (!(error instanceof NoticeRuleError)) {
    next(error);
    return;
  }
  const [status, title] = problems[error.code];
  next(new HttpProblem(status, title, error.message));
};

function validatedResponse<T>(schema: ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error("Invalid contract notice response.");
  return result.data;
}

/** F22 / US-022: the contract notice queue and its handling, for the manager only (RN-08). */
export function createContractNoticesRouter({
  service,
  requireAuth,
  now,
}: {
  service: ContractNoticeService;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use(requireAuth, requireRole("MANAGER"));

  router.get("/", async (_request, response) => {
    const items = await service.queue(now());
    response.json(validatedResponse(contractNoticeListSchema, { items }));
  });

  router.post("/:contractId/handled", async (request, response) => {
    const user = request.user;
    if (!user) throw unauthorized();
    const { contractId } = contractNoticeParamsSchema.parse(request.params);
    const { note } = handleNoticeBodySchema.parse(request.body ?? {});
    const handled = await service.handle(contractId, user.id, note, now());
    response.status(201).json(
      validatedResponse(noticeHandledSchema, {
        handledBy: handled.handledBy,
        handledAt: handled.handledAt.toISOString(),
      }),
    );
  });

  router.use((_request, _response, next) => {
    next(new HttpProblem(404, "Not Found", "The route was not found."));
  });
  router.use(ruleProblems);
  return router;
}
