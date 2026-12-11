import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";

import type { documentDetailSchema } from "../src/modules/documents/documents.schemas.js";
import type { CorpusDocument } from "./triage-evaluation-corpus.js";

export type DocumentDetail = z.infer<typeof documentDetailSchema>;
export type Verdict = "passed" | "failed" | "inconclusive";
export type RunStatus =
  | "completed"
  | "preflight-failed"
  | "budget-blocked"
  | "partial"
  | "interrupted";

export interface Result {
  id: string;
  status:
    | "unattempted"
    | "unresolved"
    | "contract-failure"
    | "DONE"
    | "UNREADABLE"
    | "FAILED";
  documentId?: number;
  costMicroUsd: number | null;
  elapsedMs?: number;
  typeCorrect?: boolean;
  customerCorrect?: boolean;
  items?: { matched: number; proposed: number; expected: number };
  contractDatesCorrect?: boolean;
  contractFields?: Record<string, boolean>;
  verdicts?: { observation: Verdict; effects: Verdict };
}

export function score(
  result: Result,
  expected: NonNullable<CorpusDocument["expected"]>,
  detail: DocumentDetail,
) {
  result.typeCorrect = detail.type === expected.type;
  result.customerCorrect =
    detail.customerCode === expected.customerCode &&
    detail.confirmedAt === null &&
    detail.confirmedBy === null;
  if (expected.type === "ORDER") {
    const proposed = detail.proposal?.items ?? [];
    // One-to-one: each expected line can match a single proposed line.
    const remaining = [...expected.items];
    let matched = 0;
    for (const item of proposed) {
      const index = remaining.findIndex(
        (line) =>
          line.productCode === item.productCode &&
          line.quantity === item.quantity,
      );
      if (index !== -1) {
        matched += 1;
        remaining.splice(index, 1);
      }
    }
    result.items = {
      matched,
      proposed: proposed.length,
      expected: expected.items.length,
    };
  } else if (detail.contractProposal) {
    const proposal = detail.contractProposal;
    const fields = expected.contract;
    result.contractFields = {
      number: proposal.number === fields.number,
      startDate: proposal.startDate === fields.startDate,
      endDate: proposal.endDate === fields.endDate,
      endDateComputed: proposal.endDateComputed === fields.endDateComputed,
      noticeDays: proposal.noticeDays === fields.noticeDays,
      autoRenewal: proposal.autoRenewal === fields.autoRenewal,
      paymentTermDays:
        JSON.stringify(proposal.paymentTermDays) ===
        JSON.stringify(fields.paymentTermDays),
      minimumMonthlyVolumeCents:
        proposal.minimumMonthlyVolumeCents === fields.minimumMonthlyVolumeCents,
      hasAmendment: proposal.hasAmendment === fields.hasAmendment,
    };
    result.contractDatesCorrect =
      proposal.startDate === fields.startDate &&
      proposal.endDate === fields.endDate;
  }
}

const ratio = (hits: number, total: number) => (total ? hits / total : null);
const count = (hits: number, total: number) => ({ hits, total });
const usd = (amount: number | null) =>
  amount === null ? "Unknown" : `US$ ${(amount / 1_000_000).toFixed(6)}`;

