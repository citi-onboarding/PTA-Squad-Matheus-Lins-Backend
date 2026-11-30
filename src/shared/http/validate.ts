import type { RequestHandler } from "express";
import type { ZodType } from "zod";

interface RequestSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

export function validate(schemas: RequestSchemas): RequestHandler {
  return (request, _response, next) => {
    if (schemas.body) request.body = schemas.body.parse(request.body);
    if (schemas.params)
      request.params = schemas.params.parse(
        request.params,
      ) as typeof request.params;
    // Express 5 exposes `query` through a getter without a setter, so the
    // parsed value is defined on the request instead of assigned.
    if (schemas.query)
      Object.defineProperty(request, "query", {
        value: schemas.query.parse(request.query),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    next();
  };
}
