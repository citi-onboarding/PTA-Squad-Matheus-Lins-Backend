import { describe, expect, it } from "vitest";

import {
  buildProposal,
  chooseProduct,
  proposeQuantity,
} from "./order-proposal.js";
import type {
  CatalogProduct,
  CustomerFacts,
  ExtractedLine,
  LinkedLine,
} from "./order-proposal.js";

// F19 (US-019, task #18): the portal links, converts, groups, and alerts in
// code; the model only reads the lines (RN-10). Fictional catalog.

const cable: CatalogProduct = {
  code: "P0101",
  description: "Cabo flexível 2,5 mm azul rolo 100 m",
  unit: "RL",
  listPriceCents: 18_990,
  active: true,
};
const conduit: CatalogProduct = {
  code: "P0201",
  description: "Eletroduto corrugado 3/4 rolo 50 m",
  unit: "RL",
  listPriceCents: 7_450,
  active: true,
};
const breaker: CatalogProduct = {
  code: "P0301",
  description: "Disjuntor bipolar 32 A",
  unit: "UN",
  listPriceCents: 4_200,
  active: true,
};
const oldSocket: CatalogProduct = {
  code: "P0401",
  description: "Tomada antiga 10 A",
  unit: "UN",
  listPriceCents: 900,
  active: false,
};
const rollLengths = {
  "cabo flexivel": 100,
  "eletroduto corrugado": 50,
  "fita de led": 5,
};

function line(overrides: Partial<ExtractedLine> = {}): ExtractedLine {
  return {
    description: "Disjuntor bipolar 32 A",
    printedCode: null,
    quantity: 4,
    unit: "un",
    printedPriceCents: null,
    source: { page: 1, text: "4 un Disjuntor bipolar 32 A" },
    ...overrides,
  };
}

function linked(
  product: CatalogProduct | null,
  overrides: Partial<LinkedLine> = {},
): LinkedLine {
  return {
    ...line({ description: product?.description ?? "Item sem cadastro" }),
    productCode: product?.code ?? null,
    proposedQuantity: product ? 4 : null,
    reviewReason: product ? null : "Nenhum produto ativo corresponde ao item.",
    ...overrides,
  };
}

const catalog = new Map(
  [cable, conduit, breaker, oldSocket].map((p) => [p.code, p]),
);
const goodCustomer: CustomerFacts = {
  code: "C001",
  active: true,
  hasOverdueReceivables: false,
  availableLimitCents: 10_000_000,
};

describe("chooseProduct links a line in code (RN-10)", () => {
  it("links the printed code even when the description differs", () => {
    const chosen = chooseProduct(
      line({ printedCode: "P0301", description: "Disj. 2P 32A" }),
      [breaker],
      [],
    );
    expect(chosen).toEqual({ product: breaker, reviewReason: null });
  });

  it("links a single active description match", () => {
    expect(chooseProduct(line(), [], [breaker]).product).toEqual(breaker);
  });

  it("asks for review when no active product matches", () => {
    const chosen = chooseProduct(line(), [], [oldSocket]);
    expect(chosen.product).toBeNull();
    expect(chosen.reviewReason).toMatch(/nenhum produto ativo/i);
  });

  it("asks for review when the description matches several products", () => {
    const chosen = chooseProduct(line(), [], [breaker, cable]);
    expect(chosen.product).toBeNull();
    expect(chosen.reviewReason).toMatch(/mais de um produto/i);
  });

  it("keeps an inactive product found by its printed code, for the alert", () => {
    expect(
      chooseProduct(line({ printedCode: "P0401" }), [oldSocket], []).product,
    ).toEqual(oldSocket);
  });
});

