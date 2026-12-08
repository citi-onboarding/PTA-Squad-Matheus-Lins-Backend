import { z } from "zod";

import {
  AI_MAX_RUN_COST_MICRO_USD,
  AI_MAX_TOKENS,
} from "../../shared/ai/ai-agent.js";
import type {
  AiAgent,
  AiRunOutcome,
  AiUsage,
} from "../../shared/ai/ai-agent.js";
import { calculateCustomerCredit } from "../../shared/customer-credit.js";
import {
  canAccessCustomer,
  customerPortfolio,
} from "../../shared/customer-portfolio.js";
import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";
import { HttpProblem } from "../../shared/http/problem.js";
import { matchCustomer } from "./customer-match.js";
import type { CustomerLookup, CustomerMatch } from "./customer-match.js";
import {
  EXTRACTION_INSTRUCTION,
  EXTRACTION_SYSTEM_PROMPT,
  extractedLineSchema,
  extractionAnswerSchema,
  TRIAGE_INSTRUCTION,
  TRIAGE_SYSTEM_PROMPT,
  createTriageTools,
  triageAnswerSchema,
} from "./documents.agent.js";
import type {
  DocumentDetail,
  DocumentRepository,
  DocumentSummary,
  FinishedRun,
} from "./documents.repository.js";
import type { DocumentForRun } from "./documents.repository.js";
import { viewOf } from "./documents.view.js";
import type { ConfirmedOrder, OrderDrafting } from "./order-drafting.js";
import { linkLines } from "./order-lines.js";
import { buildProposal } from "./order-proposal.js";
import { ROLL_LENGTHS } from "./roll-lengths.js";
import type {
  CustomerFacts,
  LinkedLine,
  OrderProposal,
} from "./order-proposal.js";
import type { DocumentView } from "./documents.view.js";

export interface DocumentServiceDependencies {
  repository: DocumentRepository;
  agent: AiAgent;
  now: () => Date;
  /** Starts a run after the upload answers; it must never throw (design D6). */
  schedule: (run: () => Promise<void>) => void;
  /** Creates or completes the draft order of a confirmed proposal (F19 #18). */
  drafts: OrderDrafting;
}

export interface UploadedFile {
  fileName: string;
  content: Buffer;
}

/** The same answer for an unknown document and another seller's (RN-08). */
const notFound = () =>
  new HttpProblem(404, "Not Found", "The document was not found.");

const alreadyHasCustomer = () =>
  new HttpProblem(409, "Conflict", "The document already has a customer.");

const notAnOption = () =>
  new HttpProblem(
    422,
    "Unprocessable Content",
    "The customer is not among the document's options.",
  );

/** The run error of every UNREADABLE document (F18 #17). */
export const UNREADABLE_MESSAGE = "Não foi possível ler este arquivo";

const NO_MATCH: CustomerMatch = {
  customerCode: null,
  options: [],
  lookups: [],
};

export class DocumentService {
  constructor(private readonly dependencies: DocumentServiceDependencies) {}

  async upload(
    user: CustomerPrincipal,
    file: UploadedFile,
  ): Promise<{ id: number; status: "RECEIVED" }> {
    const { repository, now, schedule } = this.dependencies;
    const id = await repository.create({
      fileName: file.fileName,
      sizeBytes: file.content.length,
      content: file.content,
      uploadedByUserId: user.id,
      uploadedAt: now(),
    });
    schedule(() => this.run(id));
    return { id, status: "RECEIVED" };
  }

  /** A seller sees what they uploaded; the manager sees every document. */
  list(user: CustomerPrincipal): Promise<DocumentSummary[]> {
    return this.dependencies.repository.list(
      user.role === "MANAGER" ? null : user.id,
    );
  }

  async get(user: CustomerPrincipal, id: number): Promise<DocumentView> {
    const document = await this.visible(user, id);
    return viewOf(user, document, await this.proposalOf(user, document));
  }

  /**
   * Turns the proposal, as the seller corrected it, into a draft order (F19
   * #18): 404, then 409, then 422; the order rules answer the rest.
   */
  async confirmOrder(
    user: CustomerPrincipal,
    id: number,
    items: readonly { productCode: string | null; quantity: number | null }[],
  ): Promise<{ completedExisting: boolean; order: ConfirmedOrder }> {
    const { drafts, now } = this.dependencies;
    const document = await this.visible(user, id);
    if (
      document.customer &&
      !canAccessCustomer(user, document.customer.sellerCode)
    )
      throw notFound();
    if (document.type !== "ORDER")
      throw cannotConfirm("Only an order document becomes a draft order.");
    if (document.customerCode === null)
      throw cannotConfirm("The document has no customer yet.");
    // Checked again atomically when the draft is written (PM, 2026-12-08).
    if (document.orderConfirmedAt !== null)
      throw cannotConfirm("The document was already confirmed.");
    const summed = new Map<string, number>();
    for (const item of items) {
      if (item.productCode === null || item.quantity === null)
        throw invalidItems("An item is still marked for review.");
      if (!Number.isInteger(item.quantity) || item.quantity < 1)
        throw invalidItems("A quantity must be an integer above zero.");
      summed.set(
        item.productCode,
        (summed.get(item.productCode) ?? 0) + item.quantity,
      );
    }
    return drafts.draftFromDocument(
      user,
      {
        customerCode: document.customerCode,
        documentId: id,
        items: [...summed].map(([productCode, quantity]) => ({
          productCode,
          quantity,
        })),
      },
      now(),
    );
  }

