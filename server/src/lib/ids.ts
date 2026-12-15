import { z } from "zod";
import { HttpError } from "./http-error.ts";

// Ids in URLs must be UUIDs. Anything else can't exist, so it's a 404,
// and it never reaches the database (which would reject it with an error).
export function idParam(value: string | undefined, what: string): string {
  if (!z.uuid().safeParse(value).success) throw new HttpError(404, `${what} not found`);
  return value!;
}