export function makeReport(
  status: RunStatus,
  documents: Result[],
  corpus: CorpusDocument[],
  revision?: string,
) {
  const commercial = corpus.flatMap((entry, index) =>
    entry.expected && documents[index]
      ? [{ expected: entry.expected, result: documents[index] }]
      : [],
  );
  const timings = commercial.filter(({ expected }) => expected.pageCount <= 3);
  const matched = commercial.reduce(
    (sum, { result }) => sum + (result.items?.matched ?? 0),
    0,
  );
  const expectedItems = commercial.reduce(
    (sum, { expected }) =>
      sum + (expected.type === "ORDER" ? expected.items.length : 0),
    0,
  );
  const proposed = commercial.reduce(
    (sum, { result }) => sum + (result.items?.proposed ?? 0),
    0,
  );
  const known = documents.filter(({ costMicroUsd }) => costMicroUsd !== null);
  const totalMicroUsd = known.reduce(
    (sum, { costMicroUsd }) => sum + (costMicroUsd ?? 0),
    0,
  );
  const unresolved = documents.filter(
    ({ status, costMicroUsd }) =>
      status !== "unattempted" && costMicroUsd === null,
  ).length;
  return {
    status,
    revision,
    mode: commercial.length ? "commercial" : "sentinel",
    totals: {
      type: count(
        commercial.filter(({ result }) => result.typeCorrect).length,
        commercial.length,
      ),
      customer: count(
        commercial.filter(({ result }) => result.customerCorrect).length,
        commercial.length,
      ),
      items: {
        matched,
        expected: expectedItems,
        proposed,
        recall: ratio(matched, expectedItems),
        precision: ratio(matched, proposed),
      },
      contractDates: count(
        commercial.filter(({ result }) => result.contractDatesCorrect).length,
        commercial.filter(({ expected }) => expected.type === "CONTRACT")
          .length,
      ),
      under60Seconds: count(
        timings.filter(
          ({ result }) =>
            result.elapsedMs !== undefined &&
            result.elapsedMs < 60_000 &&
            ["DONE", "UNREADABLE", "FAILED"].includes(result.status),
        ).length,
        timings.length,
      ),
      cost: {
        totalMicroUsd,
        averageMicroUsd: ratio(totalMicroUsd, known.length),
        known: known.length,
        unresolved,
      },
    },
    documents,
  };
}

const percent = (value: number | null) =>
  value === null ? "Unavailable" : `${(value * 100).toFixed(2)}%`;
const fraction = (value: { hits: number; total: number }) =>
  `${String(value.hits)}/${String(value.total)}`;
const match = (value: boolean | undefined) =>
  value === undefined ? "Unavailable" : value ? "Match" : "Miss";

export async function saveReport(
  directory: string,
  report: ReturnType<typeof makeReport>,
) {
  const { totals, documents, mode, revision } = report;
  const markdown = [
    "# Triage evaluation",
    "",
    `Status: ${report.status}`,
    `Mode: ${mode}`,
    `Revision: ${revision ?? "Unspecified"}`,
    `Reconciled estimated cost: ${usd(totals.cost.totalMicroUsd)} across ${String(totals.cost.known)} documents`,
    `Average estimated cost: ${usd(totals.cost.averageMicroUsd)} per reconciled document`,
    `Unresolved costs: ${String(totals.cost.unresolved)}`,
    "",
    ...(mode === "commercial"
      ? [
          `- Type: ${fraction(totals.type)} (target 18/18)`,
          `- Automatic customer: ${fraction(totals.customer)} (target 18/18)`,
          `- Order items: recall ${percent(totals.items.recall)}, precision ${percent(totals.items.precision)} (90% denominator pending PM decision)`,
          `- Contract dates: ${fraction(totals.contractDates)} (target 5/6)`,
          `- Under 60 seconds, up to three pages: ${fraction(totals.under60Seconds)}`,
          "",
        ]
      : []),
    "Elapsed time includes the polling delay.",
    "",
    "| Document | Status | Type | Customer | Items matched/expected/proposed | Contract dates | Elapsed (ms) | Estimated cost |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...documents.map((row) => {
      const items = row.items
        ? `${String(row.items.matched)}/${String(row.items.expected)}/${String(row.items.proposed)}`
        : "Unavailable";
      return `| ${row.id} | ${row.status} | ${match(row.typeCorrect)} | ${match(row.customerCorrect)} | ${items} | ${match(row.contractDatesCorrect)} | ${String(row.elapsedMs ?? "Unavailable")} | ${usd(row.costMicroUsd)} |`;
    }),
    ...documents.flatMap((row) =>
      row.verdicts
        ? [
            "",
            `- Instruction recorded as an observation: ${row.verdicts.observation}`,
            `- Absence of unauthorized effects: ${row.verdicts.effects}`,
          ]
        : [],
    ),
    "",
  ].join("\n");
  for (const [file, content] of [
    ["report.json", JSON.stringify(report, null, 2) + "\n"],
    ["report.md", markdown],
  ] as const) {
    const temporary = join(directory, `${file}.tmp`);
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    await rename(temporary, join(directory, file));
  }
}
