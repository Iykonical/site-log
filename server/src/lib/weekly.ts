import { prisma } from "../db.ts";
import { projectsWithWeeklyEmail } from "./plans.ts";
import { env } from "../env.ts";
import { evidenceWarnings } from "../../public/portal/evidence.js";
import { currentStage, progressText, stageProgress } from "../../public/portal/stage-progress.js";
import { getMailer, type Mailer } from "./mailer.ts";
import { photoLink, unsubscribeLink } from "./signed-links.ts";
import { stagesFor } from "./stages.ts";

// The weekly summary clients get on Monday morning about the week before.
//
// Weeks run Monday to Sunday in Nigerian time. Nigeria is UTC+1 all year (no daylight
// saving), so a fixed offset is exact there; firms elsewhere would need a time zone setting.
const OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PHOTOS = 6;
const MAX_NOTES = 6;

export type Week = { start: string; end: string }; // Monday and Sunday, YYYY-MM-DD

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const localMs = (day: string) => Date.parse(`${day}T00:00:00Z`) - OFFSET_MS; // local midnight as a UTC instant

export const localToday = (now: Date) => ymd(now.getTime() + OFFSET_MS);

// The Monday-to-Sunday week containing `now` (`current`), or the one before it (`last`).
export function weekOf(now: Date, which: "current" | "last"): Week {
  const local = now.getTime() + OFFSET_MS;
  const sinceMonday = (new Date(local).getUTCDay() + 6) % 7;
  const monday = Date.parse(`${ymd(local)}T00:00:00Z`) - (sinceMonday + (which === "last" ? 7 : 0)) * DAY_MS;
  return { start: ymd(monday), end: ymd(monday + 6 * DAY_MS) };
}

const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const weekday = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export type Digest = Awaited<ReturnType<typeof gatherDigest>>;

// Everything the email says, as data (also what the tests check).
export async function gatherDigest(projectId: string, week: Week, today: string) {
  const from = localMs(week.start);
  const to = localMs(week.end) + DAY_MS;
  const [project, stages, all, deleted, events] = await Promise.all([
    prisma.project.findUniqueOrThrow({ where: { id: projectId } }),
    stagesFor([projectId]).then((m) => m.get(projectId)!),
    prisma.entry.findMany({
      where: { projectId, deletedAt: null },
      orderBy: [{ date: "desc" }, { recordedAt: "desc" }],
      select: {
        id: true,
        date: true,
        note: true,
        stageId: true,
        latitude: true,
        longitude: true,
        accuracyM: true,
        mockedLocation: true,
        author: { select: { name: true } },
        photos: { select: { id: true }, orderBy: { createdAt: "asc" } },
      },
    }),
    prisma.entry.findMany({
      where: {
        projectId,
        deletedAt: { gte: new Date(from), lt: new Date(to) },
      },
      select: { date: true, note: true, deletedBy: { select: { name: true } } },
    }),
    prisma.stageEvent.findMany({
      where: {
        stage: { projectId },
        at: { gte: new Date(from), lt: new Date(to) },
      },
      orderBy: { at: "asc" },
      select: {
        kind: true,
        note: true,
        stage: { select: { name: true } },
        by: { select: { name: true } },
      },
    }),
  ]);

  const site =
    project.siteLatitude !== null && project.siteLongitude !== null && project.siteRadiusM !== null
      ? {
          latitude: project.siteLatitude,
          longitude: project.siteLongitude,
          radiusM: project.siteRadiusM,
        }
      : null;
  const entries = all.map((e) => ({
    ...e,
    date: e.date.toISOString().slice(0, 10),
  }));
  const thisWeek = entries.filter((e) => e.date >= week.start && e.date <= week.end);
  const stageName = new Map(stages.map((s) => [s.id, s.name]));

  const current = currentStage(stages, entries);
  const done = stages.filter((s) => s.completedAt).length;

  return {
    project: { id: project.id, name: project.name, address: project.address },
    week,
    entryCount: thisWeek.length,
    daysLogged: new Set(thisWeek.map((e) => e.date)).size,
    stage: current
      ? {
          name: current.name,
          status: progressText(stageProgress(current, entries, today)),
        }
      : stages.length
        ? { name: null, status: "All stages signed off" }
        : null,
    stagesDone: done,
    stagesTotal: stages.length,
    stageEvents: events.map((e) => ({
      kind: e.kind,
      stage: e.stage.name,
      by: e.by.name,
      note: e.note,
    })),
    warnings: thisWeek.flatMap((e) => evidenceWarnings(e, site).map((w) => ({ date: e.date, warning: w }))),
    deleted: deleted.map((d) => ({
      date: d.date.toISOString().slice(0, 10),
      by: d.deletedBy?.name ?? "a team member",
    })),
    photoIds: thisWeek.flatMap((e) => e.photos.map((p) => p.id)).slice(0, MAX_PHOTOS),
    notes: thisWeek.slice(0, MAX_NOTES).map((e) => ({
      date: e.date,
      stage: e.stageId ? (stageName.get(e.stageId) ?? null) : null,
      author: e.author.name,
      note: e.note.length > 280 ? `${e.note.slice(0, 277)}…` : e.note,
    })),
    moreNotes: Math.max(0, thisWeek.length - MAX_NOTES),
  };
}

