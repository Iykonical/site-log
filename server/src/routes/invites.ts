import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { checkPassword, DUMMY_HASH, hashPassword, hashRefreshToken } from "../lib/auth.ts";
import { HttpError } from "../lib/http-error.ts";
import { signInOrChallenge } from "../lib/signin.ts";
import { parse } from "../lib/validate.ts";
import { webTokens } from "../lib/web-session.ts";

// Accepting an invite link. No auth needed to look at one: the token is the secret.
export const invitesRouter = Router();

const tokenParam = z.string().min(20).max(100);
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// New client: name, email and a password. Existing account: email and password.
const acceptSchema = z.union([
  z.object({ name: z.string().trim().min(1).max(80), email, password: z.string().min(8, "must be at least 8 characters").max(72) }),
  z.object({ email, password: z.string().min(1).max(72) }),
]);

const emailTaken = () =>
  new HttpError(409, "An account with that email already exists. Choose \"I already have a Site Log account\" and sign in.");
const gone = () => new HttpError(410, "This invite link has expired or was already used. Ask for a new one.");

async function findUsableInvite(token: string) {
  const invite = await prisma.invite.findUnique({
    where: { tokenHash: hashRefreshToken(token) },
    include: { project: { select: { id: true, name: true } }, createdBy: { select: { name: true } } },
  });
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) throw gone();
  return invite;
}

// What the invite page shows before the client signs up.
invitesRouter.get("/:token", async (req, res) => {
  const invite = await findUsableInvite(parse(tokenParam, req.params.token));
  res.json({
    invite: { projectName: invite.project.name, invitedBy: invite.createdBy.name, expiresAt: invite.expiresAt },
  });
});

// Creates the account (or checks the password of an existing one), uses up the
// invite, and adds the user to the project as a client. Signs them in on the web.
invitesRouter.post("/:token/accept", async (req, res) => {
  const token = parse(tokenParam, req.params.token);
  const body = parse(acceptSchema, req.body);
  const invite = await findUsableInvite(token);

  // Check the password (existing account) or hash it (new account) before the transaction.
  let existingUserId: string | null = null;
  let newPasswordHash: string | null = null;
  if ("name" in body) {
    if (await prisma.user.findUnique({ where: { email: body.email } })) throw emailTaken();
    newPasswordHash = await hashPassword(body.password);
  } else {
    const user = await prisma.user.findUnique({ where: { email: body.email } });
    const ok = await checkPassword(body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, "Incorrect email or password");
    existingUserId = user.id;
  }

  // One transaction, so a failed claim never leaves a new account behind.
  const userId = await prisma
    .$transaction(async (tx) => {
      // Claim the invite atomically: of two simultaneous uses, only one matches.
      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) throw gone();
      const id =
        existingUserId ??
        (
          await tx.user.create({
            data: { name: (body as { name: string }).name, email: body.email, passwordHash: newPasswordHash! },
            select: { id: true },
          })
        ).id;
      await tx.invite.update({ where: { id: invite.id }, data: { usedById: id } });
      // Someone already on the project (say, a supervisor) keeps their role.
      await tx.projectMember.upsert({
        where: { projectId_userId: { projectId: invite.projectId, userId: id } },
        create: { projectId: invite.projectId, userId: id, role: invite.role },
        update: {},
      });
      return id;
    })
    .catch((err: unknown) => {
      // The same email signed up between our check and the insert.
      if ((err as { code?: string })?.code === "P2002") throw emailTaken();
      throw err;
    });

  // Signed in now, or after the emailed code: a new account confirms its email first,
  // and an existing one may need its sign-in code.
  const result = await signInOrChallenge(await prisma.user.findUniqueOrThrow({ where: { id: userId } }));
  res
    .status(200)
    .json(
      "challenge" in result
        ? { challenge: result.challenge, projectId: invite.projectId }
        : { user: result.user, projectId: invite.projectId, ...webTokens(res, result.tokens) },
    );
});
