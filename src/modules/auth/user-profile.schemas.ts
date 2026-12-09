import { Role } from "../../shared/database/generated/enums.js";
import { z } from "../../shared/http/openapi-zod.js";

export const publicUserFields = {
  id: z.number().int(),
  name: z.string(),
  email: z.string(),
  role: z.enum(Role),
};
