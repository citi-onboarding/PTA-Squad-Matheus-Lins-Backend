import { z } from "zod";

export const ERP_BASE_URL = "https://submission-erp.example.test";
export const ERP_API_KEY = "submission-erp-test-placeholder";
export const CUSTOMER_CODE = "C0001";
export const PRODUCT_CODE = "P00001";
export const ERP_UPDATED_AT = "2026-12-01T15:00:00.000Z";
export const INITIAL_PRICE_CENTS = 1_000;
export const ERP_NUMBER = 70_002;

const orderBody = z.strictObject({
  cliente: z.string().min(1),
  itens: z
    .array(
      z.strictObject({
        produto: z.string().min(1),
        quantidade: z.int().min(1).max(9_999),
      }),
    )
    .min(1)
    .max(50),
  referenciaPortal: z.string().min(1).max(64),
});

export interface SubmissionErpCall {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
}

export interface SubmissionErpAttempt {
  key: string;
  rawBody: string;
  body: z.infer<typeof orderBody>;
}

interface SubmissionErpRecord {
  numero: number;
  status: "RECEBIDO";
  cliente: string;
  itens: {
    produto: string;
    descricao: string;
    quantidade: number;
    precoUnitarioCentavos: number;
    subtotalCentavos: number;
  }[];
  valorTotalCentavos: number;
  referenciaPortal: string;
  criadoEm: string;
}

export interface SubmissionErp {
  priceCents: number;
  appliedPriceCents?: number;
  customerStatus: "ATIVO" | "BLOQUEADO" | "INATIVO";
  sellerCode: string;
  creditLimitCents: number;
  openReceivableCents: number;
  customerUnavailable: boolean;
  productActive: boolean;
  productUnavailable: boolean;
  fetch: typeof fetch;
  calls: SubmissionErpCall[];
  creates: SubmissionErpAttempt[];
  orders: Map<string, { record: SubmissionErpRecord; rawBody: string }>;
  onProduct?: () => Promise<void>;
  onCreate?: (
    attempt: SubmissionErpAttempt,
    accept: () => Response,
  ) => Promise<Response> | Response;
}

export function erpProblem(
  status: number,
  detail = "Não foi possível processar a solicitação.",
  headers?: ConstructorParameters<typeof Headers>[0],
): Response {
  const problemHeaders = new Headers(headers);
  problemHeaders.set("content-type", "application/problem+json");

  return Response.json(
    { type: "about:blank", title: detail, status, detail, instance: "/" },
    { status, headers: problemHeaders },
  );
}

export function timeoutError(): DOMException {
  return new DOMException("The ERP response timed out.", "TimeoutError");
}

function page(data: readonly unknown[]) {
  return Response.json({
    dados: data,
    pagina: 1,
    tamanho: 50,
    total: data.length,
    totalPaginas: 1,
  });
}

/**
 * A fetch implementation with no network fallback. Its acceptance ledger keeps
 * the original receipt after a lost response, matching the observed replay.
 */
