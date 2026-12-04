import type { Prisma } from "./database/generated/client.js";
import type { ReceivableStatus } from "./database/generated/enums.js";

/**
 * The receivables that count for credit: unpaid ones from the ERP only.
 * Receivables loaded from the legacy spreadsheets never count (F11, US-011,
 * RN-01, RN-09).
 */
export const creditReceivableFilter = {
  source: "ERP",
  status: { in: ["OPEN", "OVERDUE"] },
} satisfies Prisma.ReceivableWhereInput;

/**
 * The overdue receivables: the credit rule narrowed to status OVERDUE (F14,
 * US-014, ADR 0008).
 */
export const overdueReceivableFilter = {
  ...creditReceivableFilter,
  status: "OVERDUE",
} satisfies Prisma.ReceivableWhereInput;

export interface CreditReceivable {
  number: number;
  installment: string;
  amountCents: number;
  dueAt: Date;
  status: ReceivableStatus;
}

const recifeDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Recife",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

function civilDay(date: Date): number {
  const parts = recifeDate.formatToParts(date);
  const year = Number(parts.find(({ type }) => type === "year")?.value);
  const month = Number(parts.find(({ type }) => type === "month")?.value);
  const day = Number(parts.find(({ type }) => type === "day")?.value);
  const midnight = new Date(0);
  midnight.setUTCFullYear(year, month - 1, day);
  return midnight.getTime() / 86_400_000;
}

/** Days between the due date and `now`, in Recife civil dates, never negative. */
export function daysOverdue(dueAt: Date, now: Date): number {
  return Math.max(0, civilDay(now) - civilDay(dueAt));
}

export function calculateCustomerCredit(
  creditLimitCents: number,
  titles: readonly CreditReceivable[],
  now: Date,
) {
  let openAmountCents = 0;
  let overdueAmountCents = 0;
  const overdueReceivables: (Omit<CreditReceivable, "status"> & {
    daysOverdue: number;
  })[] = [];

  for (const { status, number, installment, amountCents, dueAt } of titles) {
    if (status === "OPEN") openAmountCents += amountCents;
    if (status === "OVERDUE") {
      overdueAmountCents += amountCents;
      overdueReceivables.push({
        number,
        installment,
        amountCents,
        dueAt,
        daysOverdue: daysOverdue(dueAt, now),
      });
    }
  }

  overdueReceivables.sort(
    (a, b) => a.dueAt.getTime() - b.dueAt.getTime() || a.number - b.number,
  );
  return {
    creditLimitCents,
    openAmountCents,
    overdueAmountCents,
    availableLimitCents:
      creditLimitCents - openAmountCents - overdueAmountCents,
    overdueReceivables,
  };
}
