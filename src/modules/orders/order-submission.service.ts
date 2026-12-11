import { randomUUID } from "node:crypto";

import { calculateCustomerCredit } from "../../shared/customer-credit.js";
import { canAccessCustomer } from "../../shared/customer-portfolio.js";
import type {
  CustomerRefreshResult,
  RefreshCustomer,
} from "../../shared/customer-refresh.js";
import type { ErpSubmissionClient } from "../../shared/erp/erp-client.js";
import {
  ErpOrderRefusedError,
  ErpRequestError,
  RateLimitedError,
} from "../../shared/erp/erp-errors.js";
import { erpCreateOrderBodySchema } from "../../shared/erp/erp-schemas.js";
import type {
  ErpCreateOrderBody,
  ErpOrder,
} from "../../shared/erp/erp-schemas.js";
import { canEditOrder } from "./order-access.js";
import type { OrderPrincipal } from "./order-access.js";
import { evaluateOrderCredit } from "./order-credit-check.js";
import type { CreditCheckResult } from "./order-credit-check.js";
import {
  MAX_LINE_QUANTITY,
  MAX_ORDER_ITEMS,
  totalOf,
} from "./order-draft.rules.js";
import {
  receiptLines,
  requestFor,
  validAmounts,
} from "./order-submission-receipt.js";
import type { DraftLine } from "./order-draft.rules.js";
import type {
  LockedSubmission,
  OrderSubmissionRepository,
  SubmissionSnapshot,
} from "./order-submission.repository.js";
import { priceReviewSchema } from "./order-submission.schemas.js";
import type {
  PriceReview,
  SubmittedOrder,
  SubmitOrderBody,
} from "./order-submission.schemas.js";

type SubmissionStatus = 403 | 404 | 409 | 422 | 502;
type ProblemData = Partial<{
  totalCents: number;
  changes: PriceReview["changes"];
  priceReviewId: string;
  availableLimitCents: number | null;
  excessCents: number | null;
  reason: CreditCheckResult["reason"];
}>;

export class OrderSubmissionError extends Error {
  constructor(
    readonly status: SubmissionStatus,
    readonly code: string,
    detail: string,
    readonly data: ProblemData = {},
  ) {
    super(detail);
    this.name = "OrderSubmissionError";
  }
}

interface SubmissionDependencies {
  repository: OrderSubmissionRepository;
  erp: ErpSubmissionClient;
  refreshCustomer: RefreshCustomer;
  now: () => Date;
  replayWindowSeconds: number | undefined;
}

interface AcquiredSubmission {
  key: string;
  payload: string;
  startedAt: Date;
  request: ErpCreateOrderBody;
  owner: { sellerUserId: number; customerCode: string };
  fresh: boolean;
}

type Preflight =
  | { kind: "blocked"; error: OrderSubmissionError }
  | { kind: "acquired"; submission: AcquiredSubmission };

const missingOrder = () =>
  new OrderSubmissionError(404, "NOT_FOUND", "The order was not found.");

const submitError = () =>
  new OrderSubmissionError(
    502,
    "SUBMIT_ERROR",
    "Não foi possível confirmar o envio ao ERP.",
  );

const recoveryRequired = () =>
  new OrderSubmissionError(
    409,
    "SUBMIT_ERROR",
    "O envio anterior requer conciliação.",
  );

const invalidProduct = () =>
  new OrderSubmissionError(
    422,
    "INVALID_PRODUCT",
    "The order contains a product that the ERP does not offer.",
  );

/**
 * `submit` is the seller's or manager's send (F07); `approve` is finance's
 * approval of an order awaiting finance, sent in the same call (F08, design D1).
 */
type SendMode = "submit" | "approve";

function assertAccess(
  mode: SendMode,
  principal: OrderPrincipal,
  snapshot: SubmissionSnapshot,
): void {
  if (mode === "approve") {
    // Finance reads every portfolio (RN-08) and alone approves (2026-12-02).
    if (principal.role !== "FINANCE")
      throw new OrderSubmissionError(
        403,
        "FORBIDDEN",
        "Only finance approves an order.",
      );
    return;
  }
  if (
    !canEditOrder(principal, snapshot.order) ||
    !canAccessCustomer(principal, snapshot.customer.sellerCode)
  )
    throw new OrderSubmissionError(403, "FORBIDDEN", "Order access is denied.");
}