describe("proposeQuantity converts metres to rolls (design D3)", () => {
  it("proposes 2 rolls for 200 m of flexible cable", () => {
    expect(
      proposeQuantity(
        line({ quantity: 200, unit: "m", description: "cabo flexível" }),
        cable,
        rollLengths,
      ),
    ).toEqual({ quantity: 2, reviewReason: null });
  });

  it("always rounds up: 120 m of conduit is 3 rolls of 50 m", () => {
    expect(
      proposeQuantity(
        line({ quantity: 120, unit: "metros" }),
        conduit,
        rollLengths,
      ).quantity,
    ).toBe(3);
  });

  it("keeps a quantity already in the product's unit", () => {
    expect(
      proposeQuantity(line({ quantity: 3, unit: "Rolos" }), cable, rollLengths),
    ).toEqual({ quantity: 3, reviewReason: null });
    expect(
      proposeQuantity(line({ quantity: 4, unit: "UN" }), breaker, rollLengths),
    ).toEqual({ quantity: 4, reviewReason: null });
  });

  it("asks for review when the unit fits neither the product nor a conversion", () => {
    const proposed = proposeQuantity(
      line({ quantity: 2, unit: "cx" }),
      breaker,
      rollLengths,
    );
    expect(proposed.quantity).toBeNull();
    expect(proposed.reviewReason).toMatch(/cx/i);
  });

  it("asks for review without a quantity or with a fraction", () => {
    expect(
      proposeQuantity(line({ quantity: null }), breaker, rollLengths).quantity,
    ).toBeNull();
    expect(
      proposeQuantity(line({ quantity: 2.5 }), breaker, rollLengths).quantity,
    ).toBeNull();
  });
});

describe("buildProposal computes the alerts and the total (RN-01, RN-05)", () => {
  it("totals the proposed quantities at the ERP price and flags a different printed price", () => {
    const proposal = buildProposal({
      lines: [
        linked(breaker, { printedPriceCents: 3_900 }),
        linked(cable, { proposedQuantity: 2 }),
      ],
      products: catalog,
      rollLengths,
      customerCode: "C001",
      customer: goodCustomer,
    });
    expect(proposal.totalCents).toBe(4 * 4_200 + 2 * 18_990);
    expect(proposal.alerts).toEqual([
      expect.objectContaining({ kind: "PRICE_DIFFERS", productCode: "P0301" }),
    ]);
  });

  it("compares a price printed per metre with the ERP price of the roll", () => {
    const metres = (printedPriceCents: number) =>
      linked(conduit, {
        quantity: 120,
        unit: "m",
        printedPriceCents,
        proposedQuantity: 3,
      });
    const alertsFor = (printedPriceCents: number) =>
      buildProposal({
        lines: [metres(printedPriceCents)],
        products: catalog,
        rollLengths,
        customerCode: "C001",
        customer: goodCustomer,
      }).alerts;

    // R$ 1,49 per metre x 50 m = R$ 74,50, the ERP price of the roll.
    expect(alertsFor(149)).toEqual([]);
    expect(alertsFor(160)).toEqual([
      expect.objectContaining({ kind: "PRICE_DIFFERS", productCode: "P0201" }),
    ]);
  });

  it("marks an item without product for review with no quantity", () => {
    const [item] = buildProposal({
      lines: [linked(null)],
      products: catalog,
      rollLengths,
      customerCode: "C001",
      customer: goodCustomer,
    }).items;
    expect(item).toMatchObject({
      productCode: null,
      quantity: null,
      needsReview: true,
    });
  });

  it("turns an inactive product into a review item with an alert", () => {
    const proposal = buildProposal({
      lines: [linked(oldSocket)],
      products: catalog,
      rollLengths,
      customerCode: "C001",
      customer: goodCustomer,
    });
    expect(proposal.items[0]).toMatchObject({
      productCode: "P0401",
      quantity: null,
      needsReview: true,
    });
    expect(proposal.alerts.map((alert) => alert.kind)).toEqual([
      "PRODUCT_INACTIVE",
    ]);
  });

  it("puts the lines of one product together and asks to confirm the sum", () => {
    const proposal = buildProposal({
      lines: [
        linked(breaker, { proposedQuantity: 2 }),
        linked(cable, { proposedQuantity: 1 }),
        linked(breaker, { proposedQuantity: 3 }),
      ],
      products: catalog,
      rollLengths,
      customerCode: "C001",
      customer: goodCustomer,
    });
    expect(proposal.items.map((item) => item.productCode)).toEqual([
      "P0301",
      "P0301",
      "P0101",
    ]);
    const duplicate = proposal.alerts.find(
      (alert) => alert.kind === "DUPLICATE_PRODUCT",
    );
    expect(duplicate).toMatchObject({ productCode: "P0301" });
    expect(duplicate?.message).toContain("5");
  });

  it("shows the three customer alerts for a blocked customer over the limit with overdue receivables", () => {
    const proposal = buildProposal({
      lines: [linked(cable, { proposedQuantity: 10 })],
      products: catalog,
      rollLengths,
      customerCode: "C009",
      customer: {
        code: "C009",
        active: false,
        hasOverdueReceivables: true,
        availableLimitCents: 50_000,
      },
    });
    expect(proposal.alerts.map((alert) => alert.kind).sort()).toEqual([
      "CREDIT_LIMIT_EXCEEDED",
      "CUSTOMER_NOT_ACTIVE",
      "OVERDUE_RECEIVABLES",
    ]);
  });

  it("has no customer alert when there is no customer to show", () => {
    const proposal = buildProposal({
      lines: [linked(cable, { proposedQuantity: 10 })],
      products: catalog,
      rollLengths,
      customerCode: null,
      customer: null,
    });
    expect(proposal.customerCode).toBeNull();
    expect(proposal.alerts).toEqual([]);
  });
});

