import { creditReceivableFilter } from "../../shared/customer-credit.js";
import type { CreditReceivable } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import type {
  AgentStepKind,
  CustomerStatus,
  DocumentStatus,
  DocumentType,
  ForwardDestination,
  Role,
} from "../../shared/database/generated/enums.js";

export type { ForwardDestination };
import type { CustomerIdentity } from "./customer-match.js";
import type { TriageQueries } from "./documents.agent.js";
import type { CatalogProduct } from "./order-proposal.js";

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
  /** The order the document was confirmed into, or null (F19 #18). */
  orderId: number | null;
  orderConfirmedBy: UserRef | null;
  /** Set once: a PDF becomes an order only once (PM, 2026-12-08). */
  orderConfirmedAt: Date | null;
  /** The document's customer, identification only (ADR 0015). */
  customer: CustomerIdentity | null;
  runs: AgentRunRecord[];
  /** The single forward of an OTHER document, or null (F24 #41). */
  forwarded: DocumentForwardRecord | null;
}

export interface DocumentForwardRecord {
  to: ForwardDestination;
  by: UserRef;
  at: Date;
  note: string | null;
}

/** A forward to write (F24 #41). */
export interface DocumentForward {
  documentId: number;
  to: ForwardDestination;
  userId: number;
  note: string | null;
  at: Date;
}

/** One document of an inbox, with its latest finished run's result (F24 #41). */
export interface InboxEntry {
  id: number;
  fileName: string;
  forwardedBy: UserRef;
  forwardedAt: Date;
  note: string | null;
  result: unknown;
}

export interface CustomerChoice {
  documentId: number;
  customerCode: string;
  userId: number;
  at: Date;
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
  /** The classification, null unless the document is DONE (F18 #17). */
  type: DocumentType | null;
  /** The customer identified by CNPJ, or null (F18 #17). */
  customerCode: string | null;
}

/** The stored PDF with who uploaded it, for the file route (F18, card #20). */
export interface DocumentFile {
  fileName: string;
  content: Buffer;
  uploadedByUserId: number;
  /** Where the document was forwarded, or null (task #44: finance reads FINANCE). */
  forwardedTo: ForwardDestination | null;
}

export interface DocumentRepository extends TriageQueries {
  create(document: NewDocument): Promise<number>;
  /** What every agent run cost so far, for AI_BUDGET_USD (F23). */
  totalEstimatedCostMicroUsd(): Promise<number>;
  /** Newest first; `uploadedByUserId` null lists every document. */
  list(uploadedByUserId: number | null): Promise<DocumentSummary[]>;
  findById(id: number): Promise<DocumentDetail | null>;
  /** The stored PDF; the only read that loads the content for a person. */
  findFile(id: number): Promise<DocumentFile | null>;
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
  /**
   * Every customer of every portfolio, identification only, for the triage's
   * customer identification (F18 #17, ADR 0015).
   */
  listCustomerIdentities(): Promise<CustomerIdentity[]>;
  /**
   * Sets the chosen customer only while the document has none; false when it
   * already has one (F18 #17).
   */
  chooseCustomer(choice: CustomerChoice): Promise<boolean>;
  /**
   * Records the forward only while the document is DONE, OTHER, and not yet
   * forwarded; false otherwise (F24 #41).
   */
  forward(forward: DocumentForward): Promise<boolean>;
  /** The documents forwarded to one destination, newest forward first. */
  listInbox(to: ForwardDestination): Promise<InboxEntry[]>;
  /** Every catalog product, active or not, to link and price order lines (F19 #18). */
  listCatalog(): Promise<CatalogProduct[]>;
  /** Status, limit, and unpaid ERP receivables of one customer (ADR 0008). */
  customerCredit(code: string): Promise<CustomerCredit | null>;
}

