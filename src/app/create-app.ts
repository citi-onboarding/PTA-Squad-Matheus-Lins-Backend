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
import { PrismaCustomerRepository } from "../modules/customers/customers.repository.js";
import type { CustomerRepository } from "../modules/customers/customers.repository.js";
import { createCustomersRouter } from "../modules/customers/customers.routes.js";
import { CustomerService } from "../modules/customers/customers.service.js";
import { PrismaOrderSubmissionRepository } from "../modules/orders/order-submission.repository.js";
import { OrderSubmissionService } from "../modules/orders/order-submission.service.js";
import { PrismaOrderTrackingRepository } from "../modules/orders/order-tracking.repository.js";
import type { OrderTrackingRepository } from "../modules/orders/order-tracking.repository.js";
import { OrderTrackingService } from "../modules/orders/order-tracking.service.js";
import { PrismaOrderRepository } from "../modules/orders/orders.repository.js";
import type { OrderRepository } from "../modules/orders/orders.repository.js";
import { createOrdersRouter } from "../modules/orders/orders.routes.js";
import { OrderDraftService } from "../modules/orders/orders.service.js";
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
import type { Environment } from "../shared/config/env.js";
import type { Database } from "../shared/database/create-database.js";
import { createErpClient } from "../shared/erp/erp-client.js";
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
  /** Overrides the Prisma repository behind the order listing and history, for tests. */
  orderTrackingRepository?: OrderTrackingRepository;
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
  orderTrackingRepository = new PrismaOrderTrackingRepository(database),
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
          url: privateLogs.get(request.raw)?.path ?? request.url,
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
  routes.use(
    "/customers",
    createCustomersRouter({
      service: new CustomerService(customerRepository),
      requireAuth: authenticated,
      now: now ?? (() => new Date()),
    }),
  );
  const erp = createErpClient({
    baseUrl: environment.ERP_BASE_URL,
    apiKey: environment.ERP_API_KEY,
    fetch,
  });
  const submission = new OrderSubmissionService({
    repository: new PrismaOrderSubmissionRepository(database),
    erp,
    refreshCustomer: createAppCustomerRefresher({ database, erp, now: clock }),
    now: clock,
    replayWindowSeconds: environment.ERP_ORDER_REPLAY_WINDOW_SECONDS,
  });
  routes.use(
    "/orders",
    createOrdersRouter({
      service: new OrderDraftService(orderRepository),
      submission,
      tracking: new OrderTrackingService(orderTrackingRepository),
      requireAuth: authenticated,
      now: clock,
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
