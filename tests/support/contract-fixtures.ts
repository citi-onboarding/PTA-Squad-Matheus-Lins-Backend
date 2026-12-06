/**
 * The 6 sample supply contracts of the client materials
 * (Materiais-desafio-DistriLux.zip) and their answer key on 2026-12-03 in
 * Recife (F21, US-021, RN-11). Customer codes are fictional.
 */

/** 2026-12-03 12:00 in Recife. */
export const contractEvaluationTime = () =>
  new Date("2026-12-03T15:00:00.000Z");

export interface ContractBody {
  number: string;
  customerCode: string;
  startDate: string;
  endDate: string;
  noticeDays: number;
  autoRenewal: boolean;
  paymentTermDays: number[];
  minimumMonthlyVolumeCents: number;
  hasAmendment: boolean;
  documentId?: number | null;
}

export const sampleCustomers = [
  { code: "CLI-BELO", legalName: "Materiais Belo Jardim S.A." },
  { code: "CLI-MARACATU", legalName: "Construtora Maracatu Ltda" },
  { code: "CLI-IPOJUCA", legalName: "Construções Ipojuca S.A." },
  { code: "CLI-SOBRAL", legalName: "Construções Sobral S.A." },
  { code: "CLI-PALMARES", legalName: "Serviços Elétricos Palmares Ltda" },
  { code: "CLI-SURUBIM", legalName: "Comercial Surubim Ltda" },
] as const;

/** In the order the contracts arrived, not the listing order. */
export const sampleContracts: ContractBody[] = [
  {
    // "12 months from signature" (2025-12-10); the answer key ends it on 2026-12-09.
    number: "CF-2025-019",
    customerCode: "CLI-IPOJUCA",
    startDate: "2025-12-10",
    endDate: "2026-12-09",
    noticeDays: 15,
    autoRenewal: false,
    paymentTermDays: [28],
    minimumMonthlyVolumeCents: 3_500_000,
    hasAmendment: false,
  },
  {
    number: "CF-2025-011",
    customerCode: "CLI-BELO",
    startDate: "2025-11-01",
    endDate: "2026-10-31",
    noticeDays: 30,
    autoRenewal: false,
    paymentTermDays: [30, 60],
    minimumMonthlyVolumeCents: 7_000_000,
    hasAmendment: false,
  },
  {
    number: "CF-2025-014",
    customerCode: "CLI-MARACATU",
    startDate: "2025-12-01",
    endDate: "2026-11-30",
    noticeDays: 30,
    autoRenewal: false,
    paymentTermDays: [30, 60, 90],
    minimumMonthlyVolumeCents: 4_000_000,
    hasAmendment: false,
  },
  {
    // The first amendment extends the term to 2027-05-15 and the volume to R$ 55.000,00.
    number: "CF-2025-016",
    customerCode: "CLI-SURUBIM",
    startDate: "2025-11-16",
    endDate: "2027-05-15",
    noticeDays: 30,
    autoRenewal: false,
    paymentTermDays: [30, 60],
    minimumMonthlyVolumeCents: 5_500_000,
    hasAmendment: true,
  },
  {
    number: "CF-2026-002",
    customerCode: "CLI-SOBRAL",
    startDate: "2026-01-15",
    endDate: "2027-01-14",
    noticeDays: 30,
    autoRenewal: false,
    paymentTermDays: [30, 60],
    minimumMonthlyVolumeCents: 6_000_000,
    hasAmendment: false,
  },
  {
    number: "CF-2026-005",
    customerCode: "CLI-PALMARES",
    startDate: "2026-03-01",
    endDate: "2027-02-28",
    noticeDays: 60,
    autoRenewal: true,
    paymentTermDays: [30, 60, 90],
    minimumMonthlyVolumeCents: 5_000_000,
    hasAmendment: false,
  },
];

/** The sample contract with this number; throws for an unknown one. */
export function sampleContract(number: string): ContractBody {
  const contract = sampleContracts.find((sample) => sample.number === number);
  if (!contract) throw new Error(`Unknown sample contract ${number}.`);
  return contract;
}

/** Listing order and state on 2026-12-03: number, notice deadline, state. */
export const sampleAnswerKey = [
  ["CF-2025-011", "2026-10-01", "EXPIRED"],
  ["CF-2025-014", "2026-10-31", "EXPIRED"],
  ["CF-2025-019", "2026-11-24", "NOTICE_OVERDUE"],
  ["CF-2026-002", "2026-12-15", "NOTICE_DUE"],
  ["CF-2026-005", "2026-12-30", "NOTICE_DUE"],
  ["CF-2025-016", "2027-04-15", "ON_TIME"],
] as const;
