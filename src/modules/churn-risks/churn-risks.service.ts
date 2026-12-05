import {
  canAccessCustomer,
  customerPortfolio,
} from "../../shared/customer-portfolio.js";
import type { CustomerPrincipal } from "../../shared/customer-portfolio.js";
import type { ChurnBand } from "../../shared/database/generated/enums.js";
import type {
  ChurnContactView,
  ChurnRiskRepository,
  LatestChurnRisk,
} from "./churn-risks.repository.js";

/** Bands listed when the request names none (F27). */
export const DEFAULT_CHURN_BANDS: readonly ChurnBand[] = ["HIGH", "MEDIUM"];

export interface ChurnRiskFilters {
  band?: ChurnBand | undefined;
  sellerCode?: string | undefined;
  segment?: string | undefined;
}

export interface ChurnRiskItem extends LatestChurnRisk {
  sellerName: string | null;
  lastPurchaseAt: Date | null;
  revenueLast12MonthsCents: number;
  lastContact: Omit<ChurnContactView, "id" | "customerCode"> | null;
}

export type ContactResult =
  { kind: "recorded"; contact: ChurnContactView } | { kind: "missing" };

/** Thrown when the session has no portfolio to read (admin, seller without code). */
export class ChurnAccessDenied extends Error {
  constructor() {
    super("Churn risk access is denied.");
    this.name = "ChurnAccessDenied";
  }
}

function portfolioOf(principal: CustomerPrincipal): string | null {
  const portfolio = customerPortfolio(principal);
  if (portfolio === undefined) throw new ChurnAccessDenied();
  return portfolio;
}

/** The start of the 12 months that end at `now`. */
export function revenueWindowStart(now: Date): Date {
  const since = new Date(now);
  since.setUTCFullYear(since.getUTCFullYear() - 1);
  return since;
}

function byRisk(a: LatestChurnRisk, b: LatestChurnRisk): number {
  if (a.probability !== b.probability) return b.probability - a.probability;
  if (a.customerCode === b.customerCode) return 0;
  return a.customerCode < b.customerCode ? -1 : 1;
}

/** Customers at risk and their contacts (F27, US-027, RN-08). */
export class ChurnRiskService {
  constructor(private readonly repository: ChurnRiskRepository) {}

  /**
   * The latest result of each active customer in the user's portfolio; the
   * band filter applies to that latest result, so an older band never counts.
   */
  list(
    principal: CustomerPrincipal,
    { band, sellerCode, segment }: ChurnRiskFilters,
    now: Date,
  ): Promise<ChurnRiskItem[]> {
    const portfolio = portfolioOf(principal);
    const bands = band ? [band] : DEFAULT_CHURN_BANDS;

    return this.repository.readSnapshot(async (snapshot) => {
      const risks = (
        await snapshot.listLatestRisks({ portfolio, sellerCode, segment })
      )
        .filter((risk) => bands.includes(risk.band))
        .sort(byRisk);
      if (risks.length === 0) return [];

      const customerCodes = risks.map(({ customerCode }) => customerCode);
      const sellerCodes = [...new Set(risks.map((risk) => risk.sellerCode))];
      // A seller sees only the contacts they recorded (meeting 2026-12-02).
      const contactsBy = principal.role === "SELLER" ? principal.id : null;
      const purchases = await snapshot.summarizePurchases(
        customerCodes,
        revenueWindowStart(now),
      );
      const sellers = await snapshot.listSellers(sellerCodes);
      const contacts = await snapshot.listContacts(customerCodes, contactsBy);

      const purchaseBy = new Map(purchases.map((p) => [p.customerCode, p]));
      const sellerName = new Map<string, string>();
      for (const seller of sellers)
        if (!sellerName.has(seller.sellerCode))
          sellerName.set(seller.sellerCode, seller.name);
      const contactBy = new Map<string, ChurnContactView>();
      for (const contact of contacts)
        if (!contactBy.has(contact.customerCode))
          contactBy.set(contact.customerCode, contact);

      return risks.map((risk) => {
        const purchase = purchaseBy.get(risk.customerCode);
        const contact = contactBy.get(risk.customerCode);
        return {
          ...risk,
          sellerName: sellerName.get(risk.sellerCode) ?? null,
          lastPurchaseAt: purchase?.lastPurchaseAt ?? null,
          revenueLast12MonthsCents: purchase?.revenueCents ?? 0,
          lastContact: contact
            ? {
                contactedAt: contact.contactedAt,
                user: contact.user,
                note: contact.note,
              }
            : null,
        };
      });
    });
  }

  /**
   * Appends a contact at `now`. An unknown customer and one outside a
   * seller's portfolio look the same (404), so codes cannot be probed.
   */
  async recordContact(
    principal: CustomerPrincipal,
    customerCode: string,
    note: string | null,
    now: Date,
  ): Promise<ContactResult> {
    portfolioOf(principal);
    const sellerCode =
      await this.repository.findCustomerSellerCode(customerCode);
    if (sellerCode === null || !canAccessCustomer(principal, sellerCode))
      return { kind: "missing" };

    const contact = await this.repository.addContact({
      customerCode,
      userId: principal.id,
      contactedAt: now,
      note,
    });
    return { kind: "recorded", contact };
  }
}