function submitted(id: number, erpOrderNumber: number): SubmittedOrder {
  return { id, status: "SENT_TO_ERP", erpOrderNumber };
}

function inspectStatus(mode: SendMode, { order }: SubmissionSnapshot): void {
  if (mode === "approve") {
    if (order.status !== "AWAITING_FINANCE")
      throw new OrderSubmissionError(
        409,
        "NOT_AWAITING_FINANCE",
        "Only an order awaiting finance can be approved.",
      );
    return;
  }
  if (order.status === "SENT_TO_ERP")
    throw new OrderSubmissionError(
      409,
      "SENT_TO_ERP",
      "The order has already been sent.",
    );
  if (order.status === "SUBMITTING")
    throw new OrderSubmissionError(
      409,
      "SUBMITTING",
      "The order is already being sent.",
    );
  if (order.status !== "DRAFT" && order.status !== "SUBMIT_ERROR")
    throw new OrderSubmissionError(
      409,
      "NOT_SUBMITTABLE",
      "The order cannot be submitted in its current status.",
    );
}

function priceChanged(review: PriceReview, totalCents: number) {
  return new OrderSubmissionError(
    409,
    "PRICE_CHANGED",
    "Review the current ERP prices before submitting.",
    {
      priceReviewId: review.id,
      changes: review.changes,
      totalCents,
    },
  );
}

function creditProblem(result: CreditCheckResult): OrderSubmissionError {
  const data = {
    reason: result.reason,
    totalCents: result.totalCents,
    availableLimitCents: result.availableLimitCents,
    excessCents:
      result.availableLimitCents === null ? null : result.excessCents,
  };
  if (result.reason === "ERP_UNAVAILABLE")
    return new OrderSubmissionError(
      422,
      result.reason,
      "The ERP could not confirm the customer's credit.",
      data,
    );
  if (result.reason === "CUSTOMER_NOT_ACTIVE")
    return new OrderSubmissionError(
      422,
      result.reason,
      "The customer is not active.",
      data,
    );
  return new OrderSubmissionError(
    422,
    "CREDIT_LIMIT_EXCEEDED",
    "The order exceeds the available credit.",
    data,
  );
}

function readRequest(payload: string): ErpCreateOrderBody {
  try {
    return erpCreateOrderBodySchema.parse(JSON.parse(payload));
  } catch {
    throw recoveryRequired();
  }
}

/** Convert a known business reason to fixed display text without echoing ERP data. */
function refusalDetail(detail: string | undefined): string {
  if (detail?.trim().toLowerCase() === "parâmetros inválidos")
    return "O ERP recusou os dados do pedido. Revise o cliente e os itens. Como orientação, o ERP aceita de 1 a 50 itens e quantidades inteiras de 1 a 9999 por item.";
  if (detail && /produto.*(?:indispon|inativ|não encontr)/i.test(detail))
    return "Produto indisponível para este pedido.";
  if (detail && /cliente.*(?:inativ|bloque|não encontr)/i.test(detail))
    return "Cliente indisponível para este pedido.";
  return "O ERP recusou o pedido. Revise o cliente, os produtos e as quantidades.";
}

export class OrderSubmissionService {
  constructor(private readonly dependencies: SubmissionDependencies) {}

  submit(
    principal: OrderPrincipal,
    orderId: number,
    body: SubmitOrderBody,
  ): Promise<SubmittedOrder> {
    return this.send("submit", principal, orderId, body);
  }

  /**
   * F08 (US-008): finance approves an order awaiting finance and it is sent
   * through the same submission, skipping only the credit-limit rule (RN-03).
   */
  approve(
    principal: OrderPrincipal,
    orderId: number,
    body: SubmitOrderBody,
  ): Promise<SubmittedOrder> {
    return this.send("approve", principal, orderId, body);
  }