  /** The proposal at the time of reading (design D4), or null. */
  private async proposalOf(
    user: CustomerPrincipal,
    document: DocumentDetail,
  ): Promise<OrderProposal | null> {
    if (document.status !== "DONE" || document.type !== "ORDER") return null;
    const latest = [...document.runs]
      .reverse()
      .find((run) => run.finishedAt !== null && run.result !== null);
    const stored = storedOrderSchema.safeParse(latest?.result);
    if (!stored.success) return null;
    const { repository, now } = this.dependencies;
    const catalog = await repository.listCatalog();
    let customer: CustomerFacts | null = null;
    // Credit stays inside the reader's portfolio (ADR 0015).
    if (
      document.customer &&
      canAccessCustomer(user, document.customer.sellerCode)
    ) {
      const credit = await repository.customerCredit(document.customer.code);
      if (credit)
        customer = {
          code: document.customer.code,
          active: credit.status === "ACTIVE",
          hasOverdueReceivables: credit.unpaidReceivables.some(
            (receivable) => receivable.status === "OVERDUE",
          ),
          availableLimitCents: calculateCustomerCredit(
            credit.creditLimitCents,
            credit.unpaidReceivables,
            now(),
          ).availableLimitCents,
        };
    }
    return buildProposal({
      lines: stored.data.orderLines,
      products: new Map(catalog.map((product) => [product.code, product])),
      rollLengths: ROLL_LENGTHS,
      customerCode: document.customerCode,
      customer,
    });
  }

  /** The F19 extraction call, within the limits the classification left. */
  private extract(
    document: DocumentForRun,
    classification: AiRunOutcome<unknown>,
  ) {
    return this.dependencies.agent.run({
      system: EXTRACTION_SYSTEM_PROMPT,
      instruction: EXTRACTION_INSTRUCTION,
      document: { fileName: document.fileName, content: document.content },
      tools: [],
      answer: extractionAnswerSchema,
      maxTokens: AI_MAX_TOKENS.extraction,
      limits: {
        maxRequests: MAX_REQUESTS_PER_DOCUMENT - classification.requests,
        maxRunCostMicroUsd:
          AI_MAX_RUN_COST_MICRO_USD -
          classification.usage.estimatedCostMicroUsd,
      },
    });
  }

  /**
   * The person chooses the customer among the latest run's options (F18 #17):
   * 404, then 409, then 422.
   */
  async chooseCustomer(
    user: CustomerPrincipal,
    id: number,
    customerCode: string,
  ): Promise<DocumentView> {
    const { repository, now } = this.dependencies;
    const document = await this.visible(user, id);
    if (document.customerCode !== null) throw alreadyHasCustomer();
    const options = viewOf(user, document).customerOptions;
    if (!options.some((option) => option.code === customerCode))
      throw notAnOption();
    const chosen = await repository.chooseCustomer({
      documentId: id,
      customerCode,
      userId: user.id,
      at: now(),
    });
    // A concurrent choice won between the read and the conditional write.
    if (!chosen) throw alreadyHasCustomer();
    return this.get(user, id);
  }

  private async visible(
    user: CustomerPrincipal,
    id: number,
  ): Promise<DocumentDetail> {
    const document = await this.dependencies.repository.findById(id);
    if (
      !document ||
      (user.role !== "MANAGER" && document.uploadedBy.id !== user.id)
    )
      throw notFound();
    return document;
  }

