import { prisma } from "../db.ts";
import { startChallenge, type ChallengeJson } from "./challenges.ts";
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

// The code was right: mark the email confirmed if that was the purpose, and sign in.
export async function finishChallenge(ch: { purpose: string; user: Account }) {
  if (ch.purpose === "VERIFY_EMAIL" && !ch.user.emailVerifiedAt) {
    await prisma.user.update({ where: { id: ch.user.id }, data: { emailVerifiedAt: new Date() } });
  }
  const { id, email, name } = ch.user;
  return { user: { id, email, name }, tokens: await startSession(id) };
}
