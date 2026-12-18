import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMime, gmailMailer } from "../src/lib/gmail.ts";
import type { Email } from "../src/lib/mailer.ts";

// The Gmail sender, with Google's two endpoints faked (no network in tests).

afterEach(() => vi.unstubAllGlobals());

const email = (overrides: Partial<Email> = {}): Email => ({
  to: "chi@example.com",
  subject: "Lekki Villas: week of 7 Dec – 13 Dec",
  html: "<p>Hello Chi, ₦ and é survive</p>",
  text: "Hello Chi, ₦ and é survive",
  headers: { "List-Unsubscribe": "<https://api.example/unsub>" },
  idempotencyKey: "k",
  ...overrides,
});

type Call = { url: string; body: string; auth: string | null };

function fakeGoogle({ tokenStatus = 200 } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      calls.push({ url, body: String(init.body), auth: headers.get("authorization") });
      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        return tokenStatus === 200
          ? Response.json({ access_token: "at-1", expires_in: 3599 })
          : Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 });
      }
      return Response.json({ id: `msg-${calls.length}` });
    }),
  );
  return calls;
}

// Undo base64url, then each MIME part's base64.
function decode(raw: string) {
  const mime = Buffer.from(raw, "base64url").toString("utf8");
  const [head] = mime.split("\r\n\r\n");
  const parts = [...mime.matchAll(/charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/g)].map((m) =>
    Buffer.from(m[1]!.replace(/\r\n/g, ""), "base64").toString("utf8"),
  );
  return { head: head!, parts, mime };
}

describe("the Gmail sender", () => {
  it("signs in with the refresh token once, then sends a MIME email with text and HTML", async () => {
    const calls = fakeGoogle();
    const mailer = gmailMailer({ clientId: "cid", clientSecret: "sec", refreshToken: "rt" }, "Site Log <updates@gmail.com>");

    expect(await mailer.send(email())).toEqual({ id: "msg-2" });
    await mailer.send(email({ to: "dayo@example.com" }));
    expect(calls.map((c) => c.url)).toEqual([
      "https://oauth2.googleapis.com/token",
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    ]);
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      client_id: "cid",
      client_secret: "sec",
      grant_type: "refresh_token",
      refresh_token: "rt",
    });
    expect(calls[1]!.auth).toBe("Bearer at-1");

    const { head, parts } = decode(JSON.parse(calls[1]!.body).raw);
    expect(head).toContain("From: Site Log <updates@gmail.com>\r\nTo: chi@example.com\r\n");
    // Non-ASCII subjects are encoded, so they arrive intact.
    const subject = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(head)![1]!;
    expect(Buffer.from(subject, "base64").toString("utf8")).toBe("Lekki Villas: week of 7 Dec – 13 Dec");
    expect(head).toContain("List-Unsubscribe: <https://api.example/unsub>");
    expect(parts).toEqual(["Hello Chi, ₦ and é survive", "<p>Hello Chi, ₦ and é survive</p>"]);
  });

  it("explains an expired or revoked key", async () => {
    fakeGoogle({ tokenStatus: 400 });
    const mailer = gmailMailer({ clientId: "cid", refreshToken: "rt" }, "updates@gmail.com");
    await expect(mailer.send(email())).rejects.toThrow("Gmail sign-in failed (400): invalid_grant Token has been expired or revoked.");
  });
});

describe("the email's headers", () => {
  it("refuse line breaks, so text from the site can't add headers", () => {
    expect(() => buildMime("a@gmail.com", email({ subject: "Villas\r\nBcc: x@evil.test" }), "b")).toThrow(/subject/);
    expect(() => buildMime("a@gmail.com", email({ to: "x@y.test\nBcc: z@evil.test" }), "b")).toThrow(/recipient/);
  });

  it("keep plain ASCII subjects as they are, and wrap long bodies at 76 characters", () => {
    const mime = buildMime("a@gmail.com", email({ subject: "Week of 7 Dec", text: "x".repeat(500) }), "b");
    expect(mime).toContain("Subject: Week of 7 Dec\r\n");
    const lines = mime.split("\r\n");
    expect(Math.max(...lines.filter((l) => /^[A-Za-z0-9+/=]+$/.test(l)).map((l) => l.length))).toBe(76);
  });
});
