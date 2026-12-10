import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { NOTICE_QUEUE_STATUSES } from "./contract-notices.service.js";
import {
  INT_MAX,
  calendarDate,
  problem,
  security,
} from "./contracts.schemas.js";

/** The longest note the manager may write when handling a notice. */
export const NOTICE_NOTE_MAX_LENGTH = 500;

export const contractNoticeParamsSchema = z.object({
  contractId: z
    .string()
    .regex(/^[1-9]\d*$/, "Use a positive integer.")
    .transform(Number)
    .pipe(z.number().max(INT_MAX))
    .openapi({ type: "integer", example: 7 }),
});

/** `{ note? }`; a blank note becomes null. The route reads an absent body as `{}`. */
export const handleNoticeBodySchema = z
  .object({
    note: z
      .string()
      .trim()
      .max(NOTICE_NOTE_MAX_LENGTH)
      .optional()
      .transform((note) => (note === undefined || note === "" ? null : note))
      .openapi({
        description: "Optional; trimmed, at most 500 characters.",
        example: "Liguei para o cliente",
      }),
  })
  .openapi("HandleContractNoticeBody");

export const contractNoticeSchema = z
  .object({
    contractId: z.number().int(),
    number: z.string(),
    customerCode: z.string(),
    customerName: z.string(),
    endDate: calendarDate,
    noticeDeadline: calendarDate.openapi({
      description: "RN-11: endDate minus noticeDays.",
    }),
    status: z.enum(NOTICE_QUEUE_STATUSES).openapi({
      description:
        "NOTICE_DUE: 0 to 30 days to the notice deadline. NOTICE_OVERDUE: the deadline passed and the term has not ended.",
    }),
  })
  .openapi("ContractNotice");

export const contractNoticeListSchema = z
  .object({ items: z.array(contractNoticeSchema) })
  .openapi("ContractNoticeList");

export const noticeHandledSchema = z
  .object({
    handledBy: z.object({ id: z.number().int(), name: z.string() }),
    handledAt: z.iso.datetime(),
  })
  .openapi("ContractNoticeHandled");

const errors = {
  401: problem("Missing, malformed, unknown, revoked, or expired session"),
  403: problem("Only the manager can access contract notices"),
  500: problem("An unexpected error occurred"),
};

openApiRegistry.registerPath({
  method: "get",
  path: "/contract-notices",
  tags: ["contracts"],
  summary: "List the contracts whose notice is due or overdue and not handled",
  security,
  responses: {
    200: {
      description:
        "NOTICE_DUE and NOTICE_OVERDUE contracts without a handling for their current deadline, by the closest deadline, then number",
      content: { "application/json": { schema: contractNoticeListSchema } },
    },
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/contract-notices/{contractId}/handled",
  tags: ["contracts"],
  summary: "Mark the contract's current notice as handled",
  security,
  request: {
    params: contractNoticeParamsSchema,
    body: {
      required: false,
      content: { "application/json": { schema: handleNoticeBodySchema } },
    },
  },
  responses: {
    201: {
      description: "Who handled the notice, and when",
      content: { "application/json": { schema: noticeHandledSchema } },
    },
    400: problem("The id is not a positive integer or the note is too long"),
    404: problem("The contract does not exist"),
    409: problem(
      "The notice deadline was already handled, or the contract is not in the queue",
    ),
    ...errors,
  },
});
