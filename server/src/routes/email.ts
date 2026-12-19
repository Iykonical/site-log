import { timingSafeEqual } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { env } from "../env.ts";
import { requireManager, requireMember } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { getMailer } from "../lib/mailer.ts";
import { checkPhotoLink, checkUnsubscribe, unsubscribeLink } from "../lib/signed-links.ts";
import { storage } from "../lib/storage.ts";
import { parse } from "../lib/validate.ts";
import { sendDailyReminders } from "../lib/reminders.ts";
import { gatherDigest, localToday, portalUrl, renderDigest, sendWeeklyEmails, weekOf } from "../lib/weekly.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// ---- The Monday job, started by the scheduler -----------------------------------
export const jobsRouter = Router();

function requireJobSecret(req: Request) {
  if (!env.JOBS_SECRET) throw new HttpError(503, "Scheduled jobs are not configured (JOBS_SECRET)");
  const header = req.get("authorization") ?? "";
  const given = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = Buffer.from(env.JOBS_SECRET);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "Not authorised");
}

jobsRouter.post("/weekly-email", async (req, res) => {
  requireJobSecret(req);
  const mailer = getMailer();
  if (!mailer) throw new HttpError(503, "Email sending is not configured (Resend or Gmail settings, and EMAIL_FROM)");
  res.json(await sendWeeklyEmails(new Date(), mailer));
});

// The "nothing logged today" push, started by the scheduler late each afternoon.
jobsRouter.post("/daily-reminder", async (req, res) => {
  requireJobSecret(req);
  res.json(await sendDailyReminders(new Date()));
});

// ---- Links inside emails (no login; signed instead) ------------------------------
export const emailRouter = Router();

// A photo shown in an email. Email clients load it from their own servers or the
// reader's browser, so it must be allowed cross-origin (helmet defaults to same-origin).
emailRouter.get("/photos/:photoId", async (req, res) => {
  const photoId = idParam(req.params.photoId, "Photo");
  if (!checkPhotoLink(photoId, req.query.exp, req.query.sig)) throw new HttpError(404, "Photo not found");
  const photo = await prisma.photo.findUnique({
    where: { id: photoId },
    include: { entry: true },
  });
  if (!photo || photo.entry.deletedAt) throw new HttpError(404, "Photo not found");
  const file = await storage.get(photoId);
  if (!file) throw new HttpError(404, "Photo not found");
  res.set({
    "Content-Type": photo.contentType,
    "Content-Length": String(file.size),
    "Cache-Control": "private, max-age=86400",
    "Cross-Origin-Resource-Policy": "cross-origin",
  });
  file.stream.pipe(res);
});

const unsubscribeQuery = z.object({
  p: z.uuid(),
  u: z.uuid(),
  sig: z.string().min(10).max(100),
});

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="font-family:system-ui,sans-serif;background:#F4F5F7;color:#1C2430;margin:0">
<div style="max-width:480px;margin:48px auto;background:#fff;border:1px solid #E3E6EA;border-radius:12px;padding:24px">
<div style="font-weight:700;color:#E07B00;margin-bottom:8px">Site Log</div>${body}</div></body></html>`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function findSubscription(query: unknown) {
  const { p, u, sig } = parse(unsubscribeQuery, query);
  if (!checkUnsubscribe(p, u, sig)) throw new HttpError(404, "This link isn't valid");
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId: p, userId: u } },
    include: { project: { select: { name: true } } },
  });
  if (!member) throw new HttpError(404, "You no longer follow this project");
  return member;
}

// Opening the link only asks: email scanners open links by themselves, and that
// mustn't unsubscribe anyone. The button (or a one-click client) sends the POST.
emailRouter.get("/unsubscribe", async (req, res) => {
  const member = await findSubscription(req.query);
  const name = esc(member.project.name);
  res.type("html").send(
    page(
      "Stop weekly emails",
      member.weeklyEmail
        ? `<p>Stop the weekly summary emails for <strong>${name}</strong>?</p>
<form method="post"><button style="background:#E07B00;color:#fff;border:0;border-radius:8px;padding:10px 16px;font-weight:600;font-size:15px">Stop these emails</button></form>
<p style="color:#667085;font-size:13px">You can still see the project on the web page.</p>`
        : `<p>You don't get weekly emails for <strong>${name}</strong>.</p>`,
    ),
  );
});

emailRouter.post("/unsubscribe", async (req, res) => {
  const member = await findSubscription(req.query);
  await prisma.projectMember.update({
    where: {
      projectId_userId: { projectId: member.projectId, userId: member.userId },
    },
    data: { weeklyEmail: false },
  });
  res.type("html").send(
    page(
      "Weekly emails stopped",
      `<p>Done. You won't get weekly emails for <strong>${esc(member.project.name)}</strong>.</p>
<p style="color:#667085;font-size:13px">To turn them back on, use the setting on the <a href="${esc(portalUrl())}">project page</a>.</p>`,
    ),
  );
});

// ---- Signed-in: preview and settings ---------------------------------------------
export const projectEmailRouter = Router({ mergeParams: true });
projectEmailRouter.use(requireAuth);
const projectIdOf = (params: object) => idParam((params as { projectId?: string }).projectId, "Project");

// What a client would get, for managers to check before it goes out. `current` is
// this week so far; `last` is what Monday's email would contain.
projectEmailRouter.get("/weekly-email/preview", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, user.id);
  const which = req.query.week === "last" ? "last" : "current";
  const now = new Date();
  const week = weekOf(now, which);
  const today = which === "current" ? localToday(now) : week.end;
  const digest = await gatherDigest(projectId, week, today);
  res.json(
    renderDigest(
      digest,
      { name: "[client name]" },
      { portal: portalUrl(), unsubscribe: unsubscribeLink(projectId, user.id) },
    ),
  );
});

const settingsSchema = z.object({ weeklyEmail: z.boolean() });

// A member's own settings for this project (today: whether to get the weekly email).
projectEmailRouter.patch("/membership", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireMember(projectId, user.id);
  const { weeklyEmail } = parse(settingsSchema, req.body);
  await prisma.projectMember.update({
    where: { projectId_userId: { projectId, userId: user.id } },
    data: { weeklyEmail },
  });
  res.json({ membership: { weeklyEmail } });
});
