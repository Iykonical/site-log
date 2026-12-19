import { Router, type Response } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { checkPassword, DUMMY_HASH, hashPassword, hashRefreshToken } from "../lib/auth.ts";
import { completeChallenge, decoyChallenge, resendChallenge, startChallenge } from "../lib/challenges.ts";
import { finishChallenge, requiredTwoFactor, signInOrChallenge, type SignInResult } from "../lib/signin.ts";
import { findInvite } from "../lib/firm-setup.ts";
import { HttpError } from "../lib/http-error.ts";
import { endSession, rotateSession, startSession } from "../lib/sessions.ts";
import { publicUserSelect } from "../lib/users.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";
import { clearRefreshCookie, readRefreshCookie, webTokens } from "../lib/web-session.ts";

export const authRouter = Router();

// Trim and lowercase before checking the format: phone keyboards often add a trailing space.
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

const signupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email,
  password: z.string().min(8, "must be at least 8 characters").max(72),
  // The firm step chosen on the welcome screen; done once the email is confirmed.
  firmName: z.string().trim().min(2).max(120).optional(),
  inviteCode: z.string().max(40).optional(),
});
const firmCodeSchema = z.object({ code: z.string().max(40) });

const loginSchema = z.object({ email, password: z.string().min(1).max(72) });
const refreshSchema = z.object({ refreshToken: z.string().min(1).max(200) });
const challengeSchema = z.object({ challengeId: z.uuid() });
const codeSchema = z.object({ challengeId: z.uuid(), code: z.string().trim().regex(/^\d{6}$/, "must be the 6-digit code") });
const resetSchema = codeSchema.extend({ password: signupSchema.shape.password });
const twoFactorSchema = z.object({ enabled: z.boolean(), password: z.string().min(1).max(72) });

// The phone gets both tokens in the body; the web page keeps the refresh token in a cookie.
type Extra = { firm?: unknown; setupError?: string };
const appBody = (r: SignInResult & Extra) =>
  "challenge" in r ? r : { user: r.user, ...r.tokens, firm: r.firm, setupError: r.setupError };
const webBody = (res: Response, r: SignInResult & Extra) =>
  "challenge" in r ? r : { user: r.user, ...webTokens(res, r.tokens), firm: r.firm, setupError: r.setupError };

async function checkLogin(body: unknown) {
  const { email, password } = parse(loginSchema, body);
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await checkPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, "Incorrect email or password");
  return user;
}

authRouter.post("/signup", async (req, res) => {
  const { name, email, password, firmName, inviteCode } = parse(signupSchema, req.body);
  if (firmName && inviteCode) throw new HttpError(400, "Choose either a firm to create or a code to join with");
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new HttpError(409, "An account with that email already exists");
  // A wrong code is caught before the account exists. It's used only once the email is
  // confirmed, so a mistyped address can't spend someone's invite.
  if (inviteCode) await findInvite(inviteCode);

  // The account exists from here, but signs in only once the emailed code is entered.
  const user = await prisma.user.create({ data: { name, email, passwordHash: await hashPassword(password) } });
  const setup = firmName ? { createFirm: firmName } : inviteCode ? { joinFirm: inviteCode } : undefined;
  res.status(201).json({ challenge: await startChallenge(user, "VERIFY_EMAIL", setup) });
});

// Before signing up with an invite code: which firm and role it's for.
authRouter.post("/firm-code", async (req, res) => {
  const invite = await findInvite(parse(firmCodeSchema, req.body).code);
  res.json({ firm: { name: invite.org.name }, role: invite.role });
});

// A session, or { challenge } when a code must be entered first (unconfirmed email, 2FA).
authRouter.post("/login", async (req, res) => {
  res.json(appBody(await signInOrChallenge(await checkLogin(req.body))));
});

// The emailed code for a sign-in (2FA) or an email confirmation → a session.
authRouter.post("/challenge/verify", async (req, res) => {
  const { challengeId, code } = parse(codeSchema, req.body);
  const ch = await completeChallenge(challengeId, code, ["VERIFY_EMAIL", "LOGIN"]);
  res.json(appBody(await finishChallenge(ch)));
});

