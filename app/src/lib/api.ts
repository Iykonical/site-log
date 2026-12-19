import { API_URL, IS_WEB } from "./config";
import { tokenStore } from "./token-store";
import type { Tokens } from "./types";

export class ApiError extends Error {
  status: number; // 0 = couldn't reach the server
  body: Record<string, unknown>;

  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export const isOffline = (err: unknown) => err instanceof ApiError && err.status === 0;

// A request on a weak or wrong network often hangs instead of failing. Give up after a
// while and treat it as "no connection", so the app shows offline instead of spinning.
export const REQUEST_TIMEOUT_MS = 15_000;

export async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    // The web's sign-in cookie must travel, also to a dev API on another port.
    return await fetch(url, { ...init, signal: controller.signal, ...(IS_WEB && { credentials: "include" as const }) });
  } catch {
    throw new ApiError(0, "Can't reach the server");
  } finally {
    clearTimeout(timer);
  }
}

// ---- Session -------------------------------------------------------------
// The access token is short-lived (15 min) and kept in memory. When it's about to
// expire, or a request gets 401, the refresh token is swapped for a new pair.

let accessToken: string | null = null;
let accessExpiresAt = 0;
let refreshInFlight: Promise<RefreshResult> | null = null;
let onSignedOut: () => void = () => {};

type RefreshResult = "ok" | "invalid" | "offline";

// Called when the server rejects our refresh token (expired, revoked, logged out elsewhere).
export function setSignedOutHandler(handler: () => void) {
  onSignedOut = handler;
}

export async function saveTokens(tokens: Tokens) {
  accessToken = tokens.accessToken;
  accessExpiresAt = Date.now() + tokens.accessTokenExpiresIn * 1000;
  // On the web the server keeps it in a cookie instead, and never sends it.
  if (tokens.refreshToken) await tokenStore.setRefreshToken(tokens.refreshToken);
}

export async function clearTokens() {
  accessToken = null;
  accessExpiresAt = 0;
  await tokenStore.clear();
}

// Each refresh token works once, so two refreshes at the same moment would make the
// second one fail. All callers share one in-flight refresh instead.
export function refreshSession(): Promise<RefreshResult> {
  refreshInFlight ??= (async (): Promise<RefreshResult> => {
    const refreshToken = IS_WEB ? null : await tokenStore.getRefreshToken();
    if (!IS_WEB && !refreshToken) return "invalid";
    let res: Response;
    try {
      res = await fetchWithTimeout(`${API_URL}/api/auth/${IS_WEB ? "web/refresh" : "refresh"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: IS_WEB ? "{}" : JSON.stringify({ refreshToken }),
      });
    } catch {
      return "offline";
    }
    if (res.status === 401) {
      await clearTokens();
      return "invalid";
    }
    if (!res.ok) return "offline"; // server trouble: keep the session, try later
    await saveTokens((await res.json()) as Tokens);
    return "ok";
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

// A token valid for at least another minute, refreshing first if needed.
export async function freshAccessToken({ force = false } = {}): Promise<string> {
  if (!force && accessToken && accessExpiresAt - Date.now() > 60_000) return accessToken;
  const result = await refreshSession();
  if (result === "ok" && accessToken) return accessToken;
  if (result === "offline") throw new ApiError(0, "Can't reach the server");
  onSignedOut();
  throw new ApiError(401, "Your session has ended. Please log in again.");
}

// The current token without refreshing, for image requests (which can't await).
export const currentAccessToken = () => accessToken;

// ---- Requests ------------------------------------------------------------

type Options = { method?: string; body?: unknown; auth?: boolean };

export async function api<T>(path: string, { method = "GET", body, auth = true }: Options = {}): Promise<T> {
  const send = async (token: string | null) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetchWithTimeout(`${API_URL}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  let res = await send(auth ? await freshAccessToken() : null);
  // The token can still be refused (e.g. revoked); refresh once and retry.
  if (res.status === 401 && auth) res = await send(await freshAccessToken({ force: true }));

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(res.status, typeof data.error === "string" ? data.error : `Request failed (${res.status})`, data);
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "Something went wrong. Please try again.";
}
