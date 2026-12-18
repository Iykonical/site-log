import { Router, type Response } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { acceptClientInvite, describeInvite, redeemClientInvite } from "../lib/client-invites.ts";
import { signInOrChallenge, type SignInResult } from "../lib/signin.ts";
import { parse } from "../lib/validate.ts";
import { webTokens } from "../lib/web-session.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Mounted at /api/client-invites. A client uses the code from their invite email: in the
// app ("I'm a client") or on the web page the email links to.
export const invitesRouter = Router();

const code = z.string().trim().min(1).max(40);
const checkSchema = z.object({ code });
const acceptSchema = z.object({
  code,
  password: z.string().min(1).max(72),
  name: z.string().trim().min(1).max(80).optional(),
});

// What the code is for, shown before the client signs in or up.
invitesRouter.post("/check", async (req, res) => {
  res.json({ invite: await describeInvite(parse(checkSchema, req.body).code) });
});

async function accept(body: unknown): Promise<{ result: SignInResult; projectId: string }> {
  const { userId, projectId } = await acceptClientInvite(parse(acceptSchema, body));
  // The email is confirmed by now; an account that needs a sign-in code still gets one.
  const result = await signInOrChallenge(await prisma.user.findUniqueOrThrow({ where: { id: userId } }));
  return { result, projectId };
}

const respond = (res: Response, { result, projectId }: { result: SignInResult; projectId: string }, web: boolean) =>
  res.json(
    "challenge" in result
      ? { challenge: result.challenge, projectId }
      : web
        ? { user: result.user, projectId, ...webTokens(res, result.tokens) }
        : { user: result.user, projectId, ...result.tokens },
  );

// The phone: both tokens in the body.
invitesRouter.post("/accept", async (req, res) => {
  respond(res, await accept(req.body), false);
});

// The web page: the refresh token goes in an httpOnly cookie.
invitesRouter.post("/web/accept", async (req, res) => {
  respond(res, await accept(req.body), true);
});

// Already signed in (a client with another project, say): adds this one.
invitesRouter.post("/redeem", requireAuth, async (req, res) => {
  const user = currentUser(req);
  const { email } = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { email: true } });
  res.json(await redeemClientInvite({ id: user.id, email }, parse(checkSchema, req.body).code));
});
