import { describe, expect, it } from "vitest";

import { matchCustomer } from "./customer-match.js";
import type { CustomerIdentity } from "./customer-match.js";

const customer = (
  code: string,
  legalName: string,
  cnpj: string,
  sellerCode = "V01",
): CustomerIdentity => ({
  code,
  legalName,
  cnpj,
  sellerCode,
  sellerName: null,
});

const customers = [
  customer("CLI-001", "Eletro Ficticia Agreste Ltda", "11222333000181"),
  customer("CLI-002", "Construtora Ficticia Litoral S.A.", "22333444000182"),
  customer("CLI-003", "Eletro Agreste Ltda", "55666777000101"),
  customer(
    "CLI-004",
    "Eletro Agreste Materiais Elétricos ME",
    "66777888000102",
    "V07",
  ),
  customer("CLI-005", "Agreste Tintas EIRELI", "77888999000103"),
];

/** Every customer is in the uploader's portfolio, as for the manager's document. */
const anyPortfolio = () => true;

const codes = (options: { code: string }[]) =>
  options.map((option) => option.code);

describe("F18 / US-018 / RN-10 the customer is identified by CNPJ", () => {
  it.each([
    ["with punctuation", "11.222.333/0001-81"],
    ["without punctuation", "11222333000181"],
    ["with spaces", "11 222 333 0001 81"],
  ])("identifies the only customer with a CNPJ written %s", (_label, cnpj) => {
    const match = matchCustomer(
      { cnpjs: [cnpj], customerName: null },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBe("CLI-001");
    expect(match.options).toEqual([]);
  });

  it("ignores a CNPJ that no customer has, such as DistriLux's own", () => {
    const match = matchCustomer(
      {
        cnpjs: ["12.345.678/0001-90", "11.222.333/0001-81"],
        customerName: "Eletro Ficticia Agreste Ltda",
      },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBe("CLI-001");
    expect(match.options).toEqual([]);
    expect(match.lookups).toEqual([
      {
        kind: "cnpj",
        searched: ["12.345.678/0001-90", "11.222.333/0001-81"],
        found: ["CLI-001"],
      },
    ]);
  });

  it("offers every customer whose CNPJ appears when more than one does, and chooses none", () => {
    const match = matchCustomer(
      {
        cnpjs: ["11.222.333/0001-81", "22.333.444/0001-82"],
        customerName: "Eletro Agreste",
      },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBeNull();
    expect(match.options).toEqual([
      {
        code: "CLI-001",
        legalName: "Eletro Ficticia Agreste Ltda",
        cnpj: "11222333000181",
        sellerCode: "V01",
        motivo: "CNPJ 11.222.333/0001-81 encontrado no documento",
      },
      {
        code: "CLI-002",
        legalName: "Construtora Ficticia Litoral S.A.",
        cnpj: "22333444000182",
        sellerCode: "V01",
        motivo: "CNPJ 22.333.444/0001-82 encontrado no documento",
      },
    ]);
    expect(match.lookups.map((lookup) => lookup.kind)).toEqual(["cnpj"]);
  });

  it("identifies by CNPJ a customer of another portfolio even when names stay in the uploader's", () => {
    const match = matchCustomer(
      { cnpjs: ["66.777.888/0001-02"], customerName: "Eletro Agreste" },
      customers,
      (identity) => identity.sellerCode === "V01",
    );

    expect(match.customerCode).toBe("CLI-004");
  });

  it("counts the same CNPJ written twice once", () => {
    const match = matchCustomer(
      { cnpjs: ["11.222.333/0001-81", "11222333000181"], customerName: null },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBe("CLI-001");
  });

  it("identifies a customer whose CNPJ the ERP sent with punctuation", () => {
    const stored = [
      customer("CLI-001", "Eletro Ficticia Agreste Ltda", "11.222.333/0001-81"),
    ];

    const match = matchCustomer(
      { cnpjs: ["11222333000181"], customerName: null },
      stored,
      anyPortfolio,
    );

    expect(match.customerCode).toBe("CLI-001");
  });

  it("ignores text that is not a 14-digit CNPJ", () => {
    const match = matchCustomer(
      { cnpjs: ["1122233300018", "CNPJ ilegível"], customerName: null },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBeNull();
    expect(match.options).toEqual([]);
  });
});

describe("F18 / RN-08 / ADR 0018 another portfolio is offered only by its whole legal name", () => {
  /** The uploader's portfolio is V01; V02 and V07 are other sellers'. */
  const inV01 = (identity: CustomerIdentity) => identity.sellerCode === "V01";

  it("offers another portfolio's customer when the document writes its whole legal name", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "CONSTRUTORA SÃO FRANCISCO S.A." },
      [
        ...customers,
        customer(
          "CLI-030",
          "Construtora Sao Francisco SA",
          "70725226000135",
          "V02",
        ),
      ],
      inV01,
    );

    expect(match.customerCode).toBeNull();
    expect(match.options).toEqual([
      {
        code: "CLI-030",
        legalName: "Construtora Sao Francisco SA",
        cnpj: "70725226000135",
        sellerCode: "V02",
        motivo: 'Nome parecido com "CONSTRUTORA SÃO FRANCISCO S.A."',
      },
    ]);
    expect(match.lookups).toEqual([
      {
        kind: "name",
        searched: ["CONSTRUTORA SÃO FRANCISCO S.A."],
        found: ["CLI-030"],
      },
    ]);
  });

  it("offers another portfolio's customer whose legal name is inside a longer name read", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste Comércio de Materiais" },
      [customer("CLI-003", "Eletro Agreste Ltda", "55666777000101", "V02")],
      inV01,
    );

    expect(codes(match.options)).toEqual(["CLI-003"]);
  });

  it("does not offer another portfolio's customer for a partial name, but keeps the uploader's", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste" },
      customers,
      inV01,
    );

    // CLI-004 (V07) has every read word, but the document lacks two of its own.
    expect(codes(match.options)).toEqual(["CLI-003", "CLI-001"]);
    expect(match.lookups[0]?.found).not.toContain("CLI-004");
  });

  it("lists no other portfolio for a generic one-word name", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro" },
      [
        customer("CLI-040", "Eletro Agreste Ltda", "40000000000140", "V02"),
        customer("CLI-041", "Eletro Norte Ltda", "41000000000141", "V02"),
      ],
      inV01,
    );

    expect(match.options).toEqual([]);
  });

  it("offers the uploader's partial match and another portfolio's whole name together", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste" },
      [
        customer("CLI-001", "Eletro Ficticia Agreste Ltda", "11222333000181"),
        customer("CLI-050", "Eletro Agreste Ltda", "50000000000150", "V02"),
      ],
      inV01,
    );

    expect(codes(match.options)).toEqual(["CLI-050", "CLI-001"]);
  });
});

