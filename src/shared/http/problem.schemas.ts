import { z } from "./openapi-zod.js";

const problemDetailsSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
    requestId: z.string().optional(),
  })
  .openapi("AdministrativeProblem");

export function problemResponse(description: string) {
  return {
    description,
    content: { "application/problem+json": { schema: problemDetailsSchema } },
  };
}
