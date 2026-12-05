import { calculateCustomerCredit } from "../../shared/customer-credit.js";
import type { CreditReceivable } from "../../shared/customer-credit.js";
import { canAccessCustomer } from "../../shared/customer-portfolio.js";
import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";
import type {
  CustomerRepository,
  CustomerSummary,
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

export class CustomerService {
  constructor(private readonly repository: CustomerRepository) {}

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
      const churnRisk = await snapshot.findLatestChurnRisk(code);
      return { kind: "found", customer, credit, churnRisk } as const;
    });
  }
}
