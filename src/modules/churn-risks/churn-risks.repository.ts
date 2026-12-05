import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type { ChurnBand } from "../../shared/database/generated/enums.js";

/** Which customers the listing reads: a portfolio plus the optional filters. */
export interface ChurnRiskScope {
  /** A seller's seller code, or null for every portfolio. */
  portfolio: string | null;
  sellerCode?: string | undefined;
  segment?: string | undefined;
}

/** The latest risk result of an ACTIVE customer, with the customer fields. */
export interface LatestChurnRisk {
  customerCode: string;
  customerName: string;
  segment: string;
  sellerCode: string;
  band: ChurnBand;
  probability: number;
  mainReason: string;
  calculatedAt: Date;
}

export interface PurchaseSummary {
  customerCode: string;
  /** Latest receivable issue date, all time. */
  lastPurchaseAt: Date | null;
  /** Sum of the receivables issued at or after `since`. */
  revenueCents: number;
}

export interface SellerName {
  sellerCode: string;
  name: string;
}

export interface ChurnContactView {
  id: number;
  customerCode: string;
  contactedAt: Date;
  user: { id: number; name: string };
  note: string | null;
}

export interface NewChurnContact {
  customerCode: string;
  userId: number;
  contactedAt: Date;
  note: string | null;
}

export interface ChurnRiskSnapshot {
  /** The latest result of each ACTIVE customer in scope, whatever its band. */
  listLatestRisks(scope: ChurnRiskScope): Promise<LatestChurnRisk[]>;
  /** Customers without receivables may be absent from the result. */
  summarizePurchases(
    customerCodes: string[],
    since: Date,
  ): Promise<PurchaseSummary[]>;
  /** Seller users holding these seller codes, lowest id first. */
  listSellers(sellerCodes: string[]): Promise<SellerName[]>;
  /** Contacts of these customers, newest first; only `userId`'s when given. */
  listContacts(
    customerCodes: string[],
    userId: number | null,
  ): Promise<ChurnContactView[]>;
}

export interface ChurnRiskRepository {
  readSnapshot<T>(
    read: (snapshot: ChurnRiskSnapshot) => Promise<T>,
  ): Promise<T>;
  /** The customer's seller code, or null when the customer does not exist. */
  findCustomerSellerCode(code: string): Promise<string | null>;
  addContact(contact: NewChurnContact): Promise<ChurnContactView>;
}

/**
 * ACTIVE customers matching every condition given. A seller's portfolio and
 * the seller filter are separate conditions, so both must hold.
 */
function customersInScope({
  portfolio,
  sellerCode,
  segment,
}: ChurnRiskScope): Prisma.CustomerWhereInput {
  return {
    status: "ACTIVE",
    AND: [
      ...(portfolio === null ? [] : [{ sellerCode: portfolio }]),
      ...(sellerCode === undefined ? [] : [{ sellerCode }]),
      ...(segment === undefined ? [] : [{ segment }]),
    ],
  };
}

const contactSelect = {
  id: true,
  customerCode: true,
  contactedAt: true,
  note: true,
  user: { select: { id: true, name: true } },
} as const;

export class PrismaChurnRiskRepository implements ChurnRiskRepository {
  constructor(private readonly database: Database) {}

  readSnapshot<T>(
    read: (snapshot: ChurnRiskSnapshot) => Promise<T>,
  ): Promise<T> {
    return this.database.$transaction(
      (tx) =>
        read({
          async listLatestRisks(scope) {
            const latest = await tx.churnRisk.groupBy({
              by: ["customerCode"],
              where: { customer: customersInScope(scope) },
              _max: { calculatedAt: true },
            });
            const keys = latest.flatMap(({ customerCode, _max }) =>
              _max.calculatedAt
                ? [{ customerCode, calculatedAt: _max.calculatedAt }]
                : [],
            );
            if (keys.length === 0) return [];

            const rows = await tx.churnRisk.findMany({
              where: { OR: keys },
              select: {
                customerCode: true,
                band: true,
                probability: true,
                mainReason: true,
                calculatedAt: true,
                customer: {
                  select: { legalName: true, segment: true, sellerCode: true },
                },
              },
            });
            return rows.map(({ customer: owner, ...risk }) => ({
              ...risk,
              customerName: owner.legalName,
              segment: owner.segment,
              sellerCode: owner.sellerCode,
            }));
          },

          async summarizePurchases(customerCodes, since) {
            const lastIssued = await tx.receivable.groupBy({
              by: ["customerCode"],
              where: { customerCode: { in: customerCodes } },
              _max: { issuedAt: true },
            });
            const revenue = await tx.receivable.groupBy({
              by: ["customerCode"],
              where: {
                customerCode: { in: customerCodes },
                issuedAt: { gte: since },
              },
              _sum: { amountCents: true },
            });
            const revenueBy = new Map(
              revenue.map(({ customerCode, _sum }) => [
                customerCode,
                _sum.amountCents ?? 0,
              ]),
            );
            return lastIssued.map(({ customerCode, _max }) => ({
              customerCode,
              lastPurchaseAt: _max.issuedAt,
              revenueCents: revenueBy.get(customerCode) ?? 0,
            }));
          },

          async listSellers(sellerCodes) {
            const users = await tx.user.findMany({
              where: { role: "SELLER", sellerCode: { in: sellerCodes } },
              select: { sellerCode: true, name: true },
              orderBy: { id: "asc" },
            });
            return users.flatMap(({ sellerCode, name }) =>
              sellerCode === null ? [] : [{ sellerCode, name }],
            );
          },

          listContacts(customerCodes, userId) {
            return tx.churnContact.findMany({
              where: {
                customerCode: { in: customerCodes },
                ...(userId !== null && { userId }),
              },
              select: contactSelect,
              orderBy: [{ contactedAt: "desc" }, { id: "desc" }],
            });
          },
        }),
      { isolationLevel: "RepeatableRead" },
    );
  }

  async findCustomerSellerCode(code: string): Promise<string | null> {
    const customer = await this.database.customer.findUnique({
      where: { code },
      select: { sellerCode: true },
    });
    return customer?.sellerCode ?? null;
  }

  addContact(contact: NewChurnContact): Promise<ChurnContactView> {
    return this.database.churnContact.create({
      data: contact,
      select: contactSelect,
    });
  }
}
