import type { Database } from "../../shared/database/create-database.js";
import type {
  ChurnBand,
  CustomerStatus,
} from "../../shared/database/generated/enums.js";

/** Marks every sample row so it can never pass for a model result. */
export const SAMPLE_MODEL_VERSION = "local-sample";

export interface SampleCustomer {
  code: string;
  status: CustomerStatus;
}

export interface SampleChurnRisk {
  customerCode: string;
  calculatedAt: Date;
  probability: number;
  band: ChurnBand;
  mainReason: string;
  modelVersion: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const BANDS: readonly ChurnBand[] = ["HIGH", "MEDIUM", "LOW"];

/** Probability floor and spread of each band, and the reason shown for it. */
const SAMPLE_BY_BAND: Record<
  ChurnBand,
  { floor: number; spread: number; reason: string }
> = {
  HIGH: { floor: 0.7, spread: 25, reason: "Sem compras há mais de 60 dias" },
  MEDIUM: {
    floor: 0.4,
    spread: 30,
    reason: "Queda no valor comprado nos últimos 90 dias",
  },
  LOW: {
    floor: 0.05,
    spread: 35,
    reason: "Compras regulares nos últimos 90 dias",
  },
};

/** Throws when sample data would reach production. */
export function assertSampleAllowed(nodeEnv: string | undefined): void {
  if (nodeEnv === "production")
    throw new Error("Sample churn data never runs in production.");
}

/**
 * Monday 09:00 UTC (06:00 in Recife) of the week of `now`, never after it, so
 * every run in the same week writes the same calculation times.
 */
function weekAnchor(now: Date): Date {
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  const anchor = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - daysSinceMonday,
      9,
    ),
  );
  return anchor > now ? new Date(anchor.getTime() - WEEK_MS) : anchor;
}

function sampleRisk(
  customerCode: string,
  band: ChurnBand,
  seed: number,
  calculatedAt: Date,
): SampleChurnRisk {
  const { floor, spread, reason } = SAMPLE_BY_BAND[band];
  return {
    customerCode,
    calculatedAt,
    probability: Math.round((floor + ((seed * 7) % spread) / 100) * 100) / 100,
    band,
    mainReason: reason,
    modelVersion: SAMPLE_MODEL_VERSION,
  };
}

/** Two results per ACTIVE customer, one week apart, with every band among the latest. */
export function buildSampleChurnRisks(
  customers: SampleCustomer[],
  now: Date,
): SampleChurnRisk[] {
  const latestAt = weekAnchor(now);
  const previousAt = new Date(latestAt.getTime() - WEEK_MS);
  return customers
    .filter(({ status }) => status === "ACTIVE")
    .map(({ code }) => code)
    .sort()
    .flatMap((code, index) => [
      sampleRisk(code, BANDS[(index + 1) % 3] ?? "LOW", index + 3, previousAt),
      sampleRisk(code, BANDS[index % 3] ?? "LOW", index, latestAt),
    ]);
}

/** Writes the sample results; returns how many results it wrote or kept. */
export async function seedChurnSample(
  database: Database,
  { nodeEnv, now }: { nodeEnv: string | undefined; now: Date },
): Promise<number> {
  assertSampleAllowed(nodeEnv);
  const customers = await database.customer.findMany({
    where: { status: "ACTIVE" },
    select: { code: true, status: true },
  });
  const risks = buildSampleChurnRisks(customers, now);
  await database.$transaction(
    risks.map((risk) =>
      database.churnRisk.upsert({
        where: {
          customerCode_calculatedAt: {
            customerCode: risk.customerCode,
            calculatedAt: risk.calculatedAt,
          },
        },
        create: risk,
        update: {},
      }),
    ),
  );
  return risks.length;
}