  /**
   * Runs the triage agent for one document and records the run. Every
   * failure ends as FAILED with its error, never as a thrown error (D6).
   */
  async run(documentId: number): Promise<void> {
    const { repository, agent, now } = this.dependencies;
    const document = await repository.findForRun(documentId);
    if (!document) return;
    const runId = await repository.startRun({
      documentId,
      model: agent.model,
      startedAt: now(),
    });
    const finish = (
      ending: Omit<
        FinishedRun,
        "runId" | "documentId" | "finishedAt" | "type" | "customerCode"
      > &
        Partial<Pick<FinishedRun, "type" | "customerCode">>,
      finishedAt = now(),
    ) =>
      repository.finishRun({
        runId,
        documentId,
        finishedAt,
        type: null,
        customerCode: null,
        ...ending,
      });
    const noUsage = {
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostMicroUsd: 0,
    };
    try {
      const outcome = await agent.run({
        system: TRIAGE_SYSTEM_PROMPT,
        instruction: TRIAGE_INSTRUCTION,
        document: { fileName: document.fileName, content: document.content },
        tools: createTriageTools(repository, portfolioOf(document.uploader)),
        answer: triageAnswerSchema,
        maxTokens: AI_MAX_TOKENS.classification,
      });
      const finishedAt = now();
      if (!outcome.ok) {
        const unreadable = outcome.reason === "unreadable_document";
        await finish(
          {
            ...outcome.usage,
            status: unreadable ? "UNREADABLE" : "FAILED",
            result: null,
            error: unreadable ? UNREADABLE_MESSAGE : outcome.error,
            steps: outcome.steps,
          },
          finishedAt,
        );
        return;
      }
      const { answer } = outcome;
      // The portal, not the model, decides the customer (RN-10, ADR 0015); a
      // name offers only the uploader's portfolio.
      const match = answer.readable
        ? matchCustomer(
            answer,
            await repository.listCustomerIdentities(),
            (customer) =>
              canAccessCustomer(document.uploader, customer.sellerCode),
          )
        : NO_MATCH;
      const closingStep = (kind: "NOTE" | "CONCLUSION", text: string) => ({
        kind,
        tool: null,
        inputSummary: "",
        outputSummary: text,
        at: finishedAt,
      });
      const triageSteps = [
        ...outcome.steps,
        ...match.lookups.map((lookup) => lookupStep(lookup, finishedAt)),
      ];
      // F19 #18: an order's lines, read in a second call within the limits
      // left for this document; the portal links and converts them.
      let usage = outcome.usage;
      let orderSteps: typeof triageSteps = [];
      let orderLines: LinkedLine[] | undefined;
      if (answer.readable && answer.type === "ORDER") {
        const extraction = await this.extract(document, outcome);
        usage = sumUsage(usage, extraction.usage);
        if (!extraction.ok) {
          await finish({
            ...usage,
            status: "FAILED",
            result: null,
            error: extraction.error,
            steps: [
              ...triageSteps,
              ...extraction.steps.filter((step) => step.kind !== "READ"),
            ],
          });
          return;
        }
        const linked = linkLines(
          extraction.answer.lines,
          await repository.listCatalog(),
          now(),
        );
        orderLines = linked.lines;
        // The PDF was already read once: keep only what the extraction added.
        orderSteps = [
          ...extraction.steps.filter((step) => step.kind !== "READ"),
          ...linked.steps,
        ];
      }
      await finish(
        {
          ...usage,
          status: answer.readable ? "DONE" : "UNREADABLE",
          result: {
            ...answer,
            customerOptions: match.options,
            ...(orderLines && { orderLines }),
          },
          error: answer.readable ? null : UNREADABLE_MESSAGE,
          type: answer.readable ? answer.type : null,
          customerCode: match.customerCode,
          steps: [
            ...triageSteps,
            ...orderSteps,
            ...answer.notes.map((note) => closingStep("NOTE", note)),
            closingStep("CONCLUSION", answer.summary),
          ],
        },
        finishedAt,
      );
    } catch {
      await finish({
        ...noUsage,
        status: "FAILED",
        result: null,
        error: "The triage run failed unexpectedly.",
        steps: [],
      });
    }
  }
}

/** A lookup the portal ran, recorded as a step after the agent's own (F18 #17). */
function lookupStep(lookup: CustomerLookup, at: Date) {
  return {
    kind: "TOOL_CALL" as const,
    tool: `customer_lookup_${lookup.kind}`,
    inputSummary: JSON.stringify(lookup.searched),
    outputSummary: JSON.stringify(lookup.found),
    at,
  };
}

/**
 * The portfolio of the uploader for the queries (RN-08): a seller code, or null
 * for every customer. A user without one gets an empty code that matches nothing.
 */
function portfolioOf(uploader: CustomerPrincipal): string | null {
  const portfolio = customerPortfolio(uploader);
  return portfolio === undefined ? "" : portfolio;
}

/** Closes documents left RECEIVED or PROCESSING by a stopped API (startup). */
export function recoverInterruptedDocuments(
  repository: DocumentRepository,
  model: string,
  now: () => Date,
): Promise<number> {
  return repository.failInterrupted({ at: now(), model });
}

/** The model requests one document may use, the retries included (PM, 2026-12-04). */
const MAX_REQUESTS_PER_DOCUMENT = 6;

function sumUsage(a: AiUsage, b: AiUsage): AiUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    estimatedCostMicroUsd: a.estimatedCostMicroUsd + b.estimatedCostMicroUsd,
  };
}

/** The order lines a finished run stored; older runs have none. */
const storedOrderSchema = z.object({
  orderLines: z.array(
    extractedLineSchema.extend({
      productCode: z.string().nullable(),
      proposedQuantity: z.number().nullable(),
      reviewReason: z.string().nullable(),
    }),
  ),
});

const cannotConfirm = (detail: string) =>
  new HttpProblem(409, "Conflict", detail);

const invalidItems = (detail: string) =>
  new HttpProblem(422, "Unprocessable Content", detail);