  private async send(
    mode: SendMode,
    principal: OrderPrincipal,
    orderId: number,
    body: SubmitOrderBody,
  ): Promise<SubmittedOrder> {
    const { repository, refreshCustomer } = this.dependencies;
    const initial = await repository.read(orderId);
    if (!initial) throw missingOrder();
    assertAccess(mode, principal, initial);
    inspectStatus(mode, initial);
    const replay =
      initial.order.status === "SUBMIT_ERROR"
        ? this.replay(initial)
        : undefined;

    const lines = await this.lookupPrices(initial.lines);
    const refreshed = await refreshCustomer(initial.order.customerCode);
    const result = await repository.withLocked(orderId, (locked) =>
      this.acquire(
        mode,
        locked,
        initial,
        principal,
        body,
        lines,
        refreshed,
        replay,
      ),
    );
    if (!result) throw missingOrder();
    if (result.kind === "blocked") throw result.error;

    return this.dispatch(orderId, principal.id, result.submission);
  }

  private async lookupPrices(
    items: readonly DraftLine[],
  ): Promise<DraftLine[]> {
    if (
      items.length === 0 ||
      items.length > MAX_ORDER_ITEMS ||
      new Set(items.map((line) => line.productCode)).size !== items.length ||
      items.some(
        (line) =>
          !Number.isInteger(line.quantity) ||
          line.quantity < 1 ||
          line.quantity > MAX_LINE_QUANTITY,
      )
    )
      throw new OrderSubmissionError(
        422,
        "INVALID_ITEMS",
        "The order must contain valid distinct items.",
      );

    const lines: DraftLine[] = [];
    for (const item of items) {
      try {
        const product = await this.dependencies.erp.getProduct(
          item.productCode,
        );
        if (!product?.ativo) throw invalidProduct();
        lines.push({ ...item, unitPriceCents: product.precoTabelaCentavos });
      } catch (error) {
        if (!(
          error instanceof ErpRequestError || error instanceof RateLimitedError
        ))
          throw error;
        throw new OrderSubmissionError(
          422,
          "ERP_UNAVAILABLE",
          "The ERP could not confirm current product prices.",
          { reason: "ERP_UNAVAILABLE" },
        );
      }
    }
    if (!validAmounts(lines))
      throw new OrderSubmissionError(
        422,
        "INVALID_AMOUNTS",
        "The order amount exceeds the supported range.",
      );
    return lines;
  }

  private canReplay(startedAt: Date) {
    const { now, replayWindowSeconds } = this.dependencies;
    if (replayWindowSeconds === undefined) return true;
    const elapsed = now().getTime() - startedAt.getTime();
    return elapsed >= 0 && elapsed < replayWindowSeconds * 1000;
  }

  private replay({ order, lines }: SubmissionSnapshot): AcquiredSubmission {
    const {
      submissionKey,
      submissionPayload,
      submissionStartedAt,
      submissionRefused,
      customerCode,
      sellerUserId,
    } = order;
    if (
      submissionRefused ||
      !submissionKey ||
      !submissionPayload ||
      !submissionStartedAt ||
      !this.canReplay(submissionStartedAt)
    )
      throw recoveryRequired();
    const request = readRequest(submissionPayload);
    const storedQuantities = new Map(
      lines.map((line) => [line.productCode, line.quantity]),
    );
    if (
      request.referenciaPortal !== String(order.id) ||
      request.cliente !== customerCode ||
      request.itens.length !== lines.length ||
      new Set(request.itens.map((line) => line.produto)).size !==
        lines.length ||
      request.itens.some(
        (line) => storedQuantities.get(line.produto) !== line.quantidade,
      )
    )
      throw recoveryRequired();

    return {
      fresh: false,
      key: submissionKey,
      payload: submissionPayload,
      startedAt: submissionStartedAt,
      owner: { customerCode, sellerUserId },
      request,
    };
  }

