import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// The app registers the phone's Expo push token after sign-in, and removes it before
// signing out, so a shared phone stops getting the last person's notices.
export const pushRouter = Router();
pushRouter.use(requireAuth);

const token = z.string().trim().regex(/^Expo(nent)?PushToken\[[^\]]{1,200}\]$/, "not an Expo push token");
const registerSchema = z.object({ token, platform: z.enum(["ios", "android"]) });

pushRouter.post("/tokens", async (req, res) => {
  const user = currentUser(req);
  const { token: t, platform } = parse(registerSchema, req.body);
  // A token belongs to one phone: if someone else signed in on it before, it's theirs no more.
  await prisma.pushToken.upsert({
    where: { token: t },
    create: { token: t, userId: user.id, platform },
    update: { userId: user.id, platform },
  });
  res.status(204).end();
});

pushRouter.delete("/tokens", async (req, res) => {
  const user = currentUser(req);
  const { token: t } = parse(z.object({ token }), req.body);
  await prisma.pushToken.deleteMany({ where: { token: t, userId: user.id } });
  res.status(204).end();
});