export interface CustomerCredit {
  status: CustomerStatus;
  creditLimitCents: number;
  unpaidReceivables: CreditReceivable[];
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

/** Identification only: never credit, status, or receivables (ADR 0015). */
const identitySelect = {
  code: true,
  legalName: true,
  cnpj: true,
  sellerCode: true,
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

  async findFile(id: number): Promise<DocumentFile | null> {
    const document = await this.database.document.findUnique({
      where: { id },
      select: {
        fileName: true,
        content: true,
        uploadedByUserId: true,
        forwardedTo: true,
      },
    });
    return (
      document && {
        fileName: document.fileName,
        content: Buffer.from(document.content),
        uploadedByUserId: document.uploadedByUserId,
        forwardedTo: document.forwardedTo,
      }
    );
  }

  async findById(id: number): Promise<DocumentDetail | null> {
    const document = await this.database.document.findUnique({
      where: { id },
      select: {
        ...summarySelect,
        confirmedAt: true,
        confirmedBy: { select: { id: true, name: true } },
        orderId: true,
        orderConfirmedAt: true,
        orderConfirmedBy: { select: { id: true, name: true } },
        customer: { select: identitySelect },
        forwardedTo: true,
        forwardedAt: true,
        forwardNote: true,
        forwardedBy: { select: { id: true, name: true } },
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
    if (!document) return null;
    const [customer = null] = document.customer
      ? await this.withSellerNames([document.customer])
      : [];
    const { forwardedTo, forwardedAt, forwardNote, forwardedBy, ...detail } =
      document;
    return {
      ...detail,
      customer,
      forwarded:
        forwardedTo && forwardedAt && forwardedBy
          ? {
              to: forwardedTo,
              by: forwardedBy,
              at: forwardedAt,
              note: forwardNote,
            }
          : null,
    };
  }

  listCatalog(): Promise<CatalogProduct[]> {
    return this.database.product.findMany({
      orderBy: { code: "asc" },
      select: {
        code: true,
        description: true,
        unit: true,
        listPriceCents: true,
        active: true,
      },
    });
  }

  async customerCredit(code: string): Promise<CustomerCredit | null> {
    const customer = await this.database.customer.findUnique({
      where: { code },
      select: {
        status: true,
        creditLimitCents: true,
        receivables: {
          where: creditReceivableFilter,
          select: {
            number: true,
            installment: true,
            amountCents: true,
            dueAt: true,
            status: true,
          },
        },
      },
    });
    if (!customer) return null;
    const { receivables, ...rest } = customer;
    return { ...rest, unpaidReceivables: receivables };
  }

  async listCustomerIdentities(): Promise<CustomerIdentity[]> {
    return this.withSellerNames(
      await this.database.customer.findMany({
        orderBy: { code: "asc" },
        select: identitySelect,
      }),
    );
  }

  async chooseCustomer(choice: CustomerChoice): Promise<boolean> {
    const { count } = await this.database.document.updateMany({
      where: { id: choice.documentId, customerCode: null },
      data: {
        customerCode: choice.customerCode,
        confirmedByUserId: choice.userId,
        confirmedAt: choice.at,
      },
    });
    return count === 1;
  }

  async forward(forward: DocumentForward): Promise<boolean> {
    const { count } = await this.database.document.updateMany({
      where: {
        id: forward.documentId,
        status: "DONE",
        type: "OTHER",
        forwardedAt: null,
      },
      data: {
        forwardedTo: forward.to,
        forwardedByUserId: forward.userId,
        forwardedAt: forward.at,
        forwardNote: forward.note,
      },
    });
    return count === 1;
  }

  async listInbox(to: ForwardDestination): Promise<InboxEntry[]> {
    const documents = await this.database.document.findMany({
      where: { forwardedTo: to },
      orderBy: [{ forwardedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        fileName: true,
        forwardedAt: true,
        forwardNote: true,
        forwardedBy: { select: { id: true, name: true } },
        runs: {
          where: { finishedAt: { not: null }, result: { not: Prisma.DbNull } },
          orderBy: { id: "desc" },
          take: 1,
          select: { result: true },
        },
      },
    });
    return documents.flatMap((document) =>
      document.forwardedAt && document.forwardedBy
        ? [
            {
              id: document.id,
              fileName: document.fileName,
              forwardedBy: document.forwardedBy,
              forwardedAt: document.forwardedAt,
              note: document.forwardNote,
              result: document.runs[0]?.result ?? null,
            },
          ]
        : [],
    );
  }

  /** Adds the name of the portal user holding each seller code, or null. */
  private async withSellerNames(
    customers: Omit<CustomerIdentity, "sellerName">[],
  ): Promise<CustomerIdentity[]> {
    const users = await this.database.user.findMany({
      where: {
        sellerCode: { in: [...new Set(customers.map((c) => c.sellerCode))] },
      },
      orderBy: { id: "asc" },
      select: { sellerCode: true, name: true },
    });
    const names = new Map<string, string>();
    for (const user of users)
      if (user.sellerCode && !names.has(user.sellerCode))
        names.set(user.sellerCode, user.name);
    return customers.map((customer) => ({
      ...customer,
      sellerName: names.get(customer.sellerCode) ?? null,
    }));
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
        data: {
          status: run.status,
          type: run.type,
          customerCode: run.customerCode,
        },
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
