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
  CONTRACT_INSTRUCTION,
  CONTRACT_SYSTEM_PROMPT,
  contractAnswerSchema,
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
  ForwardDestination,
} from "./documents.repository.js";
import type { DocumentForRun } from "./documents.repository.js";
import {
  latestResult,
  otherSummary,
  storedOtherSchema,
  viewOf,
} from "./documents.view.js";
import type { ConfirmedOrder, OrderDrafting } from "./order-drafting.js";
import type { ExtractionAnswer } from "./documents.agent.js";
import { buildContractProposal, termsFromAnswer } from "./contract-proposal.js";
import type { ContractProposal } from "./contract-proposal.js";
import { linkLines } from "./order-lines.js";
import { buildProposal } from "./order-proposal.js";
import { ROLL_LENGTHS } from "./roll-lengths.js";
import type { CustomerFacts, OrderProposal } from "./order-proposal.js";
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

/**
 * A seller sees what they uploaded; the manager sees every document (RN-08);
 * finance sees only a document forwarded to FINANCE (task #44). Finance only
 * reads: the action routes keep it out by role.
 */
const canSee = (
  user: CustomerPrincipal,
  document: {
    uploadedByUserId: number;
    forwardedTo: ForwardDestination | null;
  },
) =>
  user.role === "MANAGER" ||
  (user.role === "FINANCE" && document.forwardedTo === "FINANCE") ||
  document.uploadedByUserId === user.id;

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
    return viewOf(
      user,
      document,
      await this.proposalOf(user, document),
      this.contractProposalOf(user, document),
    );
  }

  /**
   * The contract proposal (F20 #19, design D5), built when read; null for a
   * seller when the customer is in another portfolio (ADR 0015).
   */
  private contractProposalOf(
    user: CustomerPrincipal,
    document: DocumentDetail,
  ): ContractProposal | null {
    if (document.status !== "DONE" || document.type !== "CONTRACT") return null;
    if (
      document.customer &&
      !canAccessCustomer(user, document.customer.sellerCode)
    )
      return null;
    const latest = latestResult(document);
    const stored = storedContractSchema.safeParse(latest);
    return stored.success
      ? buildContractProposal(
          termsFromAnswer(stored.data.contractTerms),
          document.customerCode,
        )
      : null;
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
    const latest = latestResult(document);
    const stored = storedOrderSchema.safeParse(latest);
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

  /**
   * The F19 or F20 extraction call, without tools, within the limits the
   * classification left.
   */
  private extract(
    document: DocumentForRun,
    classification: AiRunOutcome<unknown>,
    reading: Reading,
  ) {
    return this.dependencies.agent.run<unknown>({
      system: reading.system,
      instruction: reading.instruction,
      document: { fileName: document.fileName, content: document.content },
      tools: [],
      answer: reading.answer,
      maxTokens: AI_MAX_TOKENS.extraction,
      limits: {
        maxRequests: MAX_REQUESTS_PER_DOCUMENT - classification.requests,
        maxRunCostMicroUsd:
          AI_MAX_RUN_COST_MICRO_USD -
          classification.usage.estimatedCostMicroUsd,
      },
    });
  }

  /** The stored PDF, with the detail's visibility rule (F18, RN-08). */
  async file(
    user: CustomerPrincipal,
    id: number,
  ): Promise<{ fileName: string; content: Buffer }> {
    const file = await this.dependencies.repository.findFile(id);
    if (!file || !canSee(user, file)) throw notFound();
    return { fileName: file.fileName, content: file.content };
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

  /**
   * Forwards a DONE OTHER document once (F24 #41): 404 for a document out of
   * reach, then 409 when it is not DONE and OTHER or was already forwarded.
   */
  async forward(
    user: CustomerPrincipal,
    id: number,
    request: { to: ForwardDestination; note: string | null },
  ): Promise<{ to: ForwardDestination; byName: string; at: Date }> {
    const { repository, now } = this.dependencies;
    const document = await this.visible(user, id);
    if (document.status !== "DONE" || document.type !== "OTHER")
      throw cannotForward("Only a finished OTHER document can be forwarded.");
    if (document.forwarded !== null) throw alreadyForwarded();
    const forwarded = await repository.forward({
      documentId: id,
      to: request.to,
      userId: user.id,
      note: request.note,
      at: now(),
    });
    // A concurrent forward won between the read and the conditional write.
    if (!forwarded) throw alreadyForwarded();
    const stored = (await this.visible(user, id)).forwarded;
    if (!stored) throw alreadyForwarded();
    return { to: stored.to, byName: stored.by.name, at: stored.at };
  }

  /** The documents forwarded to finance or to the manager (F24 #41). */
  async inbox(destination: ForwardDestination) {
    const entries = await this.dependencies.repository.listInbox(destination);
    return entries.map((entry) => {
      const stored = storedOtherSchema.safeParse(entry.result);
      return {
        id: entry.id,
        fileName: entry.fileName,
        summary: stored.success ? otherSummary(stored.data.summary) : "",
        forwardedByName: entry.forwardedBy.name,
        forwardedAt: entry.forwardedAt,
        note: entry.note,
      };
    });
  }

  private async visible(
    user: CustomerPrincipal,
    id: number,
  ): Promise<DocumentDetail> {
    const document = await this.dependencies.repository.findById(id);
    if (
      !document ||
      !canSee(user, {
        uploadedByUserId: document.uploadedBy.id,
        forwardedTo: document.forwarded?.to ?? null,
      })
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
      // name offers another portfolio only by its whole legal name (ADR 0022).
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
      // F19 #18 and F20 #19: an order's lines or a contract's terms, read in
      // a second call within the limits left for this document; the portal
      // links, converts, and computes them.
      let usage = outcome.usage;
      let extraSteps: typeof triageSteps = [];
      let extraResult: Record<string, unknown> = {};
      const readMore =
        answer.readable && answer.type === "ORDER"
          ? ORDER_READING
          : answer.readable && answer.type === "CONTRACT"
            ? CONTRACT_READING
            : null;
      if (readMore) {
        const extraction = await this.extract(document, outcome, readMore);
        usage = sumUsage(usage, extraction.usage);
        // The PDF was already read once: keep only what the extraction added.
        const extractionSteps = extraction.steps.filter(
          (step) => step.kind !== "READ",
        );
        if (!extraction.ok) {
          await finish({
            ...usage,
            status: "FAILED",
            result: null,
            error: extraction.error,
            steps: [...triageSteps, ...extractionSteps],
          });
          return;
        }
        if (readMore === ORDER_READING) {
          const linked = linkLines(
            (extraction.answer as ExtractionAnswer).lines,
            await repository.listCatalog(),
            now(),
          );
          extraResult = { orderLines: linked.lines };
          extraSteps = [...extractionSteps, ...linked.steps];
        } else {
          extraResult = { contractTerms: extraction.answer };
          extraSteps = extractionSteps;
        }
      }
      await finish(
        {
          ...usage,
          status: answer.readable ? "DONE" : "UNREADABLE",
          result: {
            ...answer,
            customerOptions: match.options,
            ...extraResult,
          },
          error: answer.readable ? null : UNREADABLE_MESSAGE,
          type: answer.readable ? answer.type : null,
          customerCode: match.customerCode,
          steps: [
            ...triageSteps,
            ...extraSteps,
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

/** The contract terms a finished run stored; older runs have none. */
const storedContractSchema = z.object({ contractTerms: contractAnswerSchema });

const cannotForward = (detail: string) =>
  new HttpProblem(409, "Conflict", detail);

const alreadyForwarded = () =>
  cannotForward("The document was already forwarded.");

const cannotConfirm = (detail: string) =>
  new HttpProblem(409, "Conflict", detail);

const invalidItems = (detail: string) =>
  new HttpProblem(422, "Unprocessable Content", detail);

/** What the second call reads, per document type (F19 #18, F20 #19). */
interface Reading {
  system: string;
  instruction: string;
  answer: z.ZodType;
}

const ORDER_READING: Reading = {
  system: EXTRACTION_SYSTEM_PROMPT,
  instruction: EXTRACTION_INSTRUCTION,
  answer: extractionAnswerSchema,
};

const CONTRACT_READING: Reading = {
  system: CONTRACT_SYSTEM_PROMPT,
  instruction: CONTRACT_INSTRUCTION,
  answer: contractAnswerSchema,
};
