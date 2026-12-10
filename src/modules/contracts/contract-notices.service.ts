import {
  contractStatus,
  noticeDeadline,
  recifeToday,
} from "./contract-notice.js";
import type {
  ContractNoticeRepository,
  NoticeCandidate,
} from "./contract-notices.repository.js";
import { compare } from "./contracts.service.js";

/** The states that put a contract in the notice queue (US-022). */
export const NOTICE_QUEUE_STATUSES = ["NOTICE_DUE", "NOTICE_OVERDUE"] as const;
export type NoticeQueueStatus = (typeof NOTICE_QUEUE_STATUSES)[number];

export interface ContractNotice {
  contractId: number;
  number: string;
  customerCode: string;
  customerName: string;
  endDate: string;
  noticeDeadline: string;
  status: NoticeQueueStatus;
}

export interface NoticeHandled {
  handledBy: { id: number; name: string };
  handledAt: Date;
}

export type NoticeErrorCode = "NOT_FOUND" | "NOT_IN_QUEUE" | "ALREADY_HANDLED";

/** A notice rule the request broke; the routes map `code` to the HTTP status. */
export class NoticeRuleError extends Error {
  constructor(
    readonly code: NoticeErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = "NoticeRuleError";
  }
}

function isQueueStatus(status: string): status is NoticeQueueStatus {
  return (NOTICE_QUEUE_STATUSES as readonly string[]).includes(status);
}

/**
 * The contract's notice on `today` when it belongs to the queue: due or
 * overdue (the #21 rule) and not handled for its current deadline.
 */
function pendingNotice(
  candidate: NoticeCandidate,
  today: string,
): { notice: ContractNotice } | { reason: "NOT_IN_QUEUE" | "ALREADY_HANDLED" } {
  const deadline = noticeDeadline(candidate.endDate, candidate.noticeDays);
  const status = contractStatus(
    { endDate: candidate.endDate, noticeDeadline: deadline },
    today,
  );
  if (!isQueueStatus(status)) return { reason: "NOT_IN_QUEUE" };
  if (candidate.handledDeadlines.includes(deadline))
    return { reason: "ALREADY_HANDLED" };
  return {
    notice: {
      contractId: candidate.contractId,
      number: candidate.number,
      customerCode: candidate.customerCode,
      customerName: candidate.customerName,
      endDate: candidate.endDate,
      noticeDeadline: deadline,
      status,
    },
  };
}

/** Contract notices (F22, US-022, RN-11): the queue and the manager's handling. */
export class ContractNoticeService {
  constructor(private readonly repository: ContractNoticeRepository) {}

  /** The notices to send, by the closest deadline, then by number. */
  async queue(now: Date): Promise<ContractNotice[]> {
    const today = recifeToday(now);
    const candidates = await this.repository.listCandidates();
    return candidates
      .flatMap((candidate) => {
        const result = pendingNotice(candidate, today);
        return "notice" in result ? [result.notice] : [];
      })
      .sort(
        (a, b) =>
          compare(a.noticeDeadline, b.noticeDeadline) ||
          compare(a.number, b.number),
      );
  }

  /** Records that `userId` handled the contract's current notice (design D3). */
  async handle(
    contractId: number,
    userId: number,
    note: string | null,
    now: Date,
  ): Promise<NoticeHandled> {
    const candidate = await this.repository.findCandidate(contractId);
    if (!candidate)
      throw new NoticeRuleError("NOT_FOUND", "The contract was not found.");
    const result = pendingNotice(candidate, recifeToday(now));
    if ("reason" in result) throw alreadyOrOutside(result.reason);

    const recorded = await this.repository.recordHandling({
      contractId,
      noticeDeadline: result.notice.noticeDeadline,
      handledByUserId: userId,
      handledAt: now,
      note,
    });
    if (recorded.kind === "already-handled")
      throw alreadyOrOutside("ALREADY_HANDLED");
    return { handledBy: recorded.handledBy, handledAt: now };
  }
}

function alreadyOrOutside(
  reason: "NOT_IN_QUEUE" | "ALREADY_HANDLED",
): NoticeRuleError {
  return reason === "ALREADY_HANDLED"
    ? new NoticeRuleError(
        "ALREADY_HANDLED",
        "This notice deadline was already handled.",
      )
    : new NoticeRuleError(
        "NOT_IN_QUEUE",
        "The contract is not in the notice queue.",
      );
}