  private async acquire(
    mode: SendMode,
    locked: LockedSubmission,
    initial: SubmissionSnapshot,
    principal: OrderPrincipal,
    body: SubmitOrderBody,
    lines: DraftLine[],
    refreshed: CustomerRefreshResult,
    replay: AcquiredSubmission | undefined,
  ): Promise<Preflight> {
    assertAccess(mode, principal, locked);
    inspectStatus(mode, locked);
    const { order } = locked;
    if (
      initial.order.status !== order.status ||
      initial.order.draftRevision !== order.draftRevision ||
      initial.order.submissionKey !== order.submissionKey
    )
      throw new OrderSubmissionError(
        409,
        "ORDER_CHANGED",
        "The order changed during the submission check.",
      );
    if (replay && !this.canReplay(replay.startedAt)) throw recoveryRequired();

    const at = this.dependencies.now();
    const currentTotal = totalOf(lines);
    if (refreshed.status === "refreshed") {
      const { creditLimitCents, unpaidReceivables } = await locked.readCredit();
      const { availableLimitCents } = calculateCustomerCredit(
        creditLimitCents,
        unpaidReceivables,
        at,
      );
      refreshed = {
        status: "refreshed",
        customerStatus: locked.customer.status,
        availableLimitCents,
      };
    }
    const credit = evaluateOrderCredit(
      refreshed,
      replay ? Math.max(order.totalCents, currentTotal) : currentTotal,
    );
    if (
      credit.reason === "ERP_UNAVAILABLE" ||
      credit.reason === "CUSTOMER_NOT_ACTIVE"
    )
      throw creditProblem(credit);

    if (
      !replay &&
      (order.submissionKey !== null || order.submissionPayload !== null)
    )
      throw recoveryRequired();
    // A retry reviews price changes too. The ERP body has no prices, so the
    // confirmed retry still replays the original key and bytes.
    const review = await this.review(
      locked,
      principal,
      body,
      lines,
      currentTotal,
      at,
    );
    if (review) return { kind: "blocked", error: review };
    // Finance's approval skips only the credit-limit rule (RN-03), and so does
    // the replay of that approved send; a reopened draft is checked again
    // (F08 design D3).
    const financeApproved =
      mode === "approve" ||
      (replay !== undefined && order.financeDecisionAt !== null);
    if (!credit.allowed && !financeApproved) {
      if (!replay)
        await locked.transition({
          status: "CREDIT_BLOCKED",
          userId: principal.id,
          at,
        });
      return { kind: "blocked", error: creditProblem(credit) };
    }

    const request = requestFor(locked);
    const submission = replay ?? {
      fresh: true,
      key: randomUUID(),
      payload: JSON.stringify(request),
      startedAt: at,
      owner: {
        customerCode: order.customerCode,
        sellerUserId: order.sellerUserId,
      },
      request,
    };
    // The approval commits with the send's acquisition, so an approved order
    // is never left unsent (F08 design D2).
    if (mode === "approve")
      await locked.transition({
        status: "APPROVED",
        userId: principal.id,
        at,
        financeDecisionByUserId: principal.id,
        financeDecisionAt: at,
      });
    await locked.transition({
      status: "SUBMITTING",
      userId: principal.id,
      at,
      submissionKey: submission.key,
      submissionPayload: submission.payload,
      submissionStartedAt: submission.startedAt,
    });
    return { kind: "acquired", submission };
  }

