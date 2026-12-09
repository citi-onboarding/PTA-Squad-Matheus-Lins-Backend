import { Router } from "express";
import type { Request, RequestHandler } from "express";
import multer from "multer";

import { HttpProblem } from "../../shared/http/problem.js";
import { unauthorized } from "../../shared/http/require-auth.js";
import { requireRole } from "../../shared/http/require-role.js";
import { inlineDisposition } from "./content-disposition.js";
import type { DocumentSummary } from "./documents.repository.js";
import {
  MAX_DOCUMENT_BYTES,
  documentCreatedSchema,
  confirmedOrderSchema,
  documentCustomerChoiceSchema,
  documentDetailSchema,
  documentListSchema,
  documentParamsSchema,
  orderConfirmationSchema,
  uploadedFileNameSchema,
} from "./documents.schemas.js";
import type { DocumentService } from "./documents.service.js";
import type { DocumentView } from "./documents.view.js";

export interface DocumentsRouterDependencies {
  service: DocumentService;
  requireAuth: RequestHandler;
}

const PDF_SIGNATURE = Buffer.from("%PDF-");

const badRequest = (detail: string) =>
  new HttpProblem(400, "Bad Request", detail);

/** One file in memory, at most 10 MB; nothing is stored before the checks. */
const singlePdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 5 },
  defParamCharset: "utf8",
}).single("file");

/** Reads the multipart file; its limits (size, extra files) become a 400. */
const receivePdf: RequestHandler = (request, response, next) => {
  singlePdf(request, response, (error: unknown) => {
    if (!(error instanceof multer.MulterError)) {
      next(error);
      return;
    }
    next(
      badRequest(
        error.code === "LIMIT_FILE_SIZE"
          ? "The file is larger than 10 MB."
          : "Send one PDF in the file field.",
      ),
    );
  });
};

function principal(request: Request) {
  if (!request.user) throw unauthorized();
  return request.user;
}

/** The uploaded file, only when it is a PDF by declared type and content. */
function pdfOf(request: Request): { fileName: string; content: Buffer } {
  const file = request.file;
  if (!file) throw badRequest("Send one PDF in the file field.");
  const isPdf =
    file.mimetype === "application/pdf" &&
    file.buffer.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE);
  if (!isPdf) throw badRequest("The file is not a PDF.");
  return {
    fileName: uploadedFileNameSchema.parse(file.originalname),
    content: file.buffer,
  };
}

const summaryBody = (document: DocumentSummary) => ({
  id: document.id,
  fileName: document.fileName,
  sizeBytes: document.sizeBytes,
  status: document.status,
  type: document.type,
  customerCode: document.customerCode,
  uploadedAt: document.uploadedAt.toISOString(),
  uploadedBy: document.uploadedBy,
});

/** Serializes through the contract; a mismatch is our fault (500). */
function detailBody(document: DocumentView) {
  const result = documentDetailSchema.safeParse({
    ...summaryBody(document),
    confirmedBy: document.confirmedBy,
    confirmedAt: document.confirmedAt?.toISOString() ?? null,
    orderId: document.orderId,
    orderConfirmedBy: document.orderConfirmedBy,
    orderConfirmedAt: document.orderConfirmedAt?.toISOString() ?? null,
    typeReason: document.typeReason,
    customer: document.customer,
    customerOptions: document.customerOptions,
    proposal: document.proposal,
    contractProposal: document.contractProposal,
    runs: document.runs.map((run) => ({
      id: run.id,
      model: run.model,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      durationMs: run.finishedAt
        ? run.finishedAt.getTime() - run.startedAt.getTime()
        : null,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      estimatedCostMicroUsd: run.estimatedCostMicroUsd,
      result: run.result ?? null,
      error: run.error,
      steps: run.steps.map((step) => ({
        ...step,
        at: step.at.toISOString(),
      })),
    })),
  });
  if (!result.success) throw new Error("Invalid document response.");
  return result.data;
}

function listBody(documents: DocumentSummary[]) {
  const result = documentListSchema.safeParse({
    items: documents.map(summaryBody),
  });
  if (!result.success) throw new Error("Invalid document list response.");
  return result.data;
}

/** Documents for triage (F23, US-018, US-023); sellers and the manager only. */
export function createDocumentsRouter({
  service,
  requireAuth,
}: DocumentsRouterDependencies): Router {
  const router = Router();
  router.use(requireAuth, requireRole("SELLER", "MANAGER"));

  router.post("/", receivePdf, async (request, response) => {
    const created = await service.upload(principal(request), pdfOf(request));
    response.status(201).json(documentCreatedSchema.parse(created));
  });

  router.get("/", async (request, response) => {
    response.json(listBody(await service.list(principal(request))));
  });

  router.get("/:id", async (request, response) => {
    const { id } = documentParamsSchema.parse(request.params);
    response.json(detailBody(await service.get(principal(request), id)));
  });

  router.get("/:id/file", async (request, response) => {
    const { id } = documentParamsSchema.parse(request.params);
    const file = await service.file(principal(request), id);
    response
      .status(200)
      .set({
        "Content-Type": "application/pdf",
        "Content-Length": String(file.content.length),
        "Content-Disposition": inlineDisposition(file.fileName),
        "Cache-Control": "private, no-store",
      })
      .end(file.content);
  });

  router.patch("/:id/customer", async (request, response) => {
    const { id } = documentParamsSchema.parse(request.params);
    const { customerCode } = documentCustomerChoiceSchema.parse(request.body);
    response.json(
      detailBody(
        await service.chooseCustomer(principal(request), id, customerCode),
      ),
    );
  });

  router.post("/:id/order-draft", async (request, response) => {
    const { id } = documentParamsSchema.parse(request.params);
    const { items } = orderConfirmationSchema.parse(request.body);
    const confirmed = await service.confirmOrder(principal(request), id, items);
    // Serialized through the contract; a mismatch is our fault (500).
    const result = confirmedOrderSchema.safeParse(confirmed);
    if (!result.success)
      throw new Error("Invalid order confirmation response.");
    response.json(result.data);
  });

  return router;
}
