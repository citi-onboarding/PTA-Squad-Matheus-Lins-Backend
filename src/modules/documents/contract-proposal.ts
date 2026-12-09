import { addDays, addTerm, parseWrittenDate } from "./contract-dates.js";

/** A value as the model read it, with where it came from (F20 #19, design D2). */
export interface SourcedValue<T> {
  value: T | null;
  page: number | null;
  text: string | null;
}

/** The fields an amendment may restate. */
export interface ContractAmendment {
  date: SourcedValue<string>;
  endDate: SourcedValue<string>;
  termMonths: SourcedValue<number>;
  noticeDays: SourcedValue<number>;
  autoRenewal: SourcedValue<boolean>;
  paymentTermDays: SourcedValue<number[]>;
  minimumMonthlyVolume: SourcedValue<string>;
}

/** The terms of a contract as the model read them, without arithmetic. */
export interface ContractTerms {
  number: SourcedValue<string>;
  startDate: SourcedValue<string>;
  endDate: SourcedValue<string>;
  termMonths: SourcedValue<number>;
  noticeDays: SourcedValue<number>;
  autoRenewal: SourcedValue<boolean>;
  paymentTermDays: SourcedValue<number[]>;
  minimumMonthlyVolume: SourcedValue<string>;
  amendments: ContractAmendment[];
}

export type ContractProposalField =
  | "number"
  | "customerCode"
  | "startDate"
  | "endDate"
  | "noticeDays"
  | "autoRenewal"
  | "paymentTermDays"
  | "minimumMonthlyVolumeCents";

export interface FieldReview {
  source: { page: number; text: string } | null;
  needsReview: boolean;
  reviewReason: string | null;
}

/** The fields of `POST /contracts` (#21), plus how each was found. */
export interface ContractProposal {
  number: string | null;
  customerCode: string | null;
  startDate: string | null;
  endDate: string | null;
  endDateComputed: boolean;
  noticeDays: number | null;
  autoRenewal: boolean | null;
  paymentTermDays: number[] | null;
  minimumMonthlyVolumeCents: number | null;
  hasAmendment: boolean;
  fields: Record<ContractProposalField, FieldReview>;
}

/** One field as the model answers it: text, empty when not stated (F20). */
export interface AnsweredText {
  value: string;
  page: number;
  text: string;
}

type AnsweredAmendment = Record<keyof ContractAmendment, AnsweredText>;

/** The model's answer: every field as text (design D2). */
export type ContractAnswerText = Record<
  Exclude<keyof ContractTerms, "amendments">,
  AnsweredText
> & { amendments: AnsweredAmendment[] };

/** Typed terms from the model's text; what cannot be read is null. */
export function termsFromAnswer(answer: ContractAnswerText): ContractTerms {
  return {
    number: asText(answer.number),
    startDate: asText(answer.startDate),
    endDate: asText(answer.endDate),
    termMonths: asMonths(answer.termMonths),
    noticeDays: asInteger(answer.noticeDays),
    autoRenewal: asRenewal(answer.autoRenewal),
    paymentTermDays: asDays(answer.paymentTermDays),
    minimumMonthlyVolume: asText(answer.minimumMonthlyVolume),
    amendments: answer.amendments.map((amendment) => ({
      date: asText(amendment.date),
      endDate: asText(amendment.endDate),
      termMonths: asMonths(amendment.termMonths),
      noticeDays: asInteger(amendment.noticeDays),
      autoRenewal: asRenewal(amendment.autoRenewal),
      paymentTermDays: asDays(amendment.paymentTermDays),
      minimumMonthlyVolume: asText(amendment.minimumMonthlyVolume),
    })),
  };
}

/** The value read, or null; the excerpt is kept only when something was read. */
function sourced<T>(answered: AnsweredText, value: T | null): SourcedValue<T> {
  if (answered.value.trim() === "")
    return { value: null, page: null, text: null };
  return {
    value,
    page: answered.page >= 1 ? answered.page : null,
    text: answered.text.trim() === "" ? answered.value : answered.text,
  };
}

function asText(answered: AnsweredText): SourcedValue<string> {
  return sourced(answered, answered.value.trim());
}

function asInteger(answered: AnsweredText): SourcedValue<number> {
  const digits = /\d+/.exec(answered.value);
  return sourced(answered, digits ? Number(digits[0]) : null);
}