describe("F25 / US-025 / RN-05 / RN-13 proposal prices", () => {
  const proposalFor = (...lines: LinkedLine[]) =>
    buildProposal({
      lines,
      products: catalog,
      rollLengths,
      customerCode: "C001",
      customer: goodCustomer,
    });

  it.each([
    [4_500, 300],
    [3_900, -300],
    [4_200, 0],
  ])(
    "compares a printed price of %i cents at the same unit",
    (price, delta) => {
      const proposal = proposalFor(
        linked(breaker, { printedPriceCents: price }),
      );
      expect(proposal.totalCents).toBe(16_800);
      expect(proposal.alerts.map((alert) => alert.kind)).toEqual(
        delta === 0 ? [] : ["PRICE_DIFFERS"],
      );
      expect(proposal.items[0]).toMatchObject({
        printedPriceCents: price,
        printedPriceInErpUnitCents: price,
        metresPerRoll: null,
        erpPriceCents: 4_200,
        priceDifferenceCents: delta,
      });
    },
  );

  it.each(["Un.", "pç", " UND "])(
    "compares a printed unit %j that means the ERP unit",
    (unit) => {
      const proposal = proposalFor(
        linked(breaker, { unit, printedPriceCents: 4_500 }),
      );
      expect(proposal.items[0]).toMatchObject({
        printedPriceInErpUnitCents: 4_500,
        priceDifferenceCents: 300,
      });
      expect(proposal.alerts.map((alert) => alert.kind)).toEqual([
        "PRICE_DIFFERS",
      ]);
    },
  );

  it.each(["cx", "kg", "m"])(
    "returns no difference and no price alert when the printed unit %j cannot be compared",
    (unit) => {
      const proposal = proposalFor(
        linked(breaker, { unit, printedPriceCents: 100 }),
      );
      expect(proposal.items[0]).toMatchObject({
        printedPriceCents: 100,
        printedPriceInErpUnitCents: null,
        metresPerRoll: null,
        erpPriceCents: 4_200,
        priceDifferenceCents: null,
      });
      expect(proposal.alerts).toEqual([]);
    },
  );

  it("keeps the ERP price available when the PDF price is absent", () => {
    const proposal = proposalFor(linked(breaker));
    expect(proposal.items[0]).toMatchObject({
      printedPriceCents: null,
      printedPriceInErpUnitCents: null,
      erpPriceCents: 4_200,
      priceDifferenceCents: null,
    });
  });

  it.each([null, "REMOVED"])(
    "returns no ERP price or difference for a line with unavailable product %s",
    (productCode) => {
      const proposal = proposalFor(
        linked(null, { productCode, printedPriceCents: 100 }),
      );
      expect(proposal.items[0]).toMatchObject({
        productCode,
        printedPriceCents: 100,
        printedPriceInErpUnitCents: null,
        erpPriceCents: null,
        priceDifferenceCents: null,
      });
    },
  );

  it("sums original PDF amounts including the line without a linked product", () => {
    const proposal = proposalFor(
      linked(breaker, {
        quantity: 2,
        proposedQuantity: 2,
        printedPriceCents: 100,
      }),
      linked(null, { quantity: 3, printedPriceCents: 250 }),
    );
    expect(proposal.totalCents).toBe(8_400);
    expect(proposal).toHaveProperty("printedTotalCents", 950);
  });

  it.each([
    { printedPriceCents: null },
    { quantity: null },
    { quantity: 0 },
    { quantity: -1 },
  ])(
    "returns an unavailable printed total for incomplete amounts %j",
    (incomplete) => {
      const proposal = proposalFor(
        linked(breaker, { quantity: 2, printedPriceCents: 100 }),
        linked(null, { quantity: 3, printedPriceCents: 250, ...incomplete }),
      );
      expect(proposal).toHaveProperty("printedTotalCents", null);
    },
  );

  it("rounds the printed total after summing fractional quantities", () => {
    const item = linked(null, { quantity: 1.25, printedPriceCents: 101 });
    expect(proposalFor(item, item)).toHaveProperty("printedTotalCents", 253);
  });

  it("totals the PDF in metres and compares its price per roll with the ERP", () => {
    const proposal = proposalFor(
      linked(conduit, {
        unit: "metros",
        quantity: 120,
        proposedQuantity: 3,
        printedPriceCents: 149,
        source: { page: 1, text: "120 m at R$ 1,49 per metre" },
      }),
    );
    expect(proposal.items[0]).toMatchObject({
      quantity: 3,
      unit: "RL",
      printedPriceCents: 149,
      source: { page: 1, text: "120 m at R$ 1,49 per metre" },
    });
    expect(proposal.alerts).toEqual([]);
    expect(proposal.totalCents).toBe(22_350);
    expect(proposal).toHaveProperty("printedTotalCents", 17_880);
    // R$ 1,49 per metre x 50 m = R$ 74,50, the ERP price of the roll.
    expect(proposal.items[0]).toMatchObject({
      printedUnit: "metros",
      printedPriceInErpUnitCents: 7_450,
      metresPerRoll: 50,
      erpPriceCents: 7_450,
      priceDifferenceCents: 0,
    });
  });

  it("signs the difference per roll and raises the price alert with it", () => {
    const proposal = proposalFor(
      linked(cable, {
        unit: "m",
        quantity: 200,
        proposedQuantity: 2,
        printedPriceCents: 210,
      }),
    );
    expect(proposal.items[0]).toMatchObject({
      printedPriceCents: 210,
      printedPriceInErpUnitCents: 21_000,
      metresPerRoll: 100,
      erpPriceCents: 18_990,
      priceDifferenceCents: 2_010,
    });
    expect(proposal.alerts).toEqual([
      expect.objectContaining({ kind: "PRICE_DIFFERS", productCode: "P0101" }),
    ]);
  });

  it.each(["", "  "])(
    "keeps the ERP unit when the printed unit is blank (%j)",
    (unit) => {
      const proposal = proposalFor(linked(breaker, { unit }));
      expect(proposal.items[0]).toMatchObject({
        unit: "UN",
        printedUnit: null,
        priceDifferenceCents: null,
      });
    },
  );
});
