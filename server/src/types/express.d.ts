import type { PublicUser } from "../lib/users.ts";

// Adds req.user, set by the requireAuth middleware.
declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export {};