/** A term in months; "1 ano" or "2 anos" counts twelve months a year. */
function asMonths(answered: AnsweredText): SourcedValue<number> {
  const read = asInteger(answered);
  return read.value !== null && /\banos?\b/i.test(answered.value)
    ? { ...read, value: read.value * 12 }
    : read;
}

function asDays(answered: AnsweredText): SourcedValue<number[]> {
  const days = (answered.value.match(/\d+/g) ?? []).map(Number);
  return sourced(answered, days.length > 0 ? days : null);
}

function asRenewal(answered: AnsweredText): SourcedValue<boolean> {
  const text = answered.value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  // Not "no": in Portuguese it is a preposition ("no vencimento").
  const value = /\b(false|nao)\b/.test(text)
    ? false
    : /\b(true|sim|yes)\b/.test(text)
      ? true
      : null;
  return sourced(answered, value);
}

/** The limits of `POST /contracts` (#21) the proposal must respect. */
const INT_MAX = 2_147_483_647;
const MAX_NUMBER_LENGTH = 50;
const MAX_NOTICE_DAYS = 3650;
const MAX_PAYMENT_TERMS = 12;
const MAX_PAYMENT_TERM_DAYS = 365;

const NOT_FOUND = "Não encontrado no contrato.";
const UNREADABLE = "Não foi possível ler o valor no contrato.";

