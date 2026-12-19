import { Router } from "express";
import { z } from "zod";
import type { SnagStatus } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { requireMember, type Role } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { notify, projectManagers } from "../lib/notify.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// The snag list: defects to put right before handover. Mounted at /api/projects/:projectId.
//
//   raise   anyone on the project: a title, where it is, optionally an entry showing it
//   fix     the building team, naming an entry whose photos show it fixed (the proof)
//   close   whoever raised it accepts the fix; a manager may close the team's own snags,
//           never a client's: only the client says a client's complaint is settled
//   reopen  whoever raised it, or a manager, when the fix isn't right
//
// Nothing is ever deleted: every step stays in the snag's history.
export const snagsRouter = Router({ mergeParams: true });
snagsRouter.use(requireAuth);
const projectIdOf = (params: object) => idParam((params as { projectId?: string }).projectId, "Project");

const MAX_OPEN = 500;
const raiseSchema = z.object({
  title: z.string().trim().min(3, "say what's wrong").max(200),
  note: z.string().trim().max(2_000).default(""),
  stageId: z.uuid().nullish(),
  entryId: z.uuid().nullish(),
});
const fixSchema = z.object({ entryId: z.uuid(), note: z.string().trim().max(2_000).default("") });
const closeSchema = z.object({ note: z.string().trim().max(2_000).default("") });
const reopenSchema = z.object({ note: z.string().trim().min(3, "say what's still wrong").max(2_000) });

const person = { select: { id: true, name: true } } as const;
const snagSelect = {
  id: true,
  title: true,
  note: true,
  status: true,
  byClient: true,
  createdAt: true,
  updatedAt: true,
  raisedBy: person,
  stage: { select: { id: true, name: true } },
  entry: { select: { id: true, date: true, deletedAt: true } },
  events: {
    orderBy: { at: "asc" },
    select: { id: true, kind: true, note: true, at: true, by: person, entry: { select: { id: true, date: true, deletedAt: true } } },
  },
} as const;

type Row = NonNullable<Awaited<ReturnType<typeof loadSnag>>>;
const entryRef = (e: { id: string; date: Date; deletedAt: Date | null } | null) =>
  e && { id: e.id, date: e.date.toISOString().slice(0, 10), deleted: e.deletedAt !== null };

function snagJson(s: Row, me: { id: string; role: Role }) {
  const mine = s.raisedBy.id === me.id;
  return {
    id: s.id,
    title: s.title,
    note: s.note,
    status: s.status,
    byClient: s.byClient,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    raisedBy: s.raisedBy,
    stage: s.stage,
    entry: entryRef(s.entry),
    events: s.events.map((e) => ({ ...e, entry: entryRef(e.entry) })),
    // What this person may do now, so the app and web page show only those buttons.
    can: {
      fix: me.role !== "CLIENT" && s.status === "OPEN",
      close: s.status !== "CLOSED" && (mine || (me.role === "MANAGER" && !s.byClient && s.status === "FIXED")),
      reopen: s.status !== "OPEN" && (mine || me.role === "MANAGER"),
    },
  };
}

function loadSnag(projectId: string, id: string) {
  return prisma.snag.findFirst({ where: { id, projectId }, select: snagSelect });
}

async function findSnag(projectId: string, raw: string | undefined) {
  const s = await loadSnag(projectId, idParam(raw, "Snag"));
  if (!s) throw new HttpError(404, "Snag not found");
  return s;
}

// Moves a snag from one of `from` to `to`, unless someone else moved it first.
async function transition(id: string, from: SnagStatus[], to: SnagStatus, event: { kind: "FIXED" | "CLOSED" | "REOPENED"; byId: string; note: string; entryId?: string }) {
  await prisma.$transaction(async (tx) => {
    const moved = await tx.snag.updateMany({ where: { id, status: { in: from } }, data: { status: to } });
    if (moved.count === 0) throw new HttpError(409, "Someone else changed this snag just now. Look at it again.");
    await tx.snagEvent.create({ data: { snagId: id, ...event } });
  });
}

const projectName = async (projectId: string) =>
  (await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } })).name;

// Open snags first, then fixed ones waiting to be accepted, then closed; newest first.
const ORDER: Record<SnagStatus, number> = { OPEN: 0, FIXED: 1, CLOSED: 2 };

snagsRouter.get("/snags", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const role = await requireMember(projectId, user.id);
  const rows = await prisma.snag.findMany({ where: { projectId }, select: snagSelect, orderBy: { createdAt: "desc" } });
  rows.sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  res.set("Cache-Control", "private, no-store").json({ snags: rows.map((s) => snagJson(s, { id: user.id, role })) });
});

