import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../env.ts";

// Fewer rounds in tests keeps the suite fast; never lower it in production.
const SALT_ROUNDS = env.NODE_ENV === "test" ? 4 : 10;

export const ACCESS_TOKEN_SECONDS = 15 * 60;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export function checkPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// Compared against when an email isn't registered, so a login attempt takes
// about as long either way and response time doesn't reveal which emails exist.
export const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", SALT_ROUNDS);

// Short-lived token sent with every request. Not stored anywhere; it simply expires.
export function signAccessToken(userId: string): string {
  return jwt.sign({ sub: userId }, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: ACCESS_TOKEN_SECONDS,
  });
}

// Returns the user id, or null for a missing, expired or tampered token.
export function verifyAccessToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
    return typeof payload === "object" && typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

// Refresh tokens are random, not JWTs: they're looked up in the database anyway,
// so the database can revoke them.
export function newRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

// Only this hash is stored, so a leaked database copy doesn't contain usable tokens.
// SHA-256 (not bcrypt) is enough: the token is 256 random bits, not a guessable password.
export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
