import { AI_MAX_TOKENS } from "../../shared/ai/ai-agent.js";
import type { AiAgent } from "../../shared/ai/ai-agent.js";
import { customerPortfolio } from "../../shared/customer-portfolio.js";
import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";
import { HttpProblem } from "../../shared/http/problem.js";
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

  async get(user: CustomerPrincipal, id: number): Promise<DocumentDetail> {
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
      ending: Omit<FinishedRun, "runId" | "documentId" | "finishedAt">,
      finishedAt = now(),
    ) => repository.finishRun({ runId, documentId, finishedAt, ...ending });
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
        await finish(
          {
            ...outcome.usage,
            status: "FAILED",
            result: null,
            error: outcome.error,
            steps: outcome.steps,
          },
          finishedAt,
        );
        return;
      }
      const { answer } = outcome;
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
          result: answer,
          error: null,
          steps: [
            ...outcome.steps,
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
