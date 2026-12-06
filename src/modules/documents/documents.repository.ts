import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import type {
  AgentStepKind,
  DocumentStatus,
  DocumentType,
  Role,
} from "../../shared/database/generated/enums.js";
import type { TriageQueries } from "./documents.agent.js";

export interface UserRef {
  id: number;
  name: string;
}

export interface NewDocument {
  fileName: string;
  sizeBytes: number;
  content: Buffer;
  uploadedByUserId: number;
  uploadedAt: Date;
}

export interface DocumentSummary {
  id: number;
  fileName: string;
  sizeBytes: number;
  status: DocumentStatus;
  type: DocumentType | null;
  customerCode: string | null;
  uploadedAt: Date;
  uploadedBy: UserRef;
}

export interface AgentStepRecord {
  position: number;
  kind: AgentStepKind;
  tool: string | null;
  inputSummary: string;
  outputSummary: string;
  at: Date;
}

export interface AgentRunRecord {
  id: number;
  model: string;
  startedAt: Date;
  finishedAt: Date | null;
  inputTokens: number;
  outputTokens: number;
  estimatedCostMicroUsd: number;
  result: unknown;
  error: string | null;
  steps: AgentStepRecord[];
}

export interface DocumentDetail extends DocumentSummary {
  confirmedBy: UserRef | null;
  confirmedAt: Date | null;
  runs: AgentRunRecord[];
}

/** What a run needs: the PDF and who uploaded it (for the portfolio, RN-08). */
export interface DocumentForRun {
  id: number;
  fileName: string;
  content: Buffer;
  uploader: { id: number; role: Role; sellerCode: string | null };
}

export interface FinishedRun {
  runId: number;
  documentId: number;
  status: Extract<DocumentStatus, "DONE" | "UNREADABLE" | "FAILED">;
  finishedAt: Date;
  inputTokens: number;
  outputTokens: number;
  estimatedCostMicroUsd: number;
  /** Null when the run failed (no result is stored). */
  result: unknown;
  error: string | null;
  steps: Omit<AgentStepRecord, "position">[];
}

export interface DocumentRepository extends TriageQueries {
  create(document: NewDocument): Promise<number>;
  /** What every agent run cost so far, for AI_BUDGET_USD (F23). */
  totalEstimatedCostMicroUsd(): Promise<number>;
  /** Newest first; `uploadedByUserId` null lists every document. */
  list(uploadedByUserId: number | null): Promise<DocumentSummary[]>;
  findById(id: number): Promise<DocumentDetail | null>;
  findForRun(id: number): Promise<DocumentForRun | null>;
  /** Opens a run and moves the document to PROCESSING. */
  startRun(input: {
    documentId: number;
    model: string;
    startedAt: Date;
  }): Promise<number>;
  /** Closes the run with its steps and sets the document's final status. */
  finishRun(run: FinishedRun): Promise<void>;
  /**
   * Marks RECEIVED and PROCESSING documents FAILED: an open run is closed with
   * the error "interrupted", and a document without one gets such a run.
   */
  failInterrupted(input: { at: Date; model: string }): Promise<number>;
}

const QUERY_LIMIT = 10;
const INTERRUPTED = "interrupted";

const summarySelect = {
  id: true,
  fileName: true,
  sizeBytes: true,
  status: true,
  type: true,
  customerCode: true,
  uploadedAt: true,
  uploadedBy: { select: { id: true, name: true } },
} as const;

export class PrismaDocumentRepository implements DocumentRepository {
  constructor(private readonly database: Database) {}

  async create(document: NewDocument): Promise<number> {
    const created = await this.database.document.create({
      data: {
        fileName: document.fileName,
        sizeBytes: document.sizeBytes,
        content: new Uint8Array(document.content),
        uploadedByUserId: document.uploadedByUserId,
        uploadedAt: document.uploadedAt,
      },
      select: { id: true },
    });
    return created.id;
  }

  list(uploadedByUserId: number | null): Promise<DocumentSummary[]> {
    return this.database.document.findMany({
      where: uploadedByUserId === null ? {} : { uploadedByUserId },
      orderBy: [{ uploadedAt: "desc" }, { id: "desc" }],
      select: summarySelect,
    });
  }

  async findById(id: number): Promise<DocumentDetail | null> {
    const document = await this.database.document.findUnique({
      where: { id },
      select: {
        ...summarySelect,
        confirmedAt: true,
        confirmedBy: { select: { id: true, name: true } },
        runs: {
          orderBy: { id: "asc" },
          select: {
            id: true,
            model: true,
            startedAt: true,
            finishedAt: true,
            inputTokens: true,
            outputTokens: true,
            estimatedCostMicroUsd: true,
            result: true,
            error: true,
            steps: {
              orderBy: { position: "asc" },
              select: {
                position: true,
                kind: true,
                tool: true,
                inputSummary: true,
                outputSummary: true,
                at: true,
              },
            },
          },
        },
      },
    });
    return document;
  }

  async findForRun(id: number): Promise<DocumentForRun | null> {
    const document = await this.database.document.findUnique({
      where: { id },
      select: {
        id: true,
        fileName: true,
        content: true,
        uploadedBy: { select: { id: true, role: true, sellerCode: true } },
      },
    });
    if (!document) return null;
    return {
      id: document.id,
      fileName: document.fileName,
      content: Buffer.from(document.content),
      uploader: document.uploadedBy,
    };
  }

