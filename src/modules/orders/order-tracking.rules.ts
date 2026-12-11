import type { OrderStatus } from "../../shared/database/generated/enums.js";

/** The statuses the portal shows and the order listing filters by (F09, F08, task #38). */
export const TRACKED_ORDER_STATUSES = [
  "DRAFT",
  "CREDIT_BLOCKED",
  "SUBMITTING",
  "SENT_TO_ERP",
  "SUBMIT_ERROR",
  "AWAITING_FINANCE",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
] as const satisfies readonly OrderStatus[];
export type TrackedOrderStatus = (typeof TRACKED_ORDER_STATUSES)[number];
