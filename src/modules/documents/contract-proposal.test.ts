import { describe, expect, it } from "vitest";

import {
  buildContractProposal,
  parseReaisCents,
  termsFromAnswer,
} from "./contract-proposal.js";
import type {
  ContractAmendment,
  ContractTerms,
  SourcedValue,
} from "./contract-proposal.js";

// F20 (US-020, task #19): the proposal is built in code from what the model
// copied (design D4 to D6), with exactly the fields of POST /contracts.

function read<T>(value: T | null, text?: string, page = 1): SourcedValue<T> {
  return value === null
    ? { value: null, page: null, text: null }
    : { value, page, text: text ?? String(value) };
}

const none = <T>(): SourcedValue<T> => read<T>(null);

function terms(overrides: Partial<ContractTerms> = {}): ContractTerms {
  return {
    number: read("CF-2025-031", "Contrato de Fornecimento nº CF-2025-031"),
    startDate: read(
      "1º de novembro de 2025",
      "início em 1º de novembro de 2025",
    ),
    endDate: read("31 de outubro de 2026", "término em 31 de outubro de 2026"),
    termMonths: none(),
    noticeDays: read(60, "aviso prévio de 60 (sessenta) dias"),
    autoRenewal: read(true, "renovado automaticamente por igual período"),
    paymentTermDays: read([30, 60], "pagamento em 30 e 60 dias"),
    minimumMonthlyVolume: read(
      "R$ 50.000,00 (cinquenta mil reais) por mês",
      "volume mínimo mensal de R$ 50.000,00 (cinquenta mil reais) por mês",
    ),
    amendments: [],
    ...overrides,
  };
}

function amendment(overrides: Partial<ContractAmendment>): ContractAmendment {
  return {
    date: none(),
    endDate: none(),
    termMonths: none(),
    noticeDays: none(),
    autoRenewal: none(),
    paymentTermDays: none(),
    minimumMonthlyVolume: none(),
    ...overrides,
  };
}

describe("parseReaisCents reads reais as written", () => {
  it.each([
    ["R$ 50.000,00 (cinquenta mil reais) por mês", 5_000_000],
    ["R$ 1.234,56", 123_456],
    ["R$ 800,00", 80_000],
    ["R$ 120.000", 12_000_000],
  ])("reads %s as %i cents", (text, cents) => {
    expect(parseReaisCents(text)).toBe(cents);
  });

  it.each([
    ["cinquenta mil reais"],
    ["sem volume mínimo"],
    [""],
    ["R$ 50 mil por mês"],
    ["R$ 1,5 milhão"],
  ])("returns null for %s", (text) => {
    expect(parseReaisCents(text)).toBeNull();
  });
});

