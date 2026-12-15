import { prisma } from "../db.ts";
import { ACCESS_TOKEN_SECONDS, hashRefreshToken, newRefreshToken, signAccessToken } from "./auth.ts";
import { HttpError } from "./http-error.ts";

const REFRESH_DAYS = 30;
// A phone on a bad network may send the same refresh twice when the first response
// is lost. Within this window a repeat is just refused; after it, a repeat means the
// token was copied, so every session of that user is revoked.
const REUSE_GRACE_MS = 30_000;

export type Tokens = {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number; // seconds
};

export async function startSession(userId: string): Promise<Tokens> {
  const refreshToken = newRefreshToken();
  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_DAYS * 24 * 60 * 60 * 1000),
    },
  });
  return { accessToken: signAccessToken(userId), refreshToken, accessTokenExpiresIn: ACCESS_TOKEN_SECONDS };
}

const invalid = () => new HttpError(401, "Invalid or expired refresh token");

// Swaps a refresh token for a new pair. Each refresh token works exactly once.
export async function rotateSession(refreshToken: string): Promise<Tokens> {
  const session = await prisma.session.findUnique({ where: { tokenHash: hashRefreshToken(refreshToken) } });
  if (!session || session.revokedAt || session.expiresAt < new Date()) throw invalid();

  if (session.replacedAt) {
    if (Date.now() - session.replacedAt.getTime() > REUSE_GRACE_MS) {
      await prisma.session.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    throw invalid();
  }

  // Claim the token atomically: if two requests race, only one update matches.
  const claimed = await prisma.session.updateMany({
    where: { id: session.id, replacedAt: null },
    data: { replacedAt: new Date() },
  });
  if (claimed.count === 0) throw invalid();

  return startSession(session.userId);
}

// Logout. Unknown or already-revoked tokens are fine: the result is the same.
export async function endSession(refreshToken: string): Promise<void> {
  await prisma.session.updateMany({
    where: { tokenHash: hashRefreshToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
