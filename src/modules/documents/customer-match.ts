import { z } from "zod";

/** A customer as the triage identification may read it (ADR 0015): no credit. */
export interface CustomerIdentity {
  code: string;
  legalName: string;
  /** Digits only, as the ERP sync stores it. */
  cnpj: string;
  sellerCode: string;
  /** The portal user holding `sellerCode`, or null when none does. */
  sellerName: string | null;
}

/**
 * An option offered when the customer is uncertain (F18 #17), as the run's
 * result stores it. `motivo` says why it was offered, in Brazilian Portuguese
 * (the task's field name).
 */
export const customerOptionRecordSchema = z.object({
  code: z.string(),
  legalName: z.string(),
  cnpj: z.string(),
  sellerCode: z.string(),
  motivo: z.string(),
});

export type CustomerOptionRecord = z.infer<typeof customerOptionRecordSchema>;

/** One lookup the portal ran, recorded as a run step. */
export interface CustomerLookup {
  kind: "cnpj" | "name";
  searched: string[];
  found: string[];
}

export interface CustomerMatch {
  /** Set only when exactly one customer has a CNPJ read in the document. */
  customerCode: string | null;
  options: CustomerOptionRecord[];
  lookups: CustomerLookup[];
}

export const MAX_CUSTOMER_OPTIONS = 5;

/**
 * Decides the customer from what the agent read (RN-10, design D1 and D3): a
 * CNPJ identifies, a name only suggests. The CNPJ searches every customer; the
 * name searches only those `offeredByName` allows, the uploader's portfolio
 * (ADR 0015).
 */
export function matchCustomer(
  read: { cnpjs: string[]; customerName: string | null },
  customers: readonly CustomerIdentity[],
  offeredByName: (customer: CustomerIdentity) => boolean,
): CustomerMatch {
  const lookups: CustomerLookup[] = [];
  if (read.cnpjs.length > 0) {
    const digits = new Set(
      read.cnpjs.map(digitsOf).filter((cnpj) => cnpj.length === 14),
    );
    // Both sides are reduced, as the F04 search does: the ERP sync stores the
    // CNPJ as the ERP sends it.
    const found = customers.filter((customer) =>
      digits.has(digitsOf(customer.cnpj)),
    );
    lookups.push({
      kind: "cnpj",
      searched: read.cnpjs,
      found: found.map((customer) => customer.code),
    });
    if (found.length === 1)
      return { customerCode: found[0]?.code ?? null, options: [], lookups };
    if (found.length > 1)
      return {
        customerCode: null,
        options: found
          .slice(0, MAX_CUSTOMER_OPTIONS)
          .map((customer) =>
            optionOf(
              customer,
              `CNPJ ${formatCnpj(digitsOf(customer.cnpj))} encontrado no documento`,
            ),
          ),
        lookups,
      };
  }
  if (read.customerName === null)
    return { customerCode: null, options: [], lookups };

  const wanted = significantWords(read.customerName);
  const found =
    wanted.length === 0
      ? []
      : customers
          .map((customer) => ({
            customer,
            words: significantWords(customer.legalName),
          }))
          .filter(
            ({ customer, words }) =>
              (offeredByName(customer) &&
                wanted.every((word) => words.includes(word))) ||
              // The other direction: the document writes a longer name than
              // the register; a one-word legal name would match too much.
              // Only this one offers another portfolio (ADR 0018).
              (words.length >= 2 &&
                words.every((word) => wanted.includes(word))),
          )
          .sort(
            (a, b) =>
              Math.abs(a.words.length - wanted.length) -
                Math.abs(b.words.length - wanted.length) ||
              a.customer.code.localeCompare(b.customer.code),
          )
          .slice(0, MAX_CUSTOMER_OPTIONS)
          .map(({ customer }) => customer);
  lookups.push({
    kind: "name",
    searched: [read.customerName],
    found: found.map((customer) => customer.code),
  });
  return {
    customerCode: null,
    options: found.map((customer) =>
      optionOf(customer, `Nome parecido com "${read.customerName ?? ""}"`),
    ),
    lookups,
  };
}

const COMPANY_SUFFIXES = new Set(["ltda", "sa", "me", "epp", "eireli"]);

/** Lower case, no accents or punctuation, no company suffixes or short words. */
function significantWords(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word.length >= 3 && !COMPANY_SUFFIXES.has(word));
}

function digitsOf(cnpj: string): string {
  return cnpj.replace(/\D/g, "");
}

function formatCnpj(digits: string): string {
  return digits.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    "$1.$2.$3/$4-$5",
  );
}

function optionOf(
  customer: CustomerIdentity,
  motivo: string,
): CustomerOptionRecord {
  return {
    code: customer.code,
    legalName: customer.legalName,
    cnpj: customer.cnpj,
    sellerCode: customer.sellerCode,
    motivo,
  };
}
