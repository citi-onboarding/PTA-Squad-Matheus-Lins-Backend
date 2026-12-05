import { describe, expect, it } from "vitest";

import {
  legacySellerName,
  parseCustomerCode,
  parseInstallment,
  parseLegacyAmount,
  parseLegacyDate,
  parseOrderQuantity,
  parseOrderStatus,
  parseReceivableStatus,
} from "./history-load.parsers.js";

const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

describe("F11 / US-011 legacy value parsers", () => {
  describe("dates (Recife midnight, day before month)", () => {
    it.each([
      ["02/01/2025", "2025-01-02"],
      ["04/01/25", "2025-01-04"],
      ["04-01-2025", "2025-01-04"],
      ["08.01.2025", "2025-01-08"],
      ["2025-01-04", "2025-01-04"],
      ["2025-01-04T10:30:00", "2025-01-04"],
      ["2025-01-04 10:30:00", "2025-01-04"],
      ["45691", "2025-02-03"],
      [" 30/09/2026 ", "2026-09-30"],
    ])("reads %j as %s", (text, date) => {
      expect(parseLegacyDate(text)).toEqual(recifeMidnight(date));
    });

    it.each(["31/31/2025", "30/02/2025", "abc", "", "12345", "1/2"])(
      "does not read %j",
      (text) => {
        expect(parseLegacyDate(text)).toBeUndefined();
      },
    );
  });

  describe("amounts (integer cents, RN-13)", () => {
    it.each([
      ["R$ 325,50", 32_550],
      ["9.346,12", 934_612],
      ["2358,78", 235_878],
      ["9346.14", 934_614],
      ["R$ 1.234,56", 123_456],
      ["-1200,00", -120_000],
      ["1500", 150_000],
      ["7,5", 750],
    ])("reads %j as %i cents", (text, cents) => {
      expect(parseLegacyAmount(text)).toBe(cents);
    });

    it.each(["1.234", "abc", "", "12,345", "1,2,3"])(
      "does not read the ambiguous or unreadable %j",
      (text) => {
        expect(parseLegacyAmount(text)).toBeUndefined();
      },
    );
  });

  describe("installments", () => {
    it.each([
      ["1/3", "1/3"],
      ["01/03", "1/3"],
      ["1 de 3", "1/3"],
      [" 3/3 ", "3/3"],
    ])("reads %j as %s", (text, installment) => {
      expect(parseInstallment(text)).toBe(installment);
    });

    it.each(["0/3", "4/3", "x", "", "1/0"])("does not read %j", (text) => {
      expect(parseInstallment(text)).toBeUndefined();
    });
  });

  describe("statuses", () => {
    it.each([
      ["pago", "PAID"],
      [" PAGO ", "PAID"],
      ["Em aberto", "OPEN"],
      ["em  aberto", "OPEN"],
      ["vencido", "OVERDUE"],
      ["Vencido ", "OVERDUE"],
    ] as const)("reads %j as %s", (text, status) => {
      expect(parseReceivableStatus(text)).toEqual({ kind: "status", status });
    });

    it.each(["Estornado", " estornado "])("marks %j as reversed", (text) => {
      expect(parseReceivableStatus(text)).toEqual({ kind: "reversed" });
    });

    it.each(["cancelado", "", "ok"])("does not read %j", (text) => {
      expect(parseReceivableStatus(text)).toBeUndefined();
    });
  });

  describe("customer codes", () => {
    it.each([
      ["C0004", "C0004"],
      ["c0004", "C0004"],
      [" C0004 ", "C0004"],
    ])("reads %j as the standard code %s", (text, code) => {
      expect(parseCustomerCode(text)).toEqual({ kind: "standard", code });
    });

    it("zero-pads a 3-digit code, to be confirmed against the order", () => {
      expect(parseCustomerCode("C004")).toEqual({
        kind: "three-digit",
        code: "C0004",
      });
    });

    it.each(["", "   "])("marks %j as empty", (text) => {
      expect(parseCustomerCode(text)).toEqual({ kind: "empty" });
    });

    it.each(["C00004", "X12", "Empresa Alfa Ltda", "C04"])(
      "does not read %j",
      (text) => {
        expect(parseCustomerCode(text)).toBeUndefined();
      },
    );
  });
});

describe("F11 / US-011 legacy order parsers", () => {
  describe("order quantities", () => {
    it.each([
      ["3", 3],
      [" 12 ", 12],
      ["2,0", 2],
      ["2,00", 2],
      ["2500", 2500],
    ])("reads %j as %i with no unit", (text, quantity) => {
      expect(parseOrderQuantity(text)).toEqual({ quantity });
    });

    it.each([
      ["19 un", 19, "un"],
      ["19un", 19, "un"],
      ["4 CX", 4, "CX"],
    ])("reads %j as %i with the unit %s", (text, quantity, unit) => {
      expect(parseOrderQuantity(text)).toEqual({ quantity, unit });
    });

    it.each(["2,5", "0", "-1", "", "abc", "1.000", "19 un 2"])(
      "does not read %j",
      (text) => {
        expect(parseOrderQuantity(text)).toBeUndefined();
      },
    );
  });

  describe("order statuses", () => {
    it.each(["Faturado", "faturado ", "FATURADO"])(
      "reads %j as INVOICED",
      (text) => {
        expect(parseOrderStatus(text)).toBe("INVOICED");
      },
    );

    it.each(["Cancelado", "cancelado ", "CANCELADO"])(
      "reads %j as CANCELLED",
      (text) => {
        expect(parseOrderStatus(text)).toBe("CANCELLED");
      },
    );

    it.each(["devolvido", "", "pago"])("does not read %j", (text) => {
      expect(parseOrderStatus(text)).toBeUndefined();
    });
  });

  describe("seller nicknames (first-read table)", () => {
    it.each([
      ["Patricia Lins", "Patrícia Lins"],
      ["Patrícia", "Patrícia Lins"],
      ["Paty", "Patrícia Lins"],
      [" paty ", "Patrícia Lins"],
      ["Juliana", "Juliana Freitas"],
      ["Ju Freitas", "Juliana Freitas"],
      ["Carla", "Carla Menezes"],
      ["Carla M.", "Carla Menezes"],
      ["Carlinha", "Carla Menezes"],
      ["Rodrigo", "Rodrigo Albuquerque"],
      ["Rodrigo A.", "Rodrigo Albuquerque"],
      ["Marcos", "Marcos Viana"],
      ["MARCOS V.", "Marcos Viana"],
    ])("translates %j to %s", (nickname, name) => {
      expect(legacySellerName(nickname)).toBe(name);
    });

    it.each(["Zé", "", "Patricia L."])("does not translate %j", (nickname) => {
      expect(legacySellerName(nickname)).toBeUndefined();
    });
  });
});
