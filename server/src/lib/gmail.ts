import type { Email, Mailer } from "./mailer.ts";

// Sends through a Gmail account with the Gmail API, for when there's no domain for
// Resend yet. It uses HTTPS: Render's free plan blocks the SMTP ports (25, 465, 587).
//
// Read 18 Dec 2026:
// - Send: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send
//   POST .../users/me/messages/send with { raw }: the RFC 2822 message, base64url-encoded.
//   The gmail.send scope is enough.
// - Tokens: https://developers.google.com/identity/protocols/oauth2/native-app
//   POST https://oauth2.googleapis.com/token, grant_type=refresh_token.
// Gmail has no idempotency key; the weekly job's database claim stops double sends.

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

export type GmailCredentials = { clientId: string; clientSecret?: string; refreshToken: string };

// A header value can't contain a line break: that would let text from the site add
// headers of its own.
function headerSafe(value: string, what: string): string {
  if (/[\r\n]/.test(value)) throw new Error(`Line break in the email's ${what}`);
  return value;
}

// RFC 2047 encoding, so any characters (and no injected syntax) survive in a header.
const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);

// Base64 in lines of 76 characters, as MIME requires.
const base64Lines = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");

export function buildMime(from: string, email: Email, boundary: string): string {
  const headers = [
    `From: ${headerSafe(from, "sender")}`,
    `To: ${headerSafe(email.to, "recipient")}`,
    `Subject: ${encodeWord(headerSafe(email.subject, "subject"))}`,
    "MIME-Version: 1.0",
    ...Object.entries(email.headers ?? {}).map(([k, v]) => `${headerSafe(k, "header name")}: ${headerSafe(v, "header")}`),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", base64Lines(body)].join("\r\n");
  return [...headers, "", part("text/plain", email.text), part("text/html", email.html), `--${boundary}--`, ""].join("\r\n");
}

export function gmailMailer(creds: GmailCredentials, from: string): Mailer {
  let cached: { token: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const body = new URLSearchParams({
      client_id: creds.clientId,
      grant_type: "refresh_token",
      refresh_token: creds.refreshToken,
    });
    if (creds.clientSecret) body.set("client_secret", creds.clientSecret);
    const res = await fetch(TOKEN_URL, { method: "POST", body, signal: AbortSignal.timeout(15_000) });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !data.access_token) {
      // invalid_grant: the key was revoked or expired (e.g. the Google password changed).
      // Run `npm run gmail:auth` again and update GMAIL_REFRESH_TOKEN.
      throw new Error(`Gmail sign-in failed (${res.status}): ${data.error ?? ""} ${data.error_description ?? ""}`.trim());
    }
    cached = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
    return cached.token;
  }

  return {
    kind: "gmail",
    async send(email) {
      const boundary = `sl-${crypto.randomUUID()}`;
      const raw = Buffer.from(buildMime(from, email, boundary), "utf8").toString("base64url");
      const res = await fetch(SEND_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
      if (!res.ok || !data.id) throw new Error(`Gmail ${res.status}: ${data.error?.message ?? "no id returned"}`);
      return { id: data.id };
    },
  };
}
