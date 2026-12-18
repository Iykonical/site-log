import { prisma } from "../db.ts";
import { startChallenge, type ChallengeJson } from "./challenges.ts";
import { createFirm, joinFirm, type FirmJson } from "./firm-setup.ts";
import { HttpError } from "./http-error.ts";
import { startSession, type Tokens } from "./sessions.ts";
import type { PublicUser } from "./users.ts";

type Account = { id: string; email: string; name: string; emailVerifiedAt: Date | null; twoFactorEnabled: boolean };

// A second step at sign-in for anyone who switched it on, and for every firm owner and
// admin, who can see and change everything in their firm.
export async function needsTwoFactor(user: Pick<Account, "id" | "twoFactorEnabled">): Promise<boolean> {
  if (user.twoFactorEnabled) return true;
  return (await requiredTwoFactor(user.id)) !== null;
}

// Why 2FA is required for this user (their firm role), or null if it's their choice.
export async function requiredTwoFactor(userId: string): Promise<string | null> {
  const admin = await prisma.orgMember.findFirst({
    where: { userId, role: { in: ["OWNER", "ADMIN"] } },
    select: { role: true, org: { select: { name: true } } },
  });
  if (!admin) return null;
  return `${admin.role === "OWNER" ? "owners" : "admins"} of ${admin.org.name}`;
}

export type SignInResult = { user: PublicUser; tokens: Tokens } | { challenge: ChallengeJson };

// After a correct password: a session, or the code the user must enter first.
// An unconfirmed email gets its confirmation code (which also counts as the second step).
export async function signInOrChallenge(user: Account): Promise<SignInResult> {
  if (!user.emailVerifiedAt) return { challenge: await startChallenge(user, "VERIFY_EMAIL") };
  if (await needsTwoFactor(user)) return { challenge: await startChallenge(user, "LOGIN") };
  return { user: { id: user.id, email: user.email, name: user.name }, tokens: await startSession(user.id) };
}

type Setup = { createFirm?: string; joinFirm?: string };

// The code was right: mark the email confirmed if that was the purpose, finish the firm
// step chosen at signup, and sign in. A firm step that fails (the invite was used or
// expired meanwhile) doesn't block signing in: the app shows why and offers it again.
export async function finishChallenge(ch: { purpose: string; setup?: unknown; user: Account }) {
  let firm: FirmJson | undefined;
  let setupError: string | undefined;
  if (ch.purpose === "VERIFY_EMAIL" && !ch.user.emailVerifiedAt) {
    await prisma.user.update({ where: { id: ch.user.id }, data: { emailVerifiedAt: new Date() } });
    const setup = (ch.setup ?? {}) as Setup;
    try {
      if (setup.createFirm) firm = await createFirm(ch.user.id, setup.createFirm);
      else if (setup.joinFirm) firm = await joinFirm(ch.user.id, setup.joinFirm);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      setupError = err.message;
    }
  }
  const { id, email, name } = ch.user;
  return { user: { id, email, name }, tokens: await startSession(id), firm, setupError };
}