  async startRun(input: {
    documentId: number;
    model: string;
    startedAt: Date;
  }): Promise<number> {
    const [, run] = await this.database.$transaction([
      this.database.document.update({
        where: { id: input.documentId },
        data: { status: "PROCESSING" },
      }),
      this.database.agentRun.create({
        data: {
          documentId: input.documentId,
          model: input.model,
          startedAt: input.startedAt,
        },
        select: { id: true },
      }),
    ]);
    return run.id;
  }

  async finishRun(run: FinishedRun): Promise<void> {
    await this.database.$transaction([
      this.database.agentRun.update({
        where: { id: run.runId },
        data: {
          finishedAt: run.finishedAt,
          inputTokens: run.inputTokens,
          outputTokens: run.outputTokens,
          estimatedCostMicroUsd: run.estimatedCostMicroUsd,
          result:
            run.result === null
              ? Prisma.DbNull
              : (run.result as Prisma.InputJsonValue),
          error: run.error,
        },
      }),
      this.database.agentStep.createMany({
        data: run.steps.map((step, index) => ({
          ...step,
          runId: run.runId,
          position: index + 1,
        })),
      }),
      this.database.document.update({
        where: { id: run.documentId },
        data: { status: run.status },
      }),
    ]);
  }

  async failInterrupted(input: { at: Date; model: string }): Promise<number> {
    const documents = await this.database.document.findMany({
      where: { status: { in: ["RECEIVED", "PROCESSING"] } },
      select: {
        id: true,
        runs: { where: { finishedAt: null }, select: { id: true } },
      },
    });
    for (const document of documents) {
      await this.database.$transaction([
        document.runs.length > 0
          ? this.database.agentRun.updateMany({
              where: { id: { in: document.runs.map((run) => run.id) } },
              data: { finishedAt: input.at, error: INTERRUPTED },
            })
          : this.database.agentRun.create({
              data: {
                documentId: document.id,
                model: input.model,
                startedAt: input.at,
                finishedAt: input.at,
                error: INTERRUPTED,
              },
            }),
        this.database.document.update({
          where: { id: document.id },
          data: { status: "FAILED" },
        }),
      ]);
    }
    return documents.length;
  }

  queryCustomers(portfolio: string | null, search: string): Promise<unknown[]> {
    const digits = search.replace(/\D/g, "");
    return this.database.customer.findMany({
      where: {
        ...(portfolio !== null && { sellerCode: portfolio }),
        OR: [
          { legalName: { contains: search, mode: "insensitive" } },
          { code: { contains: search, mode: "insensitive" } },
          ...(digits.length >= 3 ? [{ cnpj: { contains: digits } }] : []),
        ],
      },
      orderBy: { code: "asc" },
      take: QUERY_LIMIT,
      select: {
        code: true,
        legalName: true,
        cnpj: true,
        city: true,
        state: true,
        status: true,
      },
    });
  }

  async queryReceivables(
    portfolio: string | null,
    customerCode: string,
  ): Promise<unknown[]> {
    const receivables = await this.database.receivable.findMany({
      where: {
        customerCode,
        status: { in: ["OPEN", "OVERDUE"] },
        ...(portfolio !== null && { customer: { sellerCode: portfolio } }),
      },
      orderBy: [{ dueAt: "asc" }, { number: "asc" }],
      take: QUERY_LIMIT,
      select: {
        number: true,
        customerCode: true,
        installment: true,
        amountCents: true,
        dueAt: true,
        status: true,
      },
    });
    return receivables.map((receivable) => ({
      ...receivable,
      dueAt: receivable.dueAt.toISOString(),
    }));
  }

  async totalEstimatedCostMicroUsd(): Promise<number> {
    const { _sum } = await this.database.agentRun.aggregate({
      _sum: { estimatedCostMicroUsd: true },
    });
    return _sum.estimatedCostMicroUsd ?? 0;
  }

  async queryContracts(
    portfolio: string | null,
    customerCode: string,
  ): Promise<unknown[]> {
    const contracts = await this.database.contract.findMany({
      where: {
        customerCode,
        ...(portfolio !== null && { customer: { sellerCode: portfolio } }),
      },
      orderBy: [{ endDate: "asc" }, { number: "asc" }],
      take: QUERY_LIMIT,
      select: {
        number: true,
        customerCode: true,
        startDate: true,
        endDate: true,
        noticeDays: true,
        autoRenewal: true,
        paymentTermDays: true,
        minimumMonthlyVolumeCents: true,
        hasAmendment: true,
      },
    });
    // `@db.Date` columns hold UTC midnight of the calendar date.
    return contracts.map((contract) => ({
      ...contract,
      startDate: contract.startDate.toISOString().slice(0, 10),
      endDate: contract.endDate.toISOString().slice(0, 10),
    }));
  }

  queryProducts(search: string): Promise<unknown[]> {
    return this.database.product.findMany({
      where: {
        OR: [
          { description: { contains: search, mode: "insensitive" } },
          { code: { contains: search, mode: "insensitive" } },
        ],
      },
      orderBy: { code: "asc" },
      take: QUERY_LIMIT,
      select: {
        code: true,
        description: true,
        unit: true,
        listPriceCents: true,
        active: true,
      },
    });
  }
}
