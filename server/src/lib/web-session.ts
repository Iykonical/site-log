import type { Request, Response } from "express";
import { env } from "../env.ts";
import type { Tokens } from "./sessions.ts";

// The client web page keeps its refresh token in an httpOnly cookie, so scripts on the
// page (including any injected ones) can't read it. The short-lived access token is
// returned in the body and kept in memory only. Phones keep using the JSON fields.
//
// SameSite=Strict: browsers don't send the cookie on requests started by other sites,
// which is the CSRF protection for the refresh and logout endpoints.
const COOKIE = "sl_refresh";
const PATH = "/api/auth/web";
const REFRESH_DAYS = 30; // matches sessions.ts

export function setRefreshCookie(res: Response, refreshToken: string) {
  res.cookie(COOKIE, refreshToken, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    path: PATH,
    maxAge: REFRESH_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(COOKIE, { httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "strict", path: PATH });
}

export function readRefreshCookie(req: Request): string | null {
  for (const part of (req.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return decodeURIComponent(rest.join("="));
  }
  return null;
}

// Response body for the web: everything except the refresh token.
export function webTokens(res: Response, tokens: Tokens) {
  setRefreshCookie(res, tokens.refreshToken);
  return { accessToken: tokens.accessToken, accessTokenExpiresIn: tokens.accessTokenExpiresIn };
}
