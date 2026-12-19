import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { ChallengePurpose } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { env } from "../env.ts";
import { HttpError } from "./http-error.ts";
import { getMailer } from "./mailer.ts";

// Six-digit codes sent by email. Used to prove an email address, as the second step of
// a sign-in (2FA), and to reset a password.

const CODE_MINUTES = 15;
const MAX_ATTEMPTS = 5; // wrong codes before the challenge is spent
const MAX_SENDS = 4; // the first email and three resends
const RESEND_SECONDS = 60;

const hashCode = (challengeId: string, code: string) =>
  createHmac("sha256", env.JWT_SECRET).update(`auth-code:${challengeId}:${code}`).digest("base64url");

// "ada@example.com" → "a**@example.com": enough to recognise, not to harvest.
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}${"*".repeat(Math.max(2, local.length - 1))}@${domain}`;
}

export type ChallengeJson = { id: string; purpose: ChallengePurpose; email: string; expiresAt: string };

const json = (id: string, purpose: ChallengePurpose, email: string, expiresAt: Date): ChallengeJson => ({
  id,
  purpose,
  email: maskEmail(email),
  expiresAt: expiresAt.toISOString(),
});

const SUBJECTS: Record<ChallengePurpose, string> = {
  VERIFY_EMAIL: "confirm your email",
  LOGIN: "your sign-in code",
  RESET_PASSWORD: "reset your password",
  DELETE_ACCOUNT: "delete your account",
};

async function deliver(to: string, purpose: ChallengePurpose, code: string, id: string) {
  const what = {
    VERIFY_EMAIL: "to confirm your email address",
    LOGIN: "to finish signing in",
    RESET_PASSWORD: "to reset your password",
    DELETE_ACCOUNT: "to delete your Site Log account. This can't be undone",
  }[purpose];
  const text = `Your Site Log code is ${code}.\n\nEnter it ${what}. It expires in ${CODE_MINUTES} minutes.\n\nIf you didn't ask for this, ignore this email: nothing changes without the code.`;
  const html = `<div style="font-family:system-ui,sans-serif;color:#1C2430;max-width:480px">
<p style="color:#E07B00;font-weight:700">Site Log</p>
<p>Enter this code ${what}:</p>
<p style="font-size:32px;letter-spacing:6px;font-weight:700;margin:16px 0">${code}</p>
<p style="color:#667085;font-size:14px">It expires in ${CODE_MINUTES} minutes. If you didn't ask for this, ignore this email: nothing changes without the code.</p></div>`;
  const mailer = getMailer();
  if (!mailer) {
    // Development without email set up: the code goes to the server's console.
    if (env.NODE_ENV !== "production") {
      console.info(`[dev] ${purpose} code for ${to}: ${code}`);
      return;
    }
    throw new HttpError(503, "Email isn't set up on this server, so codes can't be sent");
  }
  await mailer.send({
    to,
    subject: `Site Log: ${SUBJECTS[purpose]} (${code})`,
    text,
    html,
    idempotencyKey: `code-${id}-${code}`,
  });
}

const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

// Starts a challenge and emails its code. Earlier open challenges of the same purpose
// for this user are closed, so only the newest code works.
export async function startChallenge(
  user: { id: string; email: string },
  purpose: ChallengePurpose,
  setup?: { createFirm: string } | { joinFirm: string },
): Promise<ChallengeJson> {
  const id = randomUUID();
  const code = newCode();
  const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000);
  await prisma.$transaction([
    prisma.authChallenge.updateMany({ where: { userId: user.id, purpose, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.authChallenge.create({ data: { id, userId: user.id, purpose, codeHash: hashCode(id, code), expiresAt, setup } }),
  ]);
  await deliver(user.email, purpose, code, id);
  return json(id, purpose, user.email, expiresAt);
}

// Looks like a real challenge but leads nowhere: "forgot password" for an unknown email
// answers the same way as for a real one, so it doesn't reveal who has an account.
export function decoyChallenge(email: string): ChallengeJson {
  return json(randomUUID(), "RESET_PASSWORD", email, new Date(Date.now() + CODE_MINUTES * 60_000));
}

const wrongCode = () => new HttpError(400, "That code isn't right. Check the latest email from Site Log.");
const spent = () => new HttpError(410, "That code has expired. Ask for a new one.");

// Sends a fresh code for the same challenge, at most once a minute and a few times in all.
export async function resendChallenge(id: string): Promise<ChallengeJson> {
  const ch = await prisma.authChallenge.findUnique({ where: { id }, include: { user: { select: { email: true } } } });
  if (!ch || ch.usedAt || ch.attempts >= MAX_ATTEMPTS) throw spent();
  if (ch.sends >= MAX_SENDS) throw new HttpError(429, "Too many codes sent. Start again in a few minutes.");
  const wait = RESEND_SECONDS - Math.floor((Date.now() - ch.lastSentAt.getTime()) / 1000);
  if (wait > 0) throw new HttpError(429, `Wait ${wait} seconds before asking for another code.`);
  const code = newCode();
  const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000);
  // Only the sender that matched the count it read gets to send: no double resends.
  const claimed = await prisma.authChallenge.updateMany({
    where: { id, sends: ch.sends, usedAt: null },
    data: { codeHash: hashCode(id, code), sends: { increment: 1 }, lastSentAt: new Date(), expiresAt },
  });
  if (claimed.count === 0) throw new HttpError(429, "A new code is already on its way.");
  await deliver(ch.user.email, ch.purpose, code, id);
  return json(id, ch.purpose, ch.user.email, expiresAt);
}

// Checks a code and uses up the challenge. Returns it with its user.
export async function completeChallenge(id: string, code: string, purposes: ChallengePurpose[]) {
  const ch = await prisma.authChallenge.findUnique({ where: { id } });
  if (!ch || !purposes.includes(ch.purpose)) throw wrongCode();
  if (ch.usedAt || ch.expiresAt < new Date() || ch.attempts >= MAX_ATTEMPTS) throw spent();

  const given = Buffer.from(hashCode(id, code));
  const expected = Buffer.from(ch.codeHash);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    const after = await prisma.authChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } });
    if (after.attempts >= MAX_ATTEMPTS) throw new HttpError(410, "Too many wrong codes. Ask for a new one.");
    throw wrongCode();
  }
  // Use it up atomically: two requests with the right code can't both succeed.
  const used = await prisma.authChallenge.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date() } });
  if (used.count === 0) throw spent();
  return prisma.authChallenge.findUniqueOrThrow({ where: { id }, include: { user: true } });
}
