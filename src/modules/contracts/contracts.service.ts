import {
  contractStatus,
  noticeDeadline,
  recifeToday,
} from "./contract-notice.js";
import type { ContractStatus } from "./contract-notice.js";
import type {
  ContractFields,
  ContractRepository,
  StoredContract,
} from "./contracts.repository.js";

/** A stored contract with its notice deadline and state on that day. */
export interface ContractView extends StoredContract {
  noticeDeadline: string;
  status: ContractStatus;
}

export type ContractErrorCode =
  "DUPLICATE_NUMBER" | "UNKNOWN_CUSTOMER" | "NOT_FOUND";

/** A rule the request broke; the routes map `code` to the HTTP status. */
export class ContractRuleError extends Error {
  constructor(
    readonly code: ContractErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = "ContractRuleError";
  }
}

function withNotice(contract: StoredContract, today: string): ContractView {
  const deadline = noticeDeadline(contract.endDate, contract.noticeDays);
  return {
    ...contract,
    noticeDeadline: deadline,
    status: contractStatus(
      { endDate: contract.endDate, noticeDeadline: deadline },
      today,
    ),
  };
}

/** Supply contracts (F21, US-021): store, list, and read with the notice state (RN-11). */
export class ContractService {
  constructor(private readonly repository: ContractRepository) {}

  async create(
    fields: ContractFields,
    userId: number,
    now: Date,
  ): Promise<ContractView> {
    const result = await this.repository.create({
      ...fields,
      createdByUserId: userId,
      createdAt: now,
    });
    if (result.kind === "duplicate-number")
      throw new ContractRuleError(
        "DUPLICATE_NUMBER",
        "A contract with this number is already stored.",
      );
    if (result.kind === "unknown-customer")
      throw new ContractRuleError(
        "UNKNOWN_CUSTOMER",
        "The customer was not found.",
      );
    return withNotice(result.contract, recifeToday(now));
  }

  /** Contracts by the closest notice deadline, then by number. */
  async list(
    filter: {
      status?: ContractStatus | undefined;
      customerCode?: string | undefined;
    },
    now: Date,
  ): Promise<ContractView[]> {
    const today = recifeToday(now);
    const contracts = await this.repository.list(
      filter.customerCode === undefined
        ? {}
        : { customerCode: filter.customerCode },
    );
    return contracts
      .map((contract) => withNotice(contract, today))
      .filter(
        ({ status }) => filter.status === undefined || status === filter.status,
      )
      .sort(
        (a, b) =>
          compare(a.noticeDeadline, b.noticeDeadline) ||
          compare(a.number, b.number),
      );
  }

  async get(id: number, now: Date): Promise<ContractView> {
    const contract = await this.repository.findById(id);
    if (!contract)
      throw new ContractRuleError("NOT_FOUND", "The contract was not found.");
    return withNotice(contract, recifeToday(now));
  }
}

/** Ascending order of two strings, such as `YYYY-MM-DD` dates or numbers. */
export function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
