import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { env } from "../env.ts";
import { gmailMailer } from "./gmail.ts";

export type Email = {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  // Resend drops a repeat with the same key within 24 hours, so a retried job can't
  // send the same email twice.
  idempotencyKey: string;
};

export interface Mailer {
  readonly kind: "resend" | "gmail" | "preview" | "memory";
  send(email: Email): Promise<{ id: string }>;
}

// https://resend.com/docs/api-reference/emails/send-email (read 16 Dec 2026).
// Sending needs EMAIL_FROM on a domain verified in Resend.
export function resendMailer(apiKey: string, from: string): Mailer {
  return {
    kind: "resend",
    async send(email) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": email.idempotencyKey,
        },
        body: JSON.stringify({
          from,
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
          // UNVERIFIED: the docs list `headers` as "custom headers" without naming
          // which are allowed; List-Unsubscribe is a standard header we pass through.
          headers: email.headers,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
        name?: string;
      };
      if (!res.ok || !body.id)
        throw new Error(`Resend ${res.status}: ${body.message ?? body.name ?? "no id returned"}`);
      return { id: body.id };
    },
  };
}

// Development: each email becomes an HTML file you can open in a browser.
export function previewMailer(dir: string): Mailer {
  return {
    kind: "preview",
    async send(email) {
      await mkdir(dir, { recursive: true });
      const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${email.idempotencyKey.slice(-12)}`;
      await writeFile(
        join(dir, `${id}.html`),
        `<!-- To: ${email.to}\n     Subject: ${email.subject} -->\n${email.html}`,
      );
      return { id };
    },
  };
}

// Tests: keeps what was sent; `failFor` makes sends to an address throw.
export class MemoryMailer implements Mailer {
  readonly kind = "memory" as const;
  sent: Email[] = [];
  failFor = new Set<string>();
  async send(email: Email) {
    if (this.failFor.has(email.to)) throw new Error(`Simulated failure for ${email.to}`);
    this.sent.push(email);
    return { id: `mem-${this.sent.length}` };
  }
}

let override: Mailer | null | undefined;
// Tests swap the mailer in; undefined goes back to the environment's choice.
export function setMailer(mailer: Mailer | null | undefined) {
  override = mailer;
}

export function getMailer(): Mailer | null {
  if (override !== undefined) return override;
  // Resend once there's a verified domain; until then, a Gmail account.
  if (env.RESEND_API_KEY && env.EMAIL_FROM) return resendMailer(env.RESEND_API_KEY, env.EMAIL_FROM);
  if (env.GMAIL_CLIENT_ID && env.GMAIL_REFRESH_TOKEN && env.EMAIL_FROM) {
    const creds = {
      clientId: env.GMAIL_CLIENT_ID,
      clientSecret: env.GMAIL_CLIENT_SECRET,
      refreshToken: env.GMAIL_REFRESH_TOKEN,
    };
    return gmailMailer(creds, env.EMAIL_FROM);
  }
  if (env.EMAIL_PREVIEW_DIR) return previewMailer(env.EMAIL_PREVIEW_DIR);
  return null;
}
