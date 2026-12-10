import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";

/** The fields the manager confirms; calendar dates are `YYYY-MM-DD`. */
export interface ContractFields {
  number: string;
  customerCode: string;
  startDate: string;
  endDate: string;
  noticeDays: number;
  autoRenewal: boolean;
  paymentTermDays: number[];
  minimumMonthlyVolumeCents: number;
  hasAmendment: boolean;
  documentId: number | null;
}

export interface NewContract extends ContractFields {
  createdByUserId: number;
  createdAt: Date;
}

export interface StoredContract extends ContractFields {
  id: number;
  customerName: string;
  createdBy: { id: number; name: string };
  createdAt: Date;
}

export type CreateContractResult =
  | { kind: "created"; contract: StoredContract }
  | { kind: "duplicate-number" }
  | { kind: "unknown-customer" };

export interface ContractRepository {
  /** Stores the contract unless its number exists or its customer does not. */
  create(contract: NewContract): Promise<CreateContractResult>;
  findById(id: number): Promise<StoredContract | null>;
  /** Every contract, or the customer's only, in no particular order. */
  list(filter: { customerCode?: string }): Promise<StoredContract[]>;
}

const contractView = {
  include: {
    customer: { select: { legalName: true } },
    createdBy: { select: { id: true, name: true } },
  },
} as const satisfies Prisma.ContractDefaultArgs;

type ContractRow = Prisma.ContractGetPayload<typeof contractView>;

/** A `@db.Date` column holds UTC midnight of the calendar date. */
export function toDateColumn(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function fromDateColumn(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function prismaErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error))
    return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function toStoredContract({
  customer,
  createdBy,
  createdByUserId: _createdByUserId,
  startDate,
  endDate,
  ...contract
}: ContractRow): StoredContract {
  return {
    ...contract,
    startDate: fromDateColumn(startDate),
    endDate: fromDateColumn(endDate),
    customerName: customer.legalName,
    createdBy,
  };
}

export class PrismaContractRepository implements ContractRepository {
  constructor(private readonly database: Database) {}

  async create(contract: NewContract): Promise<CreateContractResult> {
    try {
      const row = await this.database.contract.create({
        data: {
          ...contract,
          startDate: toDateColumn(contract.startDate),
          endDate: toDateColumn(contract.endDate),
        },
        ...contractView,
      });
      return { kind: "created", contract: toStoredContract(row) };
    } catch (error) {
      const code = prismaErrorCode(error);
      if (code === "P2002") return { kind: "duplicate-number" };
      if (code === "P2003") return { kind: "unknown-customer" };
      throw error;
    }
  }

  async findById(id: number): Promise<StoredContract | null> {
    const row = await this.database.contract.findUnique({
      where: { id },
      ...contractView,
    });
    return row ? toStoredContract(row) : null;
  }

  async list(filter: { customerCode?: string }): Promise<StoredContract[]> {
    const rows = await this.database.contract.findMany({
      where:
        filter.customerCode === undefined
          ? {}
          : { customerCode: filter.customerCode },
      ...contractView,
    });
    return rows.map(toStoredContract);
  }
}
