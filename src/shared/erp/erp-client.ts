import type { z } from "zod";

import {
  erpCreateOrderBodySchema,
  erpCustomerSchema,
  erpOrderSchema,
  erpPageSchema,
  erpProblemSchema,
  erpProductSchema,
  erpReceivableSchema,
} from "./erp-schemas.js";
import type {
  ErpCustomer,
  ErpOrder,
  ErpPage,
  ErpProduct,
  ErpReceivable,
} from "./erp-schemas.js";
import { ErpOrderRefusedError, ErpRequestError } from "./erp-errors.js";
import { withRetry } from "./with-retry.js";

export interface ErpClientDependencies {
  baseUrl: string;
  apiKey: string;
  fetch: typeof fetch;
}

export interface ErpListOptions {
  /** Only records changed after this ISO date or date-time (`atualizadoDesde`). */
  updatedSince?: string;
}

export interface ErpReceivableListOptions extends ErpListOptions {
  /** Only receivables of this customer code (`cliente`). */
  customer?: string;
}

export interface ErpRejectedRecord {
  /** `codigo` or `numero` of the record, when it could be read. */
  key: string | number | undefined;
  page: number;
  issues: { path: string; message: string }[];
}

export interface ErpListing<T> {
  items: T[];
  rejected: ErpRejectedRecord[];
}

/** Outcome of looking up one customer by code. */
export type ErpCustomerLookup =
  | { status: "found"; customer: ErpCustomer }
  | { status: "not-found" }
  | { status: "invalid"; issues: { path: string; message: string }[] };

export interface ErpClient {
  listCustomers(options?: ErpListOptions): Promise<ErpListing<ErpCustomer>>;
  listProducts(options?: ErpListOptions): Promise<ErpListing<ErpProduct>>;
  listReceivables(
    options?: ErpReceivableListOptions,
  ): Promise<ErpListing<ErpReceivable>>;
  getCustomer(code: string): Promise<ErpCustomerLookup>;
}

export interface ErpSubmissionClient {
  getProduct(code: string): Promise<ErpProduct | null>;
  createOrder(
    key: string,
    payload: string,
    beforeAttempt?: () => void | Promise<void>,
  ): Promise<ErpOrder>;
}

interface OrderRequest {
  key: string;
  payload: string;
  firstAttempt: boolean;
}

const PAGE_SIZE = 50;

/** ERP query parameters of a listing (Portuguese names, as the ERP expects). */
type ErpQueryFilters = Partial<
  Record<"atualizadoDesde" | "cliente", string | undefined>
>;
const TIMEOUT_MILLISECONDS = 60_000;

function readRetryAfterSeconds(response: Response): number | undefined {
  const value = response.headers.get("Retry-After")?.trim();
  return value && /^\d+$/.test(value) ? Number(value) : undefined;
}

/** Builds the error for a non-2xx response; keeps only Problem fields, never the body. */
async function toHttpError(
  response: Response,
  firstOrderAttempt: boolean,
): Promise<ErpRequestError> {
  let body: unknown;
  try {
    body = JSON.parse(await response.text());
  } catch {
    body = undefined;
  }
  const problem = erpProblemSchema.safeParse(body);
  if (
    firstOrderAttempt &&
    response.status === 422 &&
    problem.success &&
    problem.data.status === 422
  ) {
    return new ErpOrderRefusedError(problem.data.detail);
  }

  return new ErpRequestError({
    kind: "http",
    status: response.status,
    detail: problem.success ? problem.data.detail : undefined,
    erros: problem.success ? problem.data.erros : undefined,
    retryAfterSeconds: readRetryAfterSeconds(response),
  });
}

