import type { ErrorRequestHandler } from "express";
import { HttpError } from "../lib/http-error.ts";

// Express 5 forwards errors thrown in async handlers here automatically.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.details });
    return;
  }

  // Body that isn't valid JSON (raised by express.json()).
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: "Malformed JSON body" });
    return;
  }

  // Body too large for the route's limit.
  if (err?.type === "entity.too.large") {
    res.status(413).json({ error: "Request body too large" });
    return;
  }

  // Unique constraint hit, e.g. two signups with the same email at once.
  if (err?.code === "P2002") {
    res.status(409).json({ error: "Already exists" });
    return;
  }

  console.error(err);
  res.status(500).json({ error: "Internal server error" });
};
