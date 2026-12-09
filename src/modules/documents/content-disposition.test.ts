import { describe, expect, it } from "vitest";

import { inlineDisposition } from "./content-disposition.js";

describe("F18 / US-018 inline Content-Disposition for the stored PDF", () => {
  it("keeps a plain ASCII name in both parameters", () => {
    expect(inlineDisposition("pedido-4471.pdf")).toBe(
      "inline; filename=\"pedido-4471.pdf\"; filename*=UTF-8''pedido-4471.pdf",
    );
  });

  it("encodes accents as UTF-8 and replaces them in the ASCII fallback", () => {
    expect(inlineDisposition("Pedido reposição.pdf")).toBe(
      "inline; filename=\"Pedido reposi__o.pdf\"; filename*=UTF-8''Pedido%20reposi%C3%A7%C3%A3o.pdf",
    );
  });

  it("never lets a quote or a backslash close the quoted fallback", () => {
    expect(inlineDisposition('a"b\\c.pdf')).toBe(
      "inline; filename=\"a_b_c.pdf\"; filename*=UTF-8''a%22b%5Cc.pdf",
    );
  });

  it("never lets a line break or another control character into the header", () => {
    expect(inlineDisposition("a\r\nb\tc.pdf")).toBe(
      "inline; filename=\"a__b_c.pdf\"; filename*=UTF-8''a%0D%0Ab%09c.pdf",
    );
  });

  it("percent-encodes the characters RFC 5987 leaves out of attr-char", () => {
    expect(inlineDisposition("it's (1)*.pdf")).toBe(
      "inline; filename=\"it's (1)*.pdf\"; filename*=UTF-8''it%27s%20%281%29%2A.pdf",
    );
  });
});
