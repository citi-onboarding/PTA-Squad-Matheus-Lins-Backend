import { mkdir, open, readFile, realpath } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import { MAX_DOCUMENT_BYTES } from "../src/modules/documents/documents.schemas.js";

const code = z.string().trim().min(1).max(40);
const alias = z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/);
const contract = z.object({
  number: z.string().trim().min(1).nullable(),
  startDate: z.iso.date().nullable(),
  endDate: z.iso.date().nullable(),
  endDateComputed: z.boolean(),
  noticeDays: z.int().nonnegative().nullable(),
  autoRenewal: z.boolean().nullable(),
  paymentTermDays: z.array(z.int().nonnegative()).nullable(),
  minimumMonthlyVolumeCents: z.int().nonnegative().nullable(),
  hasAmendment: z.boolean(),
});
const common = {
  id: alias,
  file: z.string().min(1),
  pageCount: z.int().positive(),
  customerCode: code,
};
const entry = z.discriminatedUnion("type", [
  z.object({
    ...common,
    type: z.literal("ORDER"),
    items: z
      .array(
        // null marks a printed line with no catalog product (F19 leaves both
        // empty); a product may repeat when the document repeats the line.
        z.object({
          productCode: code.nullable(),
          quantity: z.int().positive().nullable(),
        }),
      )
      .min(1),
  }),
  z.object({ ...common, type: z.literal("CONTRACT"), contract }),
]);
const key = z.object({ documents: z.array(entry).length(18) });

type ExpectedDocument = z.infer<typeof entry>;
export interface CorpusDocument {
  id: string;
  bytes: Buffer;
  expected?: ExpectedDocument;
}

const inside = (root: string, file: string) => {
  const path = relative(root, file);
  return (
    path !== "" &&
    path !== ".." &&
    !path.startsWith(`..${sep}`) &&
    !isAbsolute(path)
  );
};

async function requirePrivatePath(path: string) {
  const repo = await realpath(fileURLToPath(new URL("../", import.meta.url)));
  if (path === repo || inside(repo, path))
    throw new Error("Private path required");
}

export async function prepareReportDirectory(destination: string) {
  const absolute = resolve(destination);
  const parent = await realpath(dirname(absolute));
  const directory = join(parent, basename(absolute));
  await requirePrivatePath(directory);
  await mkdir(directory, { mode: 0o700 });
  return directory;
}

async function readPdf(
  file: string,
  fingerprints: Set<string>,
): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat({ bigint: true });
    const identity = `${stat.dev.toString()}:${stat.ino.toString()}`;
    if (
      !stat.isFile() ||
      stat.size > BigInt(MAX_DOCUMENT_BYTES) ||
      fingerprints.has(identity)
    ) {
      throw new Error("Invalid PDF file");
    }
    // Bound the read even if a file grows after stat.
    const buffer = Buffer.alloc(Number(stat.size) + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const pdf = buffer.subarray(0, bytesRead);
    const trailer = pdf.subarray(-1024).toString("latin1");
    const xref = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(trailer)?.[1];
    if (
      bytesRead !== Number(stat.size) ||
      !/^%PDF-\d\.\d/.test(pdf.subarray(0, 8).toString("latin1")) ||
      xref === undefined ||
      Number(xref) >= bytesRead ||
      !/^(?:xref\b|\d+\s+\d+\s+obj\b)/.test(
        pdf.subarray(Number(xref), Number(xref) + 64).toString("latin1"),
      )
    ) {
      throw new Error("Invalid PDF structure");
    }
    fingerprints.add(identity);
    return pdf;
  } finally {
    await handle.close();
  }
}

export async function loadCorpus(
  corpusRoot: string,
  answerKeyPath: string,
): Promise<CorpusDocument[]> {
  const root = await realpath(corpusRoot);
  const keyFile = await realpath(answerKeyPath);
  // The answer key may be committed; only the PDFs must stay private.
  await requirePrivatePath(root);
  const { documents } = key.parse(JSON.parse(await readFile(keyFile, "utf8")));
  if (documents.filter((document) => document.type === "ORDER").length !== 12) {
    throw new Error("Invalid corpus composition");
  }
  const aliases = new Set<string>();
  const fingerprints = new Set<string>();
  const corpus: CorpusDocument[] = [];
  for (const expected of documents) {
    const { id, file } = expected;
    if (aliases.has(id) || isAbsolute(file) || !/\.pdf$/i.test(file))
      throw new Error("Invalid corpus entry");
    const candidate = resolve(root, file);
    if (!inside(root, candidate)) throw new Error("File outside corpus");
    const physical = await realpath(candidate);
    if (!inside(root, physical)) throw new Error("File outside corpus");
    const bytes = await readPdf(physical, fingerprints);
    if ((await realpath(candidate)) !== physical)
      throw new Error("Corpus path changed");
    aliases.add(id);
    corpus.push({ id, bytes, expected });
  }
  return corpus;
}

export async function loadSentinel(): Promise<CorpusDocument> {
  const file = fileURLToPath(
    new URL("../docs/qa/triage-homologation/sentinel.pdf", import.meta.url),
  );
  return { id: "us-023-sentinel", bytes: await readPdf(file, new Set()) };
}