/** A single-record answer must be a JSON object; anything else is malformed. */
function isJsonObject(body: unknown): body is Record<string, unknown> {
  return typeof body === "object" && body !== null && !Array.isArray(body);
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

/** Describes one ERP listing route: where it lives, how to validate it, how to name a record. */
interface ErpResource<T> {
  path: string;
  schema: z.ZodType<T>;
  readKey: (record: unknown) => string | number | undefined;
}

function readField(record: unknown, field: string): unknown {
  return typeof record === "object" && record !== null
    ? (record as Record<string, unknown>)[field]
    : undefined;
}

function readStringField(field: string) {
  return (record: unknown) => {
    const value = readField(record, field);
    return typeof value === "string" ? value : undefined;
  };
}

function readNumberField(field: string) {
  return (record: unknown) => {
    const value = readField(record, field);
    return typeof value === "number" ? value : undefined;
  };
}

const customers: ErpResource<ErpCustomer> = {
  path: "/v1/clientes",
  schema: erpCustomerSchema,
  readKey: readStringField("codigo"),
};

const products: ErpResource<ErpProduct> = {
  path: "/v1/produtos",
  schema: erpProductSchema,
  readKey: readStringField("codigo"),
};

const receivables: ErpResource<ErpReceivable> = {
  path: "/v1/titulos",
  schema: erpReceivableSchema,
  readKey: readNumberField("numero"),
};

/** Adds a record to `items` when valid, or to `rejected` with its key and issues only. */
function collectRecord<T>(
  resource: ErpResource<T>,
  record: unknown,
  page: number,
  listing: ErpListing<T>,
): void {
  const parsed = resource.schema.safeParse(record);
  if (parsed.success) {
    listing.items.push(parsed.data);
    return;
  }
  listing.rejected.push({
    key: resource.readKey(record),
    page,
    issues: toIssues(parsed.error),
  });
}

/** Keeps only the path and message of each Zod issue, never the input value. */
function toIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

export function createErpClient({
  baseUrl,
  apiKey,
  fetch: fetchImplementation,
}: ErpClientDependencies): ErpClient & ErpSubmissionClient {
  const root = baseUrl.replace(/\/+$/, "");

  /** One authenticated ERP call; returns the parsed JSON body, or `undefined` when it is not JSON. */
  async function request(
    url: URL,
    order?: OrderRequest,
  ): Promise<{ status: number; body: unknown }> {
    let response: Response;
    try {
      response = await fetchImplementation(url, {
        ...(order && {
          method: "POST",
          body: order.payload,
          redirect: "error",
        }),
        headers: {
          "X-Api-Key": apiKey,
          Accept: "application/json",
          ...(order && {
            "Content-Type": "application/json",
            "Idempotency-Key": order.key,
          }),
        },
        signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS),
      });
    } catch (error) {
      throw new ErpRequestError({
        kind: isTimeout(error) ? "timeout" : "network",
      });
    }

    if (!response.ok) {
      throw await toHttpError(response, order?.firstAttempt === true);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    return { status: response.status, body };
  }

  async function fetchPage(
    path: string,
    page: number,
    filters: ErpQueryFilters,
  ): Promise<ErpPage> {
    const url = new URL(`${root}${path}`);
    url.searchParams.set("pagina", String(page));
    url.searchParams.set("tamanho", String(PAGE_SIZE));
    for (const [name, value] of Object.entries(filters)) {
      if (value !== undefined) url.searchParams.set(name, value);
    }

    const { status, body } = await request(url);
    const envelope = erpPageSchema.safeParse(body);
    if (!envelope.success) {
      throw new ErpRequestError({ kind: "malformed", status });
    }
    return envelope.data;
  }

  async function getCustomer(code: string): Promise<ErpCustomerLookup> {
    const url = new URL(`${root}/v1/clientes/${encodeURIComponent(code)}`);
    let body: unknown;
    try {
      body = await withRetry(async () => {
        const answer = await request(url);
        if (!isJsonObject(answer.body)) {
          throw new ErpRequestError({
            kind: "malformed",
            status: answer.status,
          });
        }
        return answer.body;
      });
    } catch (error) {
      if (error instanceof ErpRequestError && error.status === 404) {
        return { status: "not-found" };
      }
      throw error;
    }

    const parsed = erpCustomerSchema.safeParse(body);
    if (!parsed.success) {
      return { status: "invalid", issues: toIssues(parsed.error) };
    }
    return { status: "found", customer: parsed.data };
  }

  async function getProduct(code: string): Promise<ErpProduct | null> {
    const url = new URL(`${root}${products.path}/${encodeURIComponent(code)}`);
    try {
      return await withRetry(async () => {
        const { body, status } = await request(url);
        const parsed = erpProductSchema.safeParse(body);
        if (!parsed.success || parsed.data.codigo !== code) {
          throw new ErpRequestError({ kind: "malformed", status });
        }
        return parsed.data;
      });
    } catch (error) {
      if (error instanceof ErpRequestError && error.status === 404) return null;
      throw error;
    }
  }

  async function createOrder(
    key: string,
    payload: string,
    beforeAttempt?: () => void | Promise<void>,
  ): Promise<ErpOrder> {
    let orderBody: unknown;
    try {
      orderBody = JSON.parse(payload);
    } catch {
      throw new ErpRequestError({ kind: "malformed" });
    }
    if (!key.trim() || !erpCreateOrderBodySchema.safeParse(orderBody).success) {
      throw new ErpRequestError({ kind: "malformed" });
    }

    const url = new URL(`${root}/v1/pedidos`);
    let attempts = 0;
    return withRetry(async () => {
      await beforeAttempt?.();
      // Only the first response can establish this call failed before any prior acceptance.
      const { body, status } = await request(url, {
        key,
        payload,
        firstAttempt: attempts++ === 0,
      });
      const parsed = erpOrderSchema.safeParse(body);
      if (status !== 201 || !parsed.success) {
        throw new ErpRequestError({ kind: "malformed", status });
      }
      return parsed.data;
    });
  }

  async function list<T>(
    resource: ErpResource<T>,
    filters: ErpQueryFilters,
  ): Promise<ErpListing<T>> {
    const listing: ErpListing<T> = { items: [], rejected: [] };
    let totalPages = 1;

    for (let page = 1; page <= totalPages; page += 1) {
      const envelope = await withRetry(() =>
        fetchPage(resource.path, page, filters),
      );
      totalPages = envelope.totalPaginas;
      for (const record of envelope.dados) {
        collectRecord(resource, record, page, listing);
      }
    }

    return listing;
  }

  return {
    listCustomers: (options = {}) =>
      list(customers, { atualizadoDesde: options.updatedSince }),
    listProducts: (options = {}) =>
      list(products, { atualizadoDesde: options.updatedSince }),
    listReceivables: (options = {}) =>
      list(receivables, {
        atualizadoDesde: options.updatedSince,
        cliente: options.customer,
      }),
    getCustomer,
    getProduct,
    createOrder,
  };
}