  private async review(
    locked: LockedSubmission,
    principal: OrderPrincipal,
    body: SubmitOrderBody,
    currentLines: DraftLine[],
    totalCents: number,
    at: Date,
  ): Promise<OrderSubmissionError | undefined> {
    const { order, lines } = locked;
    const stored =
      order.priceReview === null
        ? undefined
        : priceReviewSchema.parse(order.priceReview);
    const previousPrices = new Map(
      lines.map((line) => [line.productCode, line.unitPriceCents]),
    );
    const allPrices = currentLines.map(({ productCode, unitPriceCents }) => ({
      productCode,
      oldUnitPriceCents: previousPrices.get(productCode) ?? unitPriceCents,
      newUnitPriceCents: unitPriceCents,
    }));
    const changes = allPrices.filter(
      (line) => line.oldUnitPriceCents !== line.newUnitPriceCents,
    );
    const repriced = changes.length > 0;
    if (
      repriced ||
      (stored &&
        (stored.revision !== order.draftRevision ||
          stored.userId !== principal.id))
    ) {
      const review = {
        id: randomUUID(),
        revision: order.draftRevision + (repriced ? 1 : 0),
        userId: principal.id,
        changes: repriced ? changes : allPrices,
      };
      await locked.saveReview({
        review,
        at,
        ...(repriced && { lines: currentLines }),
      });
      return priceChanged(review, totalCents);
    }
    if (!stored) return undefined;

    const confirmed =
      body.confirmPrices &&
      (body.priceReviewId === undefined || body.priceReviewId === stored.id);
    return confirmed ? undefined : priceChanged(stored, totalCents);
  }

  private async dispatch(
    orderId: number,
    userId: number,
    submission: AcquiredSubmission,
  ): Promise<SubmittedOrder> {
    let receipt: ErpOrder;
    let attempts = 0;
    try {
      receipt = await this.dependencies.erp.createOrder(
        submission.key,
        submission.payload,
        () => {
          if (
            (!submission.fresh || attempts > 0) &&
            !this.canReplay(submission.startedAt)
          )
            throw recoveryRequired();
          attempts += 1;
        },
      );
    } catch (error) {
      if (submission.fresh && error instanceof ErpOrderRefusedError) {
        await this.refuse(orderId, userId, submission);
        throw new OrderSubmissionError(
          422,
          "ERP_REFUSED",
          refusalDetail(error.detail),
        );
      }
      return this.fail(orderId, userId, submission);
    }
    try {
      const lines = receiptLines(receipt, submission.request);
      if (!lines) throw submitError();
      await this.finish(orderId, submission, (locked) =>
        locked.transition({
          status: "SENT_TO_ERP",
          userId,
          at: this.dependencies.now(),
          erpOrderNumber: receipt.numero,
          lines,
        }),
      );
      return submitted(orderId, receipt.numero);
    } catch {
      return this.fail(orderId, userId, submission);
    }
  }

  private async finish(
    orderId: number,
    submission: AcquiredSubmission,
    change: (locked: LockedSubmission) => Promise<void>,
    returningToDraft = false,
  ): Promise<void> {
    const finished = await this.dependencies.repository.withLocked(
      orderId,
      async (locked) => {
        if (
          locked.order.status !== "SUBMITTING" ||
          locked.order.submissionKey !== submission.key
        )
          throw submitError();
        await change(locked);
        return true;
      },
      returningToDraft ? submission.owner : undefined,
    );
    if (!finished) throw submitError();
  }

  private async refuse(
    orderId: number,
    userId: number,
    submission: AcquiredSubmission,
  ): Promise<void> {
    try {
      await this.finish(
        orderId,
        submission,
        async (locked) => {
          const at = this.dependencies.now();
          if (await locked.hasOtherEditableDraft()) {
            await locked.transition({
              status: "SUBMIT_ERROR",
              userId,
              at,
              submissionRefused: true,
              note: "ERP refused the order. Another editable draft prevents reopening.",
            });
            return;
          }
          await locked.transition({
            status: "DRAFT",
            userId,
            at,
            submissionKey: null,
            submissionPayload: null,
            submissionStartedAt: null,
          });
        },
        true,
      );
    } catch {
      // Preserve the acquisition if finalization fails. A confirmed refusal may
      // not be replayed through a later request.
      throw submitError();
    }
  }

  private async fail(
    orderId: number,
    userId: number,
    submission: AcquiredSubmission,
  ): Promise<never> {
    try {
      await this.finish(orderId, submission, (locked) =>
        locked.transition({
          status: "SUBMIT_ERROR",
          userId,
          at: this.dependencies.now(),
        }),
      );
    } catch {
      // The committed SUBMITTING row still protects the key if the database is down.
    }
    throw submitError();
  }
}
