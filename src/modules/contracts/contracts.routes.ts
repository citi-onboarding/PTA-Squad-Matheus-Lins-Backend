import { Router } from "express";
import type { ErrorRequestHandler, RequestHandler } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import {
  contractIdParamsSchema,
  contractListQuerySchema,
  contractListSchema,
  contractSchema,
  createContractBodySchema,
} from "./contracts.schemas.js";
import { ContractRuleError } from "./contracts.service.js";
import type {
  ContractErrorCode,
  ContractService,
  ContractView,
} from "./contracts.service.js";

const problems: Record<ContractErrorCode, [number, string]> = {
  DUPLICATE_NUMBER: [409, "Conflict"],
  UNKNOWN_CUSTOMER: [404, "Not Found"],
  NOT_FOUND: [404, "Not Found"],
};

/** Maps a broken contract rule to its HTTP problem; other errors pass on. */
const ruleProblems: ErrorRequestHandler = (
  error,
  _request,
  _response,
  next,
) => {
  if (!(error instanceof ContractRuleError)) {
    next(error);
    return;
  }
  const [status, title] = problems[error.code];
  next(new HttpProblem(status, title, error.message));
};

function validatedResponse<T>(schema: ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error("Invalid contract response.");
  return result.data;
}

function serialized(contract: ContractView) {
  return { ...contract, createdAt: contract.createdAt.toISOString() };
}

/** F21 / US-021: supply contracts, for the manager only (RN-08). */
export function createContractsRouter({
  service,
  requireAuth,
  now,
}: {
  service: ContractService;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use(requireAuth, requireRole("MANAGER"));

  router.post("/", async (request, response) => {
    const user = request.user;
    if (!user) throw unauthorized();
    const fields = createContractBodySchema.parse(request.body);
    const contract = await service.create(fields, user.id, now());
    response
      .status(201)
      .json(validatedResponse(contractSchema, serialized(contract)));
  });

  router.get("/", async (request, response) => {
    const filter = contractListQuerySchema.parse(request.query);
    const items = await service.list(filter, now());
    response.json(
      validatedResponse(contractListSchema, { items: items.map(serialized) }),
    );
  });

  router.get("/:id", async (request, response) => {
    const { id } = contractIdParamsSchema.parse(request.params);
    const contract = await service.get(id, now());
    response.json(validatedResponse(contractSchema, serialized(contract)));
  });

  router.use((_request, _response, next) => {
    next(new HttpProblem(404, "Not Found", "The route was not found."));
  });
  router.use(ruleProblems);
  return router;
}