authRouter.post("/challenge/resend", async (req, res) => {
  const { challengeId } = parse(challengeSchema, req.body);
  res.json({ challenge: await resendChallenge(challengeId) });
});

// Forgot password: emails a code if the account exists. Answers the same either way.
authRouter.post("/password/forgot", async (req, res) => {
  const { email: address } = parse(z.object({ email }), req.body);
  const user = await prisma.user.findUnique({ where: { email: address } });
  res.json({ challenge: user ? await startChallenge(user, "RESET_PASSWORD") : decoyChallenge(address) });
});

// The code and a new password. Signs out every device; the user then signs in again.
authRouter.post("/password/reset", async (req, res) => {
  const { challengeId, code, password } = parse(resetSchema, req.body);
  const ch = await completeChallenge(challengeId, code, ["RESET_PASSWORD"]);
  const passwordHash = await hashPassword(password);
  await prisma.$transaction([
    // The code arrived by email, so the address is proven too.
    prisma.user.update({
      where: { id: ch.userId },
      data: { passwordHash, emailVerifiedAt: ch.user.emailVerifiedAt ?? new Date() },
    }),
    prisma.session.updateMany({ where: { userId: ch.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  res.status(204).end();
});

// The app calls this when its access token expires (a 401), then retries the request.
authRouter.post("/refresh", async (req, res) => {
  const { refreshToken } = parse(refreshSchema, req.body);
  res.json(await rotateSession(refreshToken));
});

authRouter.post("/logout", async (req, res) => {
  const { refreshToken } = parse(refreshSchema, req.body);
  await endSession(refreshToken);
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const me = currentUser(req);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
  const required = await requiredTwoFactor(me.id);
  res.json({
    user: me,
    security: { twoFactorEnabled: user.twoFactorEnabled || required !== null, twoFactorRequiredBy: required },
  });
});

// Turn your own sign-in codes on or off (with your password). Firm owners and admins
// can't turn them off.
authRouter.post("/two-factor", requireAuth, async (req, res) => {
  const me = currentUser(req);
  const { enabled, password } = parse(twoFactorSchema, req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
  if (!(await checkPassword(password, user.passwordHash))) throw new HttpError(401, "Incorrect password");
  const required = await requiredTwoFactor(me.id);
  if (!enabled && required) throw new HttpError(409, `Sign-in codes are required for ${required}.`);
  await prisma.user.update({ where: { id: me.id }, data: { twoFactorEnabled: enabled } });
  res.json({ security: { twoFactorEnabled: enabled || required !== null, twoFactorRequiredBy: required } });
});

// ---- Web (the client web page and the office web app) --------------------------------
// Same sessions as the phone, but the refresh token travels in an httpOnly cookie.

authRouter.post("/web/login", async (req, res) => {
  res.json(webBody(res, await signInOrChallenge(await checkLogin(req.body))));
});

authRouter.post("/web/challenge/verify", async (req, res) => {
  const { challengeId, code } = parse(codeSchema, req.body);
  const ch = await completeChallenge(challengeId, code, ["VERIFY_EMAIL", "LOGIN"]);
  res.json(webBody(res, await finishChallenge(ch)));
});

// Called when the page loads (to restore the session) and when the access token expires.
authRouter.post("/web/refresh", async (req, res) => {
  const token = readRefreshCookie(req);
  if (!token) throw new HttpError(401, "Not signed in");
  const tokens = await rotateSession(token).catch((err) => {
    clearRefreshCookie(res);
    throw err;
  });
  const session = await prisma.session.findUniqueOrThrow({
    where: { tokenHash: hashRefreshToken(tokens.refreshToken) },
    select: { user: { select: publicUserSelect } },
  });
  res.json({ user: session.user, ...webTokens(res, tokens) });
});

authRouter.post("/web/logout", async (req, res) => {
  const token = readRefreshCookie(req);
  if (token) await endSession(token);
  clearRefreshCookie(res);
  res.status(204).end();
});