snagsRouter.post("/snags", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const role = await requireMember(projectId, user.id);
  const data = parse(raiseSchema, req.body);
  if (data.stageId && !(await prisma.stage.count({ where: { id: data.stageId, projectId } }))) {
    throw new HttpError(422, "That stage isn't part of this project");
  }
  if (data.entryId && !(await prisma.entry.count({ where: { id: data.entryId, projectId, deletedAt: null } }))) {
    throw new HttpError(422, "That entry isn't part of this project");
  }
  if ((await prisma.snag.count({ where: { projectId, status: { not: "CLOSED" } } })) >= MAX_OPEN) {
    throw new HttpError(422, `This project has ${MAX_OPEN} snags still open. Close some first.`);
  }
  const created = await prisma.snag.create({
    data: {
      projectId,
      title: data.title,
      note: data.note,
      stageId: data.stageId ?? null,
      entryId: data.entryId ?? null,
      raisedById: user.id,
      byClient: role === "CLIENT",
      events: { create: { kind: "RAISED", byId: user.id, note: data.note } },
    },
    select: { id: true },
  });
  const name = await projectName(projectId);
  await notify(await projectManagers(projectId, user.id), {
    subject: `New snag on ${name}: ${data.title}`,
    lines: [`${user.name}${role === "CLIENT" ? ", a client," : ""} added a snag on ${name}: ${data.title}.`, ...(data.note ? [data.note] : [])],
    action: "Open the project's snag list in the Site Log app to fix it.",
    push: { title: `New snag: ${data.title.slice(0, 60)}`, body: `${name}, from ${user.name}`, data: { projectId, screen: "snags" } },
  });
  res.status(201).json({ snag: snagJson((await loadSnag(projectId, created.id))!, { id: user.id, role }) });
});

snagsRouter.post("/snags/:snagId/fix", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const role = await requireMember(projectId, user.id);
  if (role === "CLIENT") throw new HttpError(403, "Only the building team marks snags fixed");
  const s = await findSnag(projectId, req.params.snagId);
  const { entryId, note } = parse(fixSchema, req.body);
  // The proof: an entry on this project, with photos, logged after the snag was raised.
  const proof = await prisma.entry.findFirst({
    where: { id: entryId, projectId, deletedAt: null },
    select: { recordedAt: true, _count: { select: { photos: true } } },
  });
  if (!proof) throw new HttpError(422, "That entry isn't part of this project");
  if (proof._count.photos === 0) throw new HttpError(422, "Choose an entry with photos that show the fix");
  if (proof.recordedAt < s.createdAt) throw new HttpError(422, "Choose an entry logged after the snag was raised");
  await transition(s.id, ["OPEN"], "FIXED", { kind: "FIXED", byId: user.id, note, entryId });

  if (s.raisedBy.id !== user.id) {
    const raiser = await prisma.user.findUniqueOrThrow({ where: { id: s.raisedBy.id }, select: { id: true, email: true, name: true } });
    const name = await projectName(projectId);
    await notify([raiser], {
      subject: `Snag fixed on ${name}: ${s.title}`,
      lines: [`${user.name} marked your snag on ${name} as fixed: ${s.title}.`, ...(note ? [`Their note: ${note}`] : [])],
      action: "Open the snag in the Site Log app to look at the photos, then accept the fix or reopen it.",
      push: { title: `Fixed: ${s.title.slice(0, 60)}`, body: `${name}: look at the photos and accept it.`, data: { projectId, screen: "snags" } },
    });
  }
  res.json({ snag: snagJson((await loadSnag(projectId, s.id))!, { id: user.id, role }) });
});

snagsRouter.post("/snags/:snagId/close", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const role = await requireMember(projectId, user.id);
  const s = await findSnag(projectId, req.params.snagId);
  if (!snagJson(s, { id: user.id, role }).can.close) {
    throw new HttpError(
      403,
      s.byClient ? "Only the client who raised this snag can accept the fix" : "Only whoever raised it, or a manager once it's fixed, can close this snag",
    );
  }
  const { note } = parse(closeSchema, req.body);
  await transition(s.id, ["OPEN", "FIXED"], "CLOSED", { kind: "CLOSED", byId: user.id, note });
  res.json({ snag: snagJson((await loadSnag(projectId, s.id))!, { id: user.id, role }) });
});

snagsRouter.post("/snags/:snagId/reopen", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const role = await requireMember(projectId, user.id);
  const s = await findSnag(projectId, req.params.snagId);
  if (!snagJson(s, { id: user.id, role }).can.reopen) {
    throw new HttpError(403, "Only whoever raised this snag, or a manager, can reopen it");
  }
  const { note } = parse(reopenSchema, req.body);
  await transition(s.id, ["FIXED", "CLOSED"], "OPEN", { kind: "REOPENED", byId: user.id, note });
  const name = await projectName(projectId);
  await notify(await projectManagers(projectId, user.id), {
    subject: `Snag reopened on ${name}: ${s.title}`,
    lines: [`${user.name} reopened a snag on ${name}: ${s.title}.`, `Why: ${note}`],
    action: "Open the project's snag list in the Site Log app.",
    push: { title: `Reopened: ${s.title.slice(0, 60)}`, body: `${name}: ${note.slice(0, 100)}`, data: { projectId, screen: "snags" } },
  });
  res.json({ snag: snagJson((await loadSnag(projectId, s.id))!, { id: user.id, role }) });
});