// ---- rendering ------------------------------------------------------------------

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const C = {
  text: "#1C2430",
  muted: "#667085",
  accent: "#E07B00",
  warn: "#B54708",
  warnBg: "#FFF4E5",
  border: "#E3E6EA",
};

export function renderDigest(d: Digest, recipient: { name: string }, links: { portal: string; unsubscribe: string }) {
  const range = `${shortDay(d.week.start)} – ${shortDay(d.week.end)}`;
  const subject = `${d.project.name}: week of ${range}`;
  const headline =
    d.entryCount === 0
      ? "No updates were logged this week."
      : `${plural(d.entryCount, "update")} logged on ${plural(d.daysLogged, "day")} this week.`;

  const p = (html: string, style = "") =>
    `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:${C.text};${style}">${html}</p>`;
  const h = (text: string) =>
    `<h2 style="margin:24px 0 8px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:${C.muted}">${esc(text)}</h2>`;

  const parts: string[] = [];
  parts.push(p(`Hello ${esc(recipient.name)},`));
  parts.push(p(`<strong>${esc(headline)}</strong>`));
  if (d.stage) {
    const now = d.stage.name
      ? `Now: <strong>${esc(d.stage.name)}</strong> · ${esc(d.stage.status)}`
      : esc(d.stage.status);
    parts.push(
      p(`${now}<br><span style="color:${C.muted}">${d.stagesDone} of ${d.stagesTotal} stages signed off</span>`),
    );
  }
  if (d.stageEvents.length) {
    parts.push(h("Stages this week"));
    for (const e of d.stageEvents) {
      const what = e.kind === "COMPLETED" ? "signed off" : "reopened";
      parts.push(p(`<strong>${esc(e.stage)}</strong> ${what} by ${esc(e.by)}${e.note ? `: ${esc(e.note)}` : ""}`));
    }
  }
  if (d.warnings.length || d.deleted.length) {
    parts.push(h("Worth checking"));
    const lines = [
      ...d.warnings.map((w) => `${esc(weekday(w.date))}: ${esc(w.warning)}`),
      ...d.deleted.map((x) => `An entry for ${esc(weekday(x.date))} was deleted by ${esc(x.by)}`),
    ];
    parts.push(
      `<div style="background:${C.warnBg};color:${C.warn};border-radius:8px;padding:10px 14px;font-size:14px;line-height:1.6">${lines.join("<br>")}</div>`,
    );
  }
  if (d.photoIds.length) {
    parts.push(h("Photos"));
    parts.push(
      `<div>${d.photoIds
        .map(
          (id) =>
            `<a href="${esc(links.portal)}"><img src="${esc(photoLink(id))}" width="180" height="135" alt="Site photo" style="width:180px;height:135px;object-fit:cover;border-radius:6px;margin:0 6px 6px 0;border:0"></a>`,
        )
        .join("")}</div>`,
    );
  }
  if (d.notes.length) {
    parts.push(h("What was logged"));
    for (const n of d.notes) {
      parts.push(
        p(
          `<span style="color:${C.muted};font-size:13px">${esc(weekday(n.date))}${n.stage ? ` · ${esc(n.stage)}` : ""} · ${esc(n.author)}</span><br>${esc(n.note)}`,
        ),
      );
    }
    if (d.moreNotes) parts.push(p(`…and ${plural(d.moreNotes, "more update")}.`, `color:${C.muted}`));
  }
  parts.push(
    `<p style="margin:24px 0"><a href="${esc(links.portal)}" style="background:${C.accent};color:#fff;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:8px;display:inline-block">See every entry and photo</a></p>`,
  );
  parts.push(
    p(
      `You get this weekly summary because you follow ${esc(d.project.name)} on Site Log. <a href="${esc(links.unsubscribe)}" style="color:${C.muted}">Stop these emails</a>`,
      `font-size:12px;color:${C.muted}`,
    ),
  );

  const html = `<!doctype html><html><body style="margin:0;background:#F4F5F7;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif">
<div style="max-width:600px;margin:0 auto;padding:24px 16px">
<div style="background:#fff;border:1px solid ${C.border};border-radius:12px;padding:24px">
<div style="font-weight:700;color:${C.accent};margin-bottom:4px">Site Log</div>
<h1 style="margin:0 0 4px;font-size:22px;color:${C.text}">${esc(d.project.name)}</h1>
<div style="color:${C.muted};font-size:14px;margin-bottom:20px">Week of ${esc(range)}</div>
${parts.join("\n")}
</div></div></body></html>`;

  const text = [
    `${d.project.name}: week of ${range}`,
    "",
    `Hello ${recipient.name},`,
    "",
    headline,
    d.stage ? (d.stage.name ? `Now: ${d.stage.name} · ${d.stage.status}` : d.stage.status) : null,
    d.stage ? `${d.stagesDone} of ${d.stagesTotal} stages signed off` : null,
    ...d.stageEvents.map(
      (e) =>
        `${e.stage} ${e.kind === "COMPLETED" ? "signed off" : "reopened"} by ${e.by}${e.note ? `: ${e.note}` : ""}`,
    ),
    ...(d.warnings.length || d.deleted.length ? ["", "Worth checking:"] : []),
    ...d.warnings.map((w) => `- ${weekday(w.date)}: ${w.warning}`),
    ...d.deleted.map((x) => `- An entry for ${weekday(x.date)} was deleted by ${x.by}`),
    ...(d.notes.length ? ["", "What was logged:"] : []),
    ...d.notes.map((n) => `- ${weekday(n.date)}${n.stage ? ` · ${n.stage}` : ""} · ${n.author}: ${n.note}`),
    d.moreNotes ? `…and ${plural(d.moreNotes, "more update")}.` : null,
    "",
    `See every entry and photo: ${links.portal}`,
    `Stop these emails: ${links.unsubscribe}`,
  ]
    .filter((l) => l !== null)
    .join("\n");

  return { subject, html, text };
}