/** Reais as written ("R$ 50.000,00 ..."), in integer cents, or null. */
export function parseReaisCents(text: string): number | null {
  const match = /(R\$\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/.exec(text);
  if (!match) return null;
  const [, currency, whole = "", cents] = match;
  if (currency === undefined && cents === undefined) return null;
  // "R$ 50 mil" or "R$ 1,5 milhão": a multiplier in words goes to review.
  const after = text.slice(match.index + match[0].length);
  if (/^\s*(?:,\d+)?\s*(?:mil|milh|bilh)/i.test(after)) return null;
  return Number(whole.replaceAll(".", "")) * 100 + Number(cents ?? "0");
}

/** A proposal field and how it was found. */
interface Resolved<T> {
  value: T | null;
  review: FieldReview;
}

function sourceOf(read: SourcedValue<unknown>): FieldReview["source"] {
  return read.page !== null && read.text !== null
    ? { page: read.page, text: read.text }
    : null;
}

function found<T>(value: T, read: SourcedValue<unknown>): Resolved<T> {
  return {
    value,
    review: { source: sourceOf(read), needsReview: false, reviewReason: null },
  };
}

function toReview<T>(
  read: SourcedValue<unknown> | null,
  reason: string,
): Resolved<T> {
  return {
    value: null,
    review: {
      source: read ? sourceOf(read) : null,
      needsReview: true,
      reviewReason: reason,
    },
  };
}

/** A value read from the contract, checked by `accept`, or for review. */
function resolve<T, V>(
  read: SourcedValue<T>,
  accept: (value: T) => { value: V } | { reason: string },
): Resolved<V> {
  if (read.value === null)
    return read.text === null
      ? toReview(null, NOT_FOUND)
      : toReview(read, UNREADABLE);
  const checked = accept(read.value);
  return "value" in checked
    ? found(checked.value, read)
    : toReview(read, checked.reason);
}

function noticeOf(days: number) {
  return Number.isInteger(days) && days >= 0 && days <= MAX_NOTICE_DAYS
    ? { value: days }
    : {
        reason: `Aviso prévio fora do limite de 0 a ${String(MAX_NOTICE_DAYS)} dias.`,
      };
}

function paymentTermsOf(days: number[]) {
  const sorted = [...days].sort((a, b) => a - b);
  const valid =
    sorted.length >= 1 &&
    sorted.length <= MAX_PAYMENT_TERMS &&
    sorted.every(
      (term, index) =>
        Number.isInteger(term) &&
        term >= 1 &&
        term <= MAX_PAYMENT_TERM_DAYS &&
        (index === 0 || term > (sorted[index - 1] ?? 0)),
    );
  return valid
    ? { value: sorted }
    : {
        reason:
          "Prazos de pagamento repetidos ou fora do limite de 1 a 365 dias.",
      };
}

function volumeOf(text: string) {
  const cents = parseReaisCents(text);
  return cents !== null && cents <= INT_MAX
    ? { value: cents }
    : { reason: "Não foi possível ler o valor em reais." };
}

function dateOf(text: string) {
  const date = parseWrittenDate(text);
  return date === null
    ? { reason: "Data impossível ou incompleta." }
    : { value: date };
}

/** Undated amendments come after the dated ones, in file order (design D4). */
function inDateOrder(amendments: readonly ContractAmendment[]) {
  return amendments
    .map((amendment, index) => ({
      amendment,
      index,
      date:
        amendment.date.value === null
          ? null
          : parseWrittenDate(amendment.date.value),
    }))
    .sort((a, b) => {
      if (a.date !== null && b.date !== null && a.date !== b.date)
        return a.date < b.date ? -1 : 1;
      if (a.date === null && b.date !== null) return 1;
      if (a.date !== null && b.date === null) return -1;
      return a.index - b.index;
    })
    .map(({ amendment }) => amendment);
}

/** The proposal from the terms the model read (design D4 to D6). */
export function buildContractProposal(
  terms: ContractTerms,
  customerCode: string | null,
): ContractProposal {
  const number = resolve(terms.number, (value) => {
    const trimmed = value.trim();
    return trimmed.length >= 1 && trimmed.length <= MAX_NUMBER_LENGTH
      ? { value: trimmed }
      : { reason: "Número do contrato vazio ou longo demais." };
  });
  const start = resolve(terms.startDate, dateOf);

  // The contract's end: written, or computed from the term in months.
  let endComputed = false;
  let end: Resolved<string>;
  if (terms.endDate.value !== null) end = resolve(terms.endDate, dateOf);
  else if (terms.termMonths.value !== null && start.value !== null) {
    end = found(addTerm(start.value, terms.termMonths.value), terms.termMonths);
    endComputed = true;
  } else
    end =
      terms.termMonths.value !== null
        ? toReview(terms.termMonths, "Sem data de início para calcular o fim.")
        : toReview(null, NOT_FOUND);

  let notice = resolve(terms.noticeDays, noticeOf);
  let renewal = resolve(terms.autoRenewal, (value) => ({ value }));
  let payment = resolve(terms.paymentTermDays, paymentTermsOf);
  let volume = resolve(terms.minimumMonthlyVolume, volumeOf);

  // Each amendment replaces what it states, the most recent last (design D4).
  for (const amendment of inDateOrder(terms.amendments)) {
    if (amendment.endDate.value !== null) {
      end = resolve(amendment.endDate, dateOf);
      endComputed = false;
    } else if (amendment.termMonths.value !== null) {
      if (end.value !== null) {
        end = found(
          addTerm(addDays(end.value, 1), amendment.termMonths.value),
          amendment.termMonths,
        );
        endComputed = true;
      } else
        end = toReview(
          amendment.termMonths,
          "Sem data de fim anterior para prorrogar.",
        );
    }
    if (amendment.noticeDays.value !== null)
      notice = resolve(amendment.noticeDays, noticeOf);
    if (amendment.autoRenewal.value !== null)
      renewal = resolve(amendment.autoRenewal, (value) => ({ value }));
    if (amendment.paymentTermDays.value !== null)
      payment = resolve(amendment.paymentTermDays, paymentTermsOf);
    if (amendment.minimumMonthlyVolume.value !== null)
      volume = resolve(amendment.minimumMonthlyVolume, volumeOf);
  }

  if (start.value !== null && end.value !== null && end.value < start.value)
    end = {
      value: null,
      review: {
        ...end.review,
        needsReview: true,
        reviewReason: "A data de fim é anterior à de início.",
      },
    };
  if (end.value === null) endComputed = false;

  const customer: Resolved<string> =
    customerCode === null
      ? toReview(null, "O cliente do contrato ainda não foi identificado.")
      : {
          value: customerCode,
          review: { source: null, needsReview: false, reviewReason: null },
        };

  return {
    number: number.value,
    customerCode: customer.value,
    startDate: start.value,
    endDate: end.value,
    endDateComputed: endComputed,
    noticeDays: notice.value,
    autoRenewal: renewal.value,
    paymentTermDays: payment.value,
    minimumMonthlyVolumeCents: volume.value,
    hasAmendment: terms.amendments.length > 0,
    fields: {
      number: number.review,
      customerCode: customer.review,
      startDate: start.review,
      endDate: end.review,
      noticeDays: notice.review,
      autoRenewal: renewal.review,
      paymentTermDays: payment.review,
      minimumMonthlyVolumeCents: volume.review,
    },
  };
}
