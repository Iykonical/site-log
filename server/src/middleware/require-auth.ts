import type { Request, RequestHandler } from "express";
import { prisma } from "../db.ts";
import { verifyAccessToken } from "../lib/auth.ts";
import { HttpError } from "../lib/http-error.ts";
import { publicUserSelect, type PublicUser } from "../lib/users.ts";

// Rejects the request with 401 unless it has "Authorization: Bearer <access token>"
// for a user that still exists. On success, sets req.user.
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  const userId = token ? verifyAccessToken(token) : null;
  if (!userId) throw new HttpError(401, "Not authenticated");

  // A deleted account's access token stops working at once, not when it expires.
  const user = await prisma.user.findUnique({ where: { id: userId, deletedAt: null }, select: publicUserSelect });
  if (!user) throw new HttpError(401, "Not authenticated");

  req.user = user;
  next();
};

// For handlers mounted behind requireAuth.
export function currentUser(req: Request): PublicUser {
  if (!req.user) throw new HttpError(401, "Not authenticated");
  return req.user;
}
