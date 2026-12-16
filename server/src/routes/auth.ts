import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { checkPassword, DUMMY_HASH, hashPassword, hashRefreshToken } from "../lib/auth.ts";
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
});

const loginSchema = z.object({ email, password: z.string().min(1).max(72) });
const refreshSchema = z.object({ refreshToken: z.string().min(1).max(200) });

authRouter.post("/signup", async (req, res) => {
  const { name, email, password } = parse(signupSchema, req.body);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new HttpError(409, "An account with that email already exists");

  const user = await prisma.user.create({
    data: { name, email, passwordHash: await hashPassword(password) },
    select: publicUserSelect,
  });
  res.status(201).json({ user, ...(await startSession(user.id)) });
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await checkPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, "Incorrect email or password");

  res.json({ user: { id: user.id, email: user.email, name: user.name }, ...(await startSession(user.id)) });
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

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: currentUser(req) });
});

// ---- Web (the client web page) -----------------------------------------------------
// Same sessions as the phone, but the refresh token travels in an httpOnly cookie.

authRouter.post("/web/login", async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await checkPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, "Incorrect email or password");
  res.json({ user: { id: user.id, email: user.email, name: user.name }, ...webTokens(res, await startSession(user.id)) });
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
