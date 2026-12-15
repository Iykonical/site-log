import type { z } from "zod";
import { HttpError } from "./http-error.ts";

// Validates untrusted input (a request body, params) against a schema.
// Returns typed data, or throws a 400 listing every problem found.
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const message = result.error.issues
      .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    throw new HttpError(400, message);
  }
  return result.data;
}