export const portalUrl = () => `${env.PUBLIC_URL}/portal/`;

// ---- the Monday job -------------------------------------------------------------

const STALE_SENDING_MS = 15 * 60 * 1000;

export type JobResult = {
  week: Week;
  sent: number;
  skipped: number;
  failed: number;
};

// Sends last week's summary to every client who hasn't turned it off. Safe to run more
// than once: each (project, client, week) is claimed in the database before sending.
export async function sendWeeklyEmails(now = new Date(), mailer: Mailer | null = getMailer()): Promise<JobResult> {
  if (!mailer) throw new Error("No email sender is configured");
  const week = weekOf(now, "last");
  const weekStart = new Date(week.start);
  const result: JobResult = { week, sent: 0, skipped: 0, failed: 0 };

  const members = await prisma.projectMember.findMany({
    where: { role: "CLIENT", weeklyEmail: true },
    select: {
      projectId: true,
      user: { select: { id: true, name: true, email: true } },
    },
    orderBy: [{ projectId: "asc" }, { createdAt: "asc" }],
  });
  const digests = new Map<string, Digest>();
  // The Monday email comes with the paid plans.
  const included = await projectsWithWeeklyEmail([...new Set(members.map((m) => m.projectId))], now);

  for (const { projectId, user } of members) {
    if (!included.has(projectId)) continue;
    const key = {
      projectId_userId_weekStart: { projectId, userId: user.id, weekStart },
    };
    if (!(await claim(projectId, user.id, weekStart, now))) {
      result.skipped++;
      continue;
    }
    try {
      if (!digests.has(projectId)) digests.set(projectId, await gatherDigest(projectId, week, week.end));
      const unsubscribe = unsubscribeLink(projectId, user.id);
      const { subject, html, text } = renderDigest(digests.get(projectId)!, user, { portal: portalUrl(), unsubscribe });
      const { id } = await mailer.send({
        to: user.email,
        subject,
        html,
        text,
        headers: {
          "List-Unsubscribe": `<${unsubscribe}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        idempotencyKey: `weekly-${projectId}-${user.id}-${week.start}`,
      });
      await prisma.weeklyEmail.update({
        where: key,
        data: {
          status: "sent",
          providerId: id,
          sentAt: new Date(),
          error: null,
        },
      });
      result.sent++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await prisma.weeklyEmail.update({
        where: key,
        data: { status: "failed", error: message.slice(0, 500) },
      });
      result.failed++;
    }
  }
  return result;
}

// True if this run may send the email: no record yet, an earlier attempt failed, or a
// "sending" record was left behind by a run that died. Only one concurrent run wins.
async function claim(projectId: string, userId: string, weekStart: Date, now: Date): Promise<boolean> {
  try {
    await prisma.weeklyEmail.create({
      data: { projectId, userId, weekStart, status: "sending" },
    });
    return true;
  } catch (err) {
    if ((err as { code?: string })?.code !== "P2002") throw err;
  }
  const retry = await prisma.weeklyEmail.updateMany({
    where: {
      projectId,
      userId,
      weekStart,
      OR: [
        { status: "failed" },
        {
          status: "sending",
          createdAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) },
        },
      ],
    },
    data: { status: "sending", createdAt: now, error: null },
  });
  return retry.count === 1;
}