export function createSubmissionErp(): SubmissionErp {
  const erp: SubmissionErp = {
    priceCents: INITIAL_PRICE_CENTS,
    customerStatus: "ATIVO",
    sellerCode: "V01",
    creditLimitCents: 1_000_000,
    openReceivableCents: 0,
    customerUnavailable: false,
    productActive: true,
    productUnavailable: false,
    calls: [],
    creates: [],
    orders: new Map(),
    fetch,
  };

  async function fetch(
    ...args: Parameters<typeof globalThis.fetch>
  ): Promise<Response> {
    const request = new Request(...args);
    const url = new URL(request.url);
    const { method, headers } = request;
    const path = url.pathname;
    erp.calls.push({ method, path, query: url.searchParams, headers });

    if (url.origin !== ERP_BASE_URL)
      throw new Error("The submission fixture received an unexpected origin.");
    if (headers.get("X-Api-Key") !== ERP_API_KEY)
      return erpProblem(401, "Chave da API ausente ou inválida.");

    if (method === "GET" && path === `/v1/clientes/${CUSTOMER_CODE}`) {
      if (erp.customerUnavailable)
        return erpProblem(503, "ERP indisponível.", { "Retry-After": "0" });
      return Response.json({
        codigo: CUSTOMER_CODE,
        razaoSocial: "Cliente de teste",
        cnpj: "01234567000189",
        cidade: "Recife",
        uf: "PE",
        segmento: "Industrial",
        limiteCreditoCentavos: erp.creditLimitCents,
        vendedor: erp.sellerCode,
        dataCadastro: "2024-01-12",
        status: erp.customerStatus,
        atualizadoEm: ERP_UPDATED_AT,
      });
    }

    if (method === "GET" && path === "/v1/titulos") {
      const customer = url.searchParams.get("cliente");
      if (
        erp.openReceivableCents === 0 ||
        (customer !== null && customer !== CUSTOMER_CODE)
      )
        return page([]);
      return page([
        {
          numero: 9_004,
          cliente: CUSTOMER_CODE,
          pedidoErp: 69_997,
          parcela: "1/1",
          valorCentavos: erp.openReceivableCents,
          emissao: "2026-11-27",
          vencimento: "2026-12-27",
          pagamento: null,
          status: "EM_ABERTO",
          atualizadoEm: ERP_UPDATED_AT,
        },
      ]);
    }

    if (method === "GET" && path === `/v1/produtos/${PRODUCT_CODE}`) {
      await erp.onProduct?.();
      if (erp.productUnavailable)
        return erpProblem(503, "ERP indisponível.", { "Retry-After": "0" });
      return Response.json({
        codigo: PRODUCT_CODE,
        descricao: "Produto de teste",
        categoria: "Elétricos",
        unidade: "UN",
        precoTabelaCentavos: erp.priceCents,
        ativo: erp.productActive,
        atualizadoEm: ERP_UPDATED_AT,
      });
    }

    if (path === "/v1/pedidos" && method === "GET")
      return page([...erp.orders.values()].map(({ record }) => record));

    if (path === "/v1/pedidos" && method === "POST") {
      const key = headers.get("Idempotency-Key");
      if (!key) return erpProblem(400, "Cabeçalho Idempotency-Key ausente.");
      const rawBody = await request.text();
      const parsed = orderBody.safeParse(JSON.parse(rawBody));
      if (!parsed.success) return erpProblem(422, "Pedido inválido.");

      const attempt = { key, rawBody, body: parsed.data };
      erp.creates.push(attempt);
      const accept = () => acceptOrder(attempt);
      return erp.onCreate ? erp.onCreate(attempt, accept) : accept();
    }

    throw new Error(
      `Unexpected submission ERP HTTP request: ${method} ${path}.`,
    );
  }

  function acceptOrder({ key, rawBody, body }: SubmissionErpAttempt): Response {
    const previous = erp.orders.get(key);
    if (previous) {
      return previous.rawBody === rawBody
        ? Response.json(previous.record, { status: 201 })
        : erpProblem(409, "Conflito de idempotência");
    }

    const price = erp.appliedPriceCents ?? erp.priceCents;
    const items = body.itens.map(({ produto, quantidade }) => ({
      produto,
      descricao: "Produto de teste",
      quantidade,
      precoUnitarioCentavos: price,
      subtotalCentavos: price * quantidade,
    }));
    const record: SubmissionErpRecord = {
      numero: ERP_NUMBER + erp.orders.size,
      status: "RECEBIDO",
      cliente: body.cliente,
      itens: items,
      valorTotalCentavos: items.reduce(
        (total, item) => total + item.subtotalCentavos,
        0,
      ),
      referenciaPortal: body.referenciaPortal,
      criadoEm: new Date(
        Date.parse(ERP_UPDATED_AT) + erp.orders.size * 1_000,
      ).toISOString(),
    };

    erp.orders.set(key, { rawBody, record });
    return Response.json(record, { status: 201 });
  }

  return erp;
}
