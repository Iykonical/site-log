import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { deleteAccount, planDeletion } from "../lib/account-deletion.ts";
import { checkPassword } from "../lib/auth.ts";
import { completeChallenge, startChallenge } from "../lib/challenges.ts";
import { HttpError } from "../lib/http-error.ts";
import { parse } from "../lib/validate.ts";
import { clearRefreshCookie } from "../lib/web-session.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Deleting your own account, from the app or the web page. Three steps: see what will
// happen, confirm with your password (which emails a code), then enter the code. The
// code is the same proof as a sign-in: whoever holds only the phone or only the
// password can't delete the account. What deleting does: lib/account-deletion.ts.
export const accountRouter = Router();
accountRouter.use(requireAuth);

const startSchema = z.object({ password: z.string().min(1).max(72) });
const confirmSchema = z.object({
  challengeId: z.uuid(),
  code: z.string().trim().regex(/^\d{6}$/, "must be the 6-digit code"),
});

// What deleting would do now, and anything that has to be sorted out first.
accountRouter.get("/deletion", async (req, res) => {
  res.json(await planDeletion(currentUser(req).id));
});

accountRouter.post("/deletion/start", async (req, res) => {
  const me = currentUser(req);
  const { password } = parse(startSchema, req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
  if (!(await checkPassword(password, user.passwordHash))) throw new HttpError(403, "Incorrect password");
  const plan = await planDeletion(me.id);
  if (plan.blockers.length > 0) throw new HttpError(409, plan.blockers[0]!, { blockers: plan.blockers });
  res.json({ challenge: await startChallenge(user, "DELETE_ACCOUNT") });
});

accountRouter.post("/deletion", async (req, res) => {
  const me = currentUser(req);
  const { challengeId, code } = parse(confirmSchema, req.body);
  const ch = await completeChallenge(challengeId, code, ["DELETE_ACCOUNT"]);
  // A code someone else was sent never deletes this account.
  if (ch.userId !== me.id) throw new HttpError(400, "That code isn't right. Check the latest email from Site Log.");
  await deleteAccount(me.id);
  clearRefreshCookie(res); // the web page's sign-in, if this came from there
  res.status(204).end();
});