describe("buildContractProposal fills the fields of POST /contracts", () => {
  it("converts every field and marks none for review when all are found", () => {
    const proposal = buildContractProposal(terms(), "CLI-001");

    expect(proposal).toMatchObject({
      number: "CF-2025-031",
      customerCode: "CLI-001",
      startDate: "2025-11-01",
      endDate: "2026-10-31",
      endDateComputed: false,
      noticeDays: 60,
      autoRenewal: true,
      paymentTermDays: [30, 60],
      minimumMonthlyVolumeCents: 5_000_000,
      hasAmendment: false,
    });
    expect(
      Object.values(proposal.fields).filter((field) => field.needsReview),
    ).toEqual([]);
    expect(proposal.fields.startDate.source).toEqual({
      page: 1,
      text: "início em 1º de novembro de 2025",
    });
  });

  it("computes the end of a 24-month term and marks it computed", () => {
    const proposal = buildContractProposal(
      terms({
        startDate: read("15/01/2026"),
        endDate: none(),
        termMonths: read(24, "vigência de 24 (vinte e quatro) meses"),
      }),
      "CLI-001",
    );

    expect(proposal).toMatchObject({
      startDate: "2026-01-15",
      endDate: "2028-01-14",
      endDateComputed: true,
    });
    expect(proposal.fields.endDate).toMatchObject({
      needsReview: false,
      source: { text: "vigência de 24 (vinte e quatro) meses" },
    });
  });

  it("ends CF-2025-019 of Ipojuca on 2026-12-09", () => {
    const proposal = buildContractProposal(
      terms({
        number: read("CF-2025-019"),
        startDate: read(
          "10/12/2025",
          "12 (doze) meses contados da assinatura em 10/12/2025",
        ),
        endDate: none(),
        termMonths: read(
          12,
          "12 (doze) meses contados da assinatura em 10/12/2025",
        ),
      }),
      "CLI-001",
    );

    expect(proposal).toMatchObject({
      startDate: "2025-12-10",
      endDate: "2026-12-09",
      endDateComputed: true,
    });
  });

  it("keeps a written end over a term in months", () => {
    const proposal = buildContractProposal(
      terms({ termMonths: read(12) }),
      "CLI-001",
    );
    expect(proposal).toMatchObject({
      endDate: "2026-10-31",
      endDateComputed: false,
    });
  });

  it("marks a field that is not in the contract for review", () => {
    const proposal = buildContractProposal(
      terms({ noticeDays: none() }),
      "CLI-001",
    );
    expect(proposal.noticeDays).toBeNull();
    expect(proposal.fields.noticeDays).toMatchObject({
      source: null,
      needsReview: true,
      reviewReason: expect.any(String),
    });
  });

  it("keeps the excerpt of a value it found but could not read, and says so", () => {
    const proposal = buildContractProposal(
      terms({
        noticeDays: {
          value: null,
          page: 2,
          text: "aviso prévio de trinta dias",
        },
      }),
      "CLI-001",
    );
    expect(proposal.noticeDays).toBeNull();
    expect(proposal.fields.noticeDays).toEqual({
      source: { page: 2, text: "aviso prévio de trinta dias" },
      needsReview: true,
      reviewReason: "Não foi possível ler o valor no contrato.",
    });
  });

  it("marks an impossible start for review, and the end it would compute", () => {
    const proposal = buildContractProposal(
      terms({
        startDate: read("31 de fevereiro de 2026"),
        endDate: none(),
        termMonths: read(12),
      }),
      "CLI-001",
    );
    expect(proposal.startDate).toBeNull();
    expect(proposal.fields.startDate.needsReview).toBe(true);
    expect(proposal.endDate).toBeNull();
    expect(proposal.fields.endDate.needsReview).toBe(true);
  });

  it("marks an end before the start for review", () => {
    const proposal = buildContractProposal(
      terms({ endDate: read("31/10/2024") }),
      "CLI-001",
    );
    expect(proposal.endDate).toBeNull();
    expect(proposal.fields.endDate).toMatchObject({
      needsReview: true,
      reviewReason: expect.any(String),
    });
  });

  it("marks values outside the limits of POST /contracts for review, and sorts payment terms", () => {
    const outside = buildContractProposal(
      terms({
        noticeDays: read(5000),
        paymentTermDays: read([30, 30]),
      }),
      "CLI-001",
    );
    expect(outside.noticeDays).toBeNull();
    expect(outside.fields.noticeDays.needsReview).toBe(true);
    expect(outside.paymentTermDays).toBeNull();
    expect(outside.fields.paymentTermDays.needsReview).toBe(true);

    const unsorted = buildContractProposal(
      terms({ paymentTermDays: read([60, 30, 90]) }),
      "CLI-001",
    );
    expect(unsorted.paymentTermDays).toEqual([30, 60, 90]);
  });

  it("marks a missing customer for review", () => {
    const proposal = buildContractProposal(terms(), null);
    expect(proposal.customerCode).toBeNull();
    expect(proposal.fields.customerCode.needsReview).toBe(true);
  });
});

