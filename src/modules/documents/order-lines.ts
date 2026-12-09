import {
  chooseProduct,
  describesProduct,
  proposeQuantity,
} from "./order-proposal.js";
import type {
  CatalogProduct,
  ExtractedLine,
  LinkedLine,
} from "./order-proposal.js";
import { ROLL_LENGTHS } from "./roll-lengths.js";

/**
 * Links each extracted line to the catalog in code (RN-10, design D2): the
 * printed code first, then the description; each lookup is a run step.
 */
export function linkLines(
  lines: readonly ExtractedLine[],
  catalog: readonly CatalogProduct[],
  at: Date,
) {
  const steps: ReturnType<typeof productStep>[] = [];
  const linked = lines.map((line): LinkedLine => {
    const printed = line.printedCode?.trim().toUpperCase();
    const byCode = printed
      ? catalog.filter((product) => product.code.toUpperCase() === printed)
      : [];
    if (printed) steps.push(productStep("code", printed, byCode, at));
    let byDescription: CatalogProduct[] = [];
    if (byCode.length === 0) {
      byDescription = catalog.filter((product) =>
        describesProduct(line, product),
      );
      steps.push(
        productStep("description", line.description, byDescription, at),
      );
    }
    const { product, reviewReason } = chooseProduct(
      line,
      byCode,
      byDescription,
    );
    if (!product)
      return {
        ...line,
        productCode: null,
        proposedQuantity: null,
        reviewReason,
      };
    const proposed = proposeQuantity(line, product, ROLL_LENGTHS);
    return {
      ...line,
      productCode: product.code,
      proposedQuantity: proposed.quantity,
      reviewReason: proposed.reviewReason,
    };
  });
  return { lines: linked, steps };
}

/** A product lookup the portal ran, recorded as a step (F19 #18). */
function productStep(
  kind: "code" | "description",
  searched: string,
  found: readonly CatalogProduct[],
  at: Date,
) {
  return {
    kind: "TOOL_CALL" as const,
    tool: `product_lookup_${kind}`,
    inputSummary: JSON.stringify(searched),
    outputSummary: JSON.stringify(found.map((product) => product.code)),
    at,
  };
}
