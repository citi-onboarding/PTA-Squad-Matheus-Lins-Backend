import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import {
  fromDateColumn,
  prismaErrorCode,
  toDateColumn,
} from "./contracts.repository.js";

/** A contract with what the notice queue needs; dates are `YYYY-MM-DD`. */
export interface NoticeCandidate {
  contractId: number;
  number: string;
  customerCode: string;
  customerName: string;
  endDate: string;
  noticeDays: number;
  /** The notice deadlines already handled for this contract. */
  handledDeadlines: string[];
}

export interface NewNoticeHandling {
  contractId: number;
  noticeDeadline: string;
  handledByUserId: number;
  handledAt: Date;
  note: string | null;
}

export type RecordHandlingResult =
  | { kind: "recorded"; handledBy: { id: number; name: string } }
  | { kind: "already-handled" };

export interface ContractNoticeRepository {
  /** Every contract with its handled deadlines, in no particular order. */
  listCandidates(): Promise<NoticeCandidate[]>;
  findCandidate(contractId: number): Promise<NoticeCandidate | null>;
  /** Stores the handling unless its contract and deadline already have one. */
  recordHandling(handling: NewNoticeHandling): Promise<RecordHandlingResult>;
}

const candidateView = {
  include: {
    customer: { select: { legalName: true } },
    noticeHandlings: { select: { noticeDeadline: true } },
  },
} as const satisfies Prisma.ContractDefaultArgs;

type CandidateRow = Prisma.ContractGetPayload<typeof candidateView>;

function toCandidate(row: CandidateRow): NoticeCandidate {
  return {
    contractId: row.id,
    number: row.number,
    customerCode: row.customerCode,
    customerName: row.customer.legalName,
    endDate: fromDateColumn(row.endDate),
    noticeDays: row.noticeDays,
    handledDeadlines: row.noticeHandlings.map(({ noticeDeadline }) =>
      fromDateColumn(noticeDeadline),
    ),
  };
}

/** Contract notices in PostgreSQL (F22, design D1). */
export class PrismaContractNoticeRepository implements ContractNoticeRepository {
  constructor(private readonly database: Database) {}

  async listCandidates(): Promise<NoticeCandidate[]> {
    const rows = await this.database.contract.findMany(candidateView);
    return rows.map(toCandidate);
  }

  async findCandidate(contractId: number): Promise<NoticeCandidate | null> {
    const row = await this.database.contract.findUnique({
      where: { id: contractId },
      ...candidateView,
    });
    return row ? toCandidate(row) : null;
  }

  async recordHandling(
    handling: NewNoticeHandling,
  ): Promise<RecordHandlingResult> {
    try {
      const stored = await this.database.contractNoticeHandling.create({
        data: {
          ...handling,
          noticeDeadline: toDateColumn(handling.noticeDeadline),
        },
        select: { handledBy: { select: { id: true, name: true } } },
      });
      return { kind: "recorded", handledBy: stored.handledBy };
    } catch (error) {
      // The unique (contract, deadline) key settles two racing handlings.
      if (prismaErrorCode(error) === "P2002")
        return { kind: "already-handled" };
      throw error;
    }
  }
}