describe("buildContractProposal applies the most recent amendment", () => {
  it("takes the amendment's end and sets hasAmendment", () => {
    const proposal = buildContractProposal(
      terms({
        amendments: [
          amendment({
            date: read("15/09/2026"),
            endDate: read(
              "31 de outubro de 2027",
              "Primeiro Termo Aditivo: prorroga a vigência até 31 de outubro de 2027",
              2,
            ),
          }),
        ],
      }),
      "CLI-001",
    );

    expect(proposal).toMatchObject({
      endDate: "2027-10-31",
      endDateComputed: false,
      hasAmendment: true,
    });
    expect(proposal.fields.endDate.source).toEqual({
      page: 2,
      text: "Primeiro Termo Aditivo: prorroga a vigência até 31 de outubro de 2027",
    });
  });

  it("replaces only what the amendment states", () => {
    const proposal = buildContractProposal(
      terms({
        amendments: [amendment({ paymentTermDays: read([28]) })],
      }),
      "CLI-001",
    );
    expect(proposal).toMatchObject({
      paymentTermDays: [28],
      noticeDays: 60,
      endDate: "2026-10-31",
    });
  });

  it("extends from the day after the earlier end when the amendment gives months", () => {
    const proposal = buildContractProposal(
      terms({ amendments: [amendment({ termMonths: read(12) })] }),
      "CLI-001",
    );
    expect(proposal).toMatchObject({
      endDate: "2027-10-31",
      endDateComputed: true,
    });
  });

  it("applies amendments in date order, whatever their order in the file", () => {
    const proposal = buildContractProposal(
      terms({
        amendments: [
          amendment({
            date: read("10/03/2027"),
            noticeDays: read(90),
          }),
          amendment({
            date: read("15/09/2026"),
            noticeDays: read(30),
          }),
        ],
      }),
      "CLI-001",
    );
    expect(proposal.noticeDays).toBe(90);
  });
});

describe("termsFromAnswer turns the model's text into typed terms", () => {
  const text = (value: string, page = 1, quote = value) => ({
    value,
    page,
    text: quote,
  });
  const blank = { value: "", page: 0, text: "" };
  const answer = {
    number: text("CF-2025-019"),
    startDate: text("10/12/2025"),
    endDate: blank,
    termMonths: text("12 (doze)", 1, "Vigência de 12 (doze) meses"),
    noticeDays: text("30 (trinta) dias"),
    autoRenewal: text("false"),
    paymentTermDays: text("28 e 56 dias"),
    minimumMonthlyVolume: text("R$ 40.000,00"),
    amendments: [
      {
        date: text("15 de setembro de 2026", 2),
        endDate: blank,
        termMonths: blank,
        noticeDays: blank,
        autoRenewal: text("sim", 2),
        paymentTermDays: text("30 e 60", 2),
        minimumMonthlyVolume: blank,
      },
    ],
  };

  it("parses numbers, renewal, and payment terms, and nulls what is blank", () => {
    const terms = termsFromAnswer(answer);

    expect(terms.termMonths).toEqual({
      value: 12,
      page: 1,
      text: "Vigência de 12 (doze) meses",
    });
    expect(terms.noticeDays.value).toBe(30);
    expect(terms.autoRenewal.value).toBe(false);
    expect(terms.paymentTermDays.value).toEqual([28, 56]);
    expect(terms.endDate).toEqual({ value: null, page: null, text: null });
    expect(terms.amendments[0]?.autoRenewal.value).toBe(true);
    expect(terms.amendments[0]?.paymentTermDays.value).toEqual([30, 60]);
    expect(terms.amendments[0]?.noticeDays.value).toBeNull();
  });

  it.each([["não"], ["nao"], ["false"], ["Não renova"]])(
    "reads %s as no automatic renewal",
    (value) => {
      expect(
        termsFromAnswer({ ...answer, autoRenewal: text(value) }).autoRenewal
          .value,
      ).toBe(false);
    },
  );

  it.each([["sim"], ["true"], ["sim, no vencimento"]])(
    "reads %s as automatic renewal",
    (value) => {
      expect(
        termsFromAnswer({ ...answer, autoRenewal: text(value) }).autoRenewal
          .value,
      ).toBe(true);
    },
  );

  it.each([
    ["1 (um) ano", 12],
    ["2 anos", 24],
    ["24 (vinte e quatro) meses", 24],
  ])("reads a term of %s as %i months", (written, months) => {
    expect(
      termsFromAnswer({ ...answer, termMonths: text(written) }).termMonths
        .value,
    ).toBe(months);
  });

  it("leaves a number or renewal it cannot read as null, keeping the excerpt", () => {
    const terms = termsFromAnswer({
      ...answer,
      noticeDays: text("trinta dias"),
      autoRenewal: text("a critério das partes"),
    });
    expect(terms.noticeDays).toEqual({
      value: null,
      page: 1,
      text: "trinta dias",
    });
    expect(terms.autoRenewal.value).toBeNull();
  });
});