describe("F18 / US-018 customer options when the customer is uncertain", () => {
  it("offers a partial name only among the customers the uploader may see", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste" },
      customers,
      (identity) => identity.sellerCode === "V01",
    );

    expect(codes(match.options)).toEqual(["CLI-003", "CLI-001"]);
    expect(match.lookups).toEqual([
      {
        kind: "name",
        searched: ["Eletro Agreste"],
        found: ["CLI-003", "CLI-001"],
      },
    ]);
  });

  it("offers customers whose legal name has every word of the read name, and chooses none", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste" },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBeNull();
    expect(codes(match.options)).toEqual(["CLI-003", "CLI-001", "CLI-004"]);
    expect(match.options[0]).toEqual({
      code: "CLI-003",
      legalName: "Eletro Agreste Ltda",
      cnpj: "55666777000101",
      sellerCode: "V01",
      motivo: 'Nome parecido com "Eletro Agreste"',
    });
    expect(match.lookups).toEqual([
      {
        kind: "name",
        searched: ["Eletro Agreste"],
        found: ["CLI-003", "CLI-001", "CLI-004"],
      },
    ]);
  });

  it("ignores case, accents, punctuation, and company suffixes", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "ELETRO AGRESTE MATERIAIS ELETRICOS - ME" },
      customers,
      anyPortfolio,
    );

    expect(codes(match.options)).toEqual(["CLI-004", "CLI-003"]);
  });

  it("offers a customer whose two-word legal name is inside a longer name read in the document", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste Comércio de Materiais" },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBeNull();
    expect(match.options).toEqual([
      {
        code: "CLI-003",
        legalName: "Eletro Agreste Ltda",
        cnpj: "55666777000101",
        sellerCode: "V01",
        motivo: 'Nome parecido com "Eletro Agreste Comércio de Materiais"',
      },
    ]);
  });

  it("does not offer a one-word legal name for a longer name read in the document", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste Comércio de Materiais" },
      [customer("CLI-020", "Eletro ME", "20000000000120")],
      anyPortfolio,
    );

    expect(match.options).toEqual([]);
  });

  it("ranks both directions together by the difference in words, then by code", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste Materiais" },
      [
        ...customers,
        customer(
          "CLI-006",
          "Eletro Agreste Materiais Eletricos Recife Ltda",
          "88999000000104",
        ),
      ],
      anyPortfolio,
    );

    expect(codes(match.options)).toEqual(["CLI-003", "CLI-004", "CLI-006"]);
  });

  it("looks the name up when the CNPJs read match no customer", () => {
    const match = matchCustomer(
      { cnpjs: ["99.999.999/0001-99"], customerName: "Agreste Tintas Ltda" },
      customers,
      anyPortfolio,
    );

    expect(match.customerCode).toBeNull();
    expect(codes(match.options)).toEqual(["CLI-005"]);
    expect(match.lookups.map((lookup) => [lookup.kind, lookup.found])).toEqual([
      ["cnpj", []],
      ["name", ["CLI-005"]],
    ]);
  });

  it("returns at most five options, the closest names first and then by code", () => {
    const many = Array.from({ length: 7 }, (_, index) =>
      customer(
        `CLI-1${String(index)}`,
        index === 6
          ? "Eletro Agreste"
          : `Eletro Agreste Filial ${String(index)}`,
        `1000000000000${String(index)}`,
      ),
    );

    const match = matchCustomer(
      { cnpjs: [], customerName: "Eletro Agreste" },
      many,
      anyPortfolio,
    );

    expect(codes(match.options)).toEqual([
      "CLI-16",
      "CLI-10",
      "CLI-11",
      "CLI-12",
      "CLI-13",
    ]);
  });

  it("offers nothing when the document has neither a CNPJ nor a name", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: null },
      customers,
      anyPortfolio,
    );

    expect(match).toEqual({ customerCode: null, options: [], lookups: [] });
  });

  it("offers nothing for a name made only of suffixes and short words", () => {
    const match = matchCustomer(
      { cnpjs: [], customerName: "Ltda S.A." },
      customers,
      anyPortfolio,
    );

    expect(match.options).toEqual([]);
  });
});
