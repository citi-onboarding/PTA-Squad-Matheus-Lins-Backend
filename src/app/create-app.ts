import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import cors from "cors";
import express from "express";
import type { Express, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import type { DestinationStream } from "pino";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import { z } from "zod";

import { createPrismaAdminUsersRepository } from "../modules/auth/admin-users.repository.js";
import type { AdminUsersRepository } from "../modules/auth/admin-users.repository.js";
import { createAdminUsersRouter } from "../modules/auth/admin-users.routes.js";
import { AdminUsersService } from "../modules/auth/admin-users.service.js";
import { createPrismaAuthRepository } from "../modules/auth/auth.repository.js";
import type { AuthRepository } from "../modules/auth/auth.repository.js";
import { createAuthRouter } from "../modules/auth/auth.routes.js";
import { AuthService } from "../modules/auth/auth.service.js";
import { PrismaChurnRiskRepository } from "../modules/churn-risks/churn-risks.repository.js";
import type { ChurnRiskRepository } from "../modules/churn-risks/churn-risks.repository.js";
import { createChurnRisksRouter } from "../modules/churn-risks/churn-risks.routes.js";
import { ChurnRiskService } from "../modules/churn-risks/churn-risks.service.js";
import { PrismaContractNoticeRepository } from "../modules/contracts/contract-notices.repository.js";
import type { ContractNoticeRepository } from "../modules/contracts/contract-notices.repository.js";
import { createContractNoticesRouter } from "../modules/contracts/contract-notices.routes.js";
import { ContractNoticeService } from "../modules/contracts/contract-notices.service.js";
import { PrismaContractRepository } from "../modules/contracts/contracts.repository.js";
import type { ContractRepository } from "../modules/contracts/contracts.repository.js";
import { createContractsRouter } from "../modules/contracts/contracts.routes.js";
import { ContractService } from "../modules/contracts/contracts.service.js";
import { PrismaCustomerRepository } from "../modules/customers/customers.repository.js";
import type { CustomerRepository } from "../modules/customers/customers.repository.js";
import { createCustomersRouter } from "../modules/customers/customers.routes.js";
import { CustomerService } from "../modules/customers/customers.service.js";
import { PrismaDashboardRepository } from "../modules/dashboard/dashboard.repository.js";
import type { DashboardRepository } from "../modules/dashboard/dashboard.repository.js";
import { createDashboardRouter } from "../modules/dashboard/dashboard.routes.js";
import { DashboardService } from "../modules/dashboard/dashboard.service.js";
import { PrismaHistoryLoadReportRepository } from "../modules/history-load/history-load.report.repository.js";
import { HistoryLoadReportService } from "../modules/history-load/history-load.report.service.js";
import { createHistoryLoadRouter } from "../modules/history-load/history-load.routes.js";
import { PrismaOrderSubmissionRepository } from "../modules/orders/order-submission.repository.js";
import { OrderSubmissionService } from "../modules/orders/order-submission.service.js";
import { PrismaOrderTrackingRepository } from "../modules/orders/order-tracking.repository.js";
import type { OrderTrackingRepository } from "../modules/orders/order-tracking.repository.js";
import { OrderTrackingService } from "../modules/orders/order-tracking.service.js";
import { PrismaOrderRepository } from "../modules/orders/orders.repository.js";
import type { OrderRepository } from "../modules/orders/orders.repository.js";
import { PrismaOrderFinanceRepository } from "../modules/orders/order-finance.repository.js";
import { OrderFinanceService } from "../modules/orders/order-finance.service.js";
import {
  createFinanceAlertsRouter,
  createFinanceRouter,
  createOrdersRouter,
} from "../modules/orders/orders.routes.js";
import { OrderDraftService } from "../modules/orders/orders.service.js";
import { PrismaDocumentRepository } from "../modules/documents/documents.repository.js";
import type { DocumentRepository } from "../modules/documents/documents.repository.js";
import { createDocumentsRouter } from "../modules/documents/documents.routes.js";
import { createDocumentOrderDrafting } from "./document-order-drafting.js";
import { DocumentService } from "../modules/documents/documents.service.js";
import { PrismaErpSyncRepository } from "../modules/erp-sync/erp-sync.repository.js";
import type { SyncHistoryRepository } from "../modules/erp-sync/erp-sync.repository.js";
import {
  createErpSyncHistoryRouter,
  createErpSyncRouter,
} from "../modules/erp-sync/erp-sync.routes.js";
import type { SyncStatusRepository } from "../modules/erp-sync/erp-sync.status.js";
import { PrismaProductRepository } from "../modules/products/products.repository.js";
import type { ProductRepository } from "../modules/products/products.repository.js";
import { createProductsRouter } from "../modules/products/products.routes.js";
import { DEFAULT_AI_MODEL, createAiAgent } from "../shared/ai/ai-agent.js";
import type { Environment } from "../shared/config/env.js";
import type { RefreshCustomer } from "../shared/customer-refresh.js";
import type { Database } from "../shared/database/create-database.js";
import { createErpClient } from "../shared/erp/erp-client.js";
import type { ErpClient } from "../shared/erp/erp-client.js";
import { createOpenApiDocument } from "../shared/http/openapi.js";
import {
  createProblemHandler,
  notFoundHandler,
} from "../shared/http/problem.js";
import { requireAuth } from "../shared/http/require-auth.js";
import { createLogger } from "../shared/logging/logger.js";
import { createAppCustomerRefresher } from "./order-credit-check.js";

const privateRequestIdSchema = z.uuid();

function privateRequestPath(path: string): string | undefined {
  if (/^\/customers(?:\/|$)/i.test(path))
    return /^\/customers\/?$/i.test(path) ? "/customers" : "/customers/:code";
  if (/^\/users(?:\/|$)/i.test(path))
    return /^\/users\/?$/i.test(path) ? "/users" : "/users/:id";
  if (/^\/sync\/runs\/?$/i.test(path)) return "/sync/runs";
  if (/^\/auth\/login\/?$/i.test(path)) return "/auth/login";
  return undefined;
}

/**
 * Dashboard requests are logged without their query string: `sellerCode` is
 * the seller's name (F14, US-014).
 */
function loggedUrl(url: string | undefined): string | undefined {
  return url && /^\/dashboard(?:[/?]|$)/i.test(url) ? url.split("?")[0] : url;
}

interface CreateAppOptions {
  database: Database;
  environment: Environment;
  /** Overrides the Prisma repository, for tests without a database. */
  authRepository?: AuthRepository;
  adminUsersRepository?: AdminUsersRepository;
  /** Overrides the Prisma repository behind `GET /sync/status`, for tests. */
  syncStatusRepository?: SyncStatusRepository;
  syncHistoryRepository?: SyncHistoryRepository;
  /** Overrides the Prisma repository behind `GET /products`, for tests. */
  productRepository?: ProductRepository;
  /** Overrides the Prisma repository behind the customer routes, for tests. */
  customerRepository?: CustomerRepository;
  /** Overrides the Prisma repository behind the order routes, for tests. */
  orderRepository?: OrderRepository;
  /** Overrides the ERP client behind the customer refresh, for tests. */
  erp?: Pick<ErpClient, "getCustomer" | "listReceivables">;
  /** Overrides the whole customer refresh (F03), for tests without a database. */
  refreshCustomer?: RefreshCustomer;
  /** Overrides the Prisma repository behind the order listing and history, for tests. */
  orderTrackingRepository?: OrderTrackingRepository;
  /** Overrides the Prisma repository behind the churn-risk routes, for tests. */
  churnRiskRepository?: ChurnRiskRepository;
  /** Overrides the Prisma repository behind the contract routes, for tests. */
  contractRepository?: ContractRepository;
  /** Overrides the Prisma repository behind the contract notice routes, for tests. */
  contractNoticeRepository?: ContractNoticeRepository;
  /** Overrides the Prisma repository behind the dashboard routes, for tests. */
  dashboardRepository?: DashboardRepository;
  /** Overrides the Prisma repository behind the document routes, for tests. */
  documentRepository?: DocumentRepository;
  /** Overrides the `fetch` the AI adapter uses, for recorded responses in tests. */
  aiFetch?: typeof fetch;
  /** Overrides how an agent run starts after an upload, so tests can await it. */
  scheduleAgentRun?: (run: () => Promise<void>) => void;
  /** Overrides the clock used for session expiry and credit evaluation, for tests. */
  now?: () => Date;
  /** Overrides the log destination, for tests that inspect log output. */
  logDestination?: DestinationStream;
}

export function createApp({
  database,
  environment,
  authRepository = createPrismaAuthRepository(database),
  adminUsersRepository = createPrismaAdminUsersRepository(database),
  syncStatusRepository = new PrismaErpSyncRepository(database),
  syncHistoryRepository = new PrismaErpSyncRepository(database),
  productRepository = new PrismaProductRepository(database),
  customerRepository = new PrismaCustomerRepository(database),
  orderRepository = new PrismaOrderRepository(database),
  erp,
  refreshCustomer,
  orderTrackingRepository = new PrismaOrderTrackingRepository(database),
  churnRiskRepository = new PrismaChurnRiskRepository(database),
  contractRepository = new PrismaContractRepository(database),
  contractNoticeRepository = new PrismaContractNoticeRepository(database),
  dashboardRepository = new PrismaDashboardRepository(database),
  documentRepository = new PrismaDocumentRepository(database),
  aiFetch = fetch,
  scheduleAgentRun,
  now,
  logDestination,
}: CreateAppOptions): Express {
  const app = express();
  const logger = createLogger(environment, logDestination);
  const openApiDocument = createOpenApiDocument();
  const clock = now ?? (() => new Date());
  const authService = new AuthService({
    repository: authRepository,
    ...(now && { now }),
  });
  const authenticated = requireAuth((token) => authService.authenticate(token));
  const privateLogs = new WeakMap<
    IncomingMessage,
    { path: string; requestId: string }
  >();

  app.disable("x-powered-by");
  // A hop count, never `true`: only the configured proxies are trusted, so a
  // client cannot pick its own IP through X-Forwarded-For.
  app.set("trust proxy", environment.TRUST_PROXY);
  app.use(helmet());
  app.use((request, _response, next) => {
    const path = privateRequestPath(request.path);
    if (path) {
      const requestId = privateRequestIdSchema.safeParse(
        request.headers["x-request-id"],
      );
      privateLogs.set(request, {
        path,
        requestId: requestId.success ? requestId.data : randomUUID(),
      });
    }
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (request, response) => {
        const requestId =
          privateLogs.get(request)?.requestId ??
          request.headers["x-request-id"]?.toString() ??
          randomUUID();
        response.setHeader("x-request-id", requestId);
        return requestId;
      },
      serializers: {
        req: (request: {
          id?: unknown;
          method?: string;
          url?: string;
          raw: IncomingMessage;
        }) => ({
          id: request.id,
          method: request.method,
          url: privateLogs.get(request.raw)?.path ?? loggedUrl(request.url),
        }),
        res: (response: ServerResponse) => ({
          statusCode: response.statusCode,
        }),
      },
      customErrorObject: (
        request,
        response,
        _error,
        value: { res: ServerResponse; err: Error; responseTime: number },
      ) =>
        privateLogs.has(request)
          ? { res: response, responseTime: value.responseTime }
          : value,
    }),
  );
  app.use(
    cors({
      credentials: true,
      origin(origin, callback) {
        callback(null, !origin || environment.corsOrigins.includes(origin));
      },
    }),
  );
  const parseJson = express.json({ limit: "1mb" });
  const limitRequests: RequestHandler =
    environment.NODE_ENV === "test"
      ? (_request, _response, next) => {
          next();
        }
      : rateLimit({
          windowMs: 60_000,
          limit: 100,
          standardHeaders: "draft-8",
          legacyHeaders: false,
        });

  const routes = express.Router();
  routes.use(
    "/users",
    createAdminUsersRouter(
      new AdminUsersService(adminUsersRepository, clock),
      authenticated,
      parseJson,
      limitRequests,
    ),
    // An unmatched account request has already run the common middleware.
    (_request, _response, next) => {
      next("router");
    },
  );
  routes.use(parseJson, limitRequests);

  routes.get("/health/live", (_request, response) =>
    response.json({ status: "ok" }),
  );
  routes.get("/health/ready", async (_request, response) => {
    try {
      await database.$queryRaw`SELECT 1`;
      response.json({ status: "ready" });
    } catch {
      response.status(503).json({ status: "not-ready" });
    }
  });
  routes.get("/openapi.json", (_request, response) =>
    response.json(openApiDocument),
  );
  routes.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  routes.use(
    "/auth",
    createAuthRouter({ service: authService, requireAuth: authenticated }),
  );
  routes.use(
    "/sync",
    createErpSyncRouter({
      repository: syncStatusRepository,
      requireAuth: authenticated,
    }),
    createErpSyncHistoryRouter(syncHistoryRepository, authenticated),
  );

  routes.use(
    "/products",
    createProductsRouter({
      repository: productRepository,
      requireAuth: authenticated,
    }),
  );
  // Building the ERP client sends no request; one client serves the customer
  // refresh (F03) and the order submission (F07).
  const erpClient = createErpClient({
    baseUrl: environment.ERP_BASE_URL,
    apiKey: environment.ERP_API_KEY,
    fetch,
  });
  // The customers module receives the erp-sync refresher by injection, so
  // neither module imports the other (F03, as F06 in order-credit-check.ts).
  const customerRefresh =
    refreshCustomer ??
    createAppCustomerRefresher({ database, erp: erp ?? erpClient, now: clock });
  routes.use(
    "/customers",
    createCustomersRouter({
      service: new CustomerService(customerRepository, customerRefresh),
      requireAuth: authenticated,
      now: clock,
    }),
  );
  const submission = new OrderSubmissionService({
    repository: new PrismaOrderSubmissionRepository(database),
    erp: erpClient,
    refreshCustomer: createAppCustomerRefresher({
      database,
      erp: erpClient,
      now: clock,
    }),
    now: clock,
    replayWindowSeconds: environment.ERP_ORDER_REPLAY_WINDOW_SECONDS,
  });
  const finance = new OrderFinanceService(
    new PrismaOrderFinanceRepository(database),
  );
  routes.use(
    "/alerts",
    createFinanceAlertsRouter({
      finance,
      requireAuth: authenticated,
      now: clock,
    }),
  );
  routes.use(
    "/finance",
    createFinanceRouter({ finance, requireAuth: authenticated, now: clock }),
  );
  routes.use(
    "/orders",
    createOrdersRouter({
      service: new OrderDraftService(orderRepository),
      submission,
      finance,
      tracking: new OrderTrackingService(orderTrackingRepository),
      requireAuth: authenticated,
      now: clock,
    }),
  );
  routes.use(
    "/history-load",
    createHistoryLoadRouter({
      service: new HistoryLoadReportService(
        new PrismaHistoryLoadReportRepository(database),
      ),
      requireAuth: authenticated,
    }),
  );
  routes.use(
    "/contracts",
    createContractsRouter({
      service: new ContractService(contractRepository),
      requireAuth: authenticated,
      now: clock,
    }),
  );
  routes.use(
    "/contract-notices",
    createContractNoticesRouter({
      service: new ContractNoticeService(contractNoticeRepository),
      requireAuth: authenticated,
      now: clock,
    }),
  );

  routes.use(
    "/churn-risks",
    createChurnRisksRouter({
      service: new ChurnRiskService(churnRiskRepository),
      requireAuth: authenticated,
      now: clock,
    }),
  );
  routes.use(
    "/dashboard",
    createDashboardRouter({
      service: new DashboardService(dashboardRepository),
      requireAuth: authenticated,
      now: clock,
    }),
  );

  routes.use(
    "/documents",
    createDocumentsRouter({
      service: new DocumentService({
        repository: documentRepository,
        agent: createAiAgent({
          apiKey: environment.ANTHROPIC_API_KEY,
          model: environment.AI_MODEL ?? DEFAULT_AI_MODEL,
          fetch: aiFetch,
          now: clock,
          budget: {
            limitMicroUsd: Math.round(environment.AI_BUDGET_USD * 1_000_000),
            spentMicroUsd: () =>
              documentRepository.totalEstimatedCostMicroUsd(),
          },
        }),
        now: clock,
        drafts: createDocumentOrderDrafting(orderRepository),
        // In the API process, after the answer (design D6). The run records its
        // own failures; this only catches a database failure while recording.
        schedule:
          scheduleAgentRun ??
          ((run) => {
            void run().catch(() => {
              logger.error(
                { event: "agent-run-unrecorded" },
                "Agent run failed",
              );
            });
          }),
      }),
      requireAuth: authenticated,
    }),
  );

  app.use(routes);
  app.use(notFoundHandler);
  app.use(
    createProblemHandler((request) => {
      const privateLog = privateLogs.get(request);
      if (privateLog?.path === "/auth/login") return privateLog.path;
      return privateLog && `urn:uuid:${privateLog.requestId}`;
    }),
  );

  return app;
}
