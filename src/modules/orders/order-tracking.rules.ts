import type { OrderStatus } from "../../shared/database/generated/enums.js";

/** The statuses the portal shows and the order listing filters by (F09). */
export const TRACKED_ORDER_STATUSES = [
  "DRAFT",
  "CREDIT_BLOCKED",
  "SUBMITTING",
  "SENT_TO_ERP",
  "SUBMIT_ERROR",
] as const satisfies readonly OrderStatus[];
export type TrackedOrderStatus = (typeof TRACKED_ORDER_STATUSES)[number];
