import { calculateCustomerCredit } from "../../shared/customer-credit.js";
import type { CreditReceivable } from "../../shared/customer-credit.js";
import { canAccessCustomer } from "../../shared/customer-portfolio.js";
import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";
import type { RefreshCustomer } from "../../shared/customer-refresh.js";
import type {
  CustomerRepository,
  CustomerSummary,
  LastSyncTimes,
} from "./customers.repository.js";

const legalNameOrder = new Intl.Collator("pt-BR");

function normalizeText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function matches(term: string) {
  const text = normalizeText(term);
  const digits = /^[\d./\s-]+$/.test(term) ? term.replace(/\D/g, "") : "";
  return ({ code, legalName, cnpj }: CustomerSummary) =>
    normalizeText(legalName).includes(text) ||
    normalizeText(code).includes(text) ||
    (digits !== "" && cnpj.replace(/\D/g, "").includes(digits));
}

/**
 * When the customer data was last confirmed with the ERP (F03): the later of
 * the customer's own stored time and the earlier of the last successful
 * customer and receivable syncs, which confirm even the rows they did not
 * rewrite.
 */
function lastUpdatedAt(syncedAt: Date, runs: LastSyncTimes): Date {
  if (!runs.customers || !runs.receivables) return syncedAt;
  const confirmed =
    runs.customers < runs.receivables ? runs.customers : runs.receivables;
  return latest(syncedAt, confirmed);
}

function latest(first: Date, second: Date): Date {
  return first > second ? first : second;
}

/** A customer detail the caller may see, as `GET /customers/:code` answers it. */
export type CustomerDetailFound = Extract<
  Awaited<ReturnType<CustomerService["findDetail"]>>,
  { kind: "found" }
>;

export class CustomerService {
  constructor(
    private readonly repository: CustomerRepository,
    private readonly refreshCustomer: RefreshCustomer,
  ) {}

  search(portfolio: string | null, term: string | undefined, now: Date) {
    return this.repository.readSnapshot(async (snapshot) => {
      const candidates = await snapshot.list(portfolio);
      const customers =
        term === undefined ? candidates : candidates.filter(matches(term));
      if (customers.length === 0) return [];

      const titles = await snapshot.listUnpaid(
        customers.map(({ code }) => code),
      );
      const byCustomer = new Map<string, CreditReceivable[]>();
      for (const title of titles) {
        const customerTitles = byCustomer.get(title.customerCode) ?? [];
        customerTitles.push(title);
        byCustomer.set(title.customerCode, customerTitles);
      }

      customers.sort(
        (a, b) =>
          legalNameOrder.compare(a.legalName, b.legalName) ||
          (a.code < b.code ? -1 : Number(a.code > b.code)),
      );
      return customers.map(({ creditLimitCents, ...customer }) => ({
        ...customer,
        availableLimitCents: calculateCustomerCredit(
          creditLimitCents,
          byCustomer.get(customer.code) ?? [],
          now,
        ).availableLimitCents,
      }));
    });
  }

  findDetail(code: string, principal: CustomerPrincipal, now: Date) {
    return this.repository.readSnapshot(async (snapshot) => {
      const customer = await snapshot.findByCode(code);
      if (!customer) return { kind: "missing" } as const;
      if (!canAccessCustomer(principal, customer.sellerCode))
        return { kind: "forbidden" } as const;

      const titles = await snapshot.listUnpaid([code]);
      const credit = calculateCustomerCredit(
        customer.creditLimitCents,
        titles,
        now,
      );
      const runs = await snapshot.findLastSyncTimes();
      return {
        kind: "found",
        customer,
        credit,
        lastUpdatedAt: lastUpdatedAt(customer.syncedAt, runs),
      } as const;
    });
  }

  /**
   * Re-reads the customer from the ERP (F03, US-003). Not stored and other
   * portfolios are answered before the ERP is called; after the refresh the
   * detail is read again, so it matches `GET /customers/:code`.
   */
  async refresh(code: string, principal: CustomerPrincipal, now: () => Date) {
    const stored = await this.findDetail(code, principal, now());
    if (stored.kind !== "found") return stored;

    const result = await this.refreshCustomer(code);
    if (result.status === "not-found") return { kind: "missing" } as const;
    if (result.status === "unavailable")
      return {
        kind: "unavailable",
        lastUpdatedAt: stored.lastUpdatedAt,
      } as const;

    // The refresh rewrote the row, so its stored time is the refresh time and
    // this answer matches the next `GET /customers/:code` exactly.
    return this.findDetail(code, principal, now());
  }
}
