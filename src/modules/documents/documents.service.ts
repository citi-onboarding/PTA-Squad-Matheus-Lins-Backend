import { AI_MAX_TOKENS } from "../../shared/ai/ai-agent.js";
import type { AiAgent } from "../../shared/ai/ai-agent.js";
import {
  canAccessCustomer,
  customerPortfolio,
} from "../../shared/customer-portfolio.js";
import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";
import { HttpProblem } from "../../shared/http/problem.js";
import { matchCustomer } from "./customer-match.js";
import type { CustomerLookup, CustomerMatch } from "./customer-match.js";
import {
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
import { viewOf } from "./documents.view.js";
import type { DocumentView } from "./documents.view.js";

export interface DocumentServiceDependencies {
  repository: DocumentRepository;
  agent: AiAgent;
  now: () => Date;
  /** Starts a run after the upload answers; it must never throw (design D6). */
  schedule: (run: () => Promise<void>) => void;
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

/** A seller sees what they uploaded; the manager sees every document (RN-08). */
const canSee = (user: CustomerPrincipal, uploadedByUserId: number) =>
  user.role === "MANAGER" || uploadedByUserId === user.id;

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
    return viewOf(user, await this.visible(user, id));
  }

  /** The stored PDF, with the detail's visibility rule (F18, RN-08). */
  async file(
    user: CustomerPrincipal,
    id: number,
  ): Promise<{ fileName: string; content: Buffer }> {
    const file = await this.dependencies.repository.findFile(id);
    if (!file || !canSee(user, file.uploadedByUserId)) throw notFound();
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

  private async visible(
    user: CustomerPrincipal,
    id: number,
  ): Promise<DocumentDetail> {
    const document = await this.dependencies.repository.findById(id);
    if (!document || !canSee(user, document.uploadedBy.id)) throw notFound();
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
      await finish(
        {
          ...outcome.usage,
          status: answer.readable ? "DONE" : "UNREADABLE",
          result: { ...answer, customerOptions: match.options },
          error: answer.readable ? null : UNREADABLE_MESSAGE,
          type: answer.readable ? answer.type : null,
          customerCode: match.customerCode,
          steps: [
            ...outcome.steps,
            ...match.lookups.map((lookup) => lookupStep(lookup, finishedAt)),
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
