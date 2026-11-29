import express from "express";
import type { NextFunction, Request, Response } from "express";
import supertest from "supertest";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { validate } from "./validate.js";

describe("validate", () => {
  it("parses body, params, and query before continuing", () => {
    const request = {
      body: { count: "2" },
      params: { id: "5" },
      query: { active: "true" },
    } as unknown as Request;
    const next = vi.fn() as NextFunction;

    validate({
      body: z.object({ count: z.coerce.number() }),
      params: z.object({ id: z.coerce.number() }),
      query: z.object({ active: z.coerce.boolean() }),
    })(request, {} as Response, next);

    expect(request.body).toEqual({ count: 2 });
    expect(request.params).toEqual({ id: 5 });
    expect(request.query).toEqual({ active: true });
    expect(next).toHaveBeenCalledOnce();
  });

  it("exposes the parsed query to the next handler of a real Express request", async () => {
    const app = express();
    app.get(
      "/items",
      validate({ query: z.object({ page: z.coerce.number() }) }),
      (request, response) => {
        response.json(request.query);
      },
    );

    await supertest(app).get("/items?page=2").expect(200, { page: 2 });
  });

  it("throws when the contract is invalid", () => {
    const middleware = validate({
      body: z.object({ name: z.string().min(1) }),
    });
    expect(() =>
      middleware({ body: {} } as Request, {} as Response, vi.fn()),
    ).toThrow();
  });

  it("parses configured params and leaves body and query unchanged", () => {
    const request = {
      body: { count: "2" },
      params: { id: "5" },
      query: { active: "true" },
    } as unknown as Request;
    const next = vi.fn() as NextFunction;

    validate({ params: z.object({ id: z.coerce.number() }) })(
      request,
      {} as Response,
      next,
    );

    expect(request.params).toEqual({ id: 5 });
    expect(request.body).toEqual({ count: "2" });
    expect(request.query).toEqual({ active: "true" });
    expect(next).toHaveBeenCalledOnce();
  });
});
