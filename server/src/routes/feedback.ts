import { Router } from "express";
import { z } from "zod";
import { FORMER_CLIENT } from "../lib/account-deletion.ts";
import { prisma } from "../db.ts";
import { requireMember, type Role } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { notify, projectManagers } from "../lib/notify.ts";
import { stagesFor } from "../lib/stages.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Mounted at /api/projects/:projectId. What a client says back to the builder: queries
// (a question about the project, a stage or an entry, and the replies) and approvals of
// stage sign-offs. Everyone on the project reads them; the builder is told by email.
export const feedbackRouter = Router({ mergeParams: true });
feedbackRouter.use(requireAuth);
const projectIdOf = (params: object) => idParam((params as { projectId?: string }).projectId, "Project");

const MAX_BODY = 2_000;
const body = z.string().trim().min(1, "write your message").max(MAX_BODY);
const askSchema = z.object({ body, stageId: z.uuid().nullish(), entryId: z.uuid().nullish() });
const replySchema = z.object({ body });

const onlyClients = () => new HttpError(403, "Only the project's clients can do that");
const person = { select: { id: true, name: true } } as const;

const querySelect = {
  id: true,
  body: true,
  createdAt: true,
  lastActivity: true,
  resolvedAt: true,
  resolvedBy: person,
  author: person,
  stage: { select: { id: true, name: true } },
  entry: { select: { id: true, date: true, note: true, deletedAt: true } },
  replies: { orderBy: { createdAt: "asc" }, select: { id: true, body: true, createdAt: true, author: person } },
} as const;

// Everyone's project role, so replies can show who is the builder and who the client.
async function rolesOf(projectId: string): Promise<Map<string, Role>> {
  const members = await prisma.projectMember.findMany({ where: { projectId }, select: { userId: true, role: true } });
  return new Map(members.map((m) => [m.userId, m.role]));
}

type QueryRow = Awaited<ReturnType<typeof loadQuery>>;
function queryJson(q: NonNullable<QueryRow>, roles: Map<string, Role>) {
  // Someone not on the team (a firm owner or admin) answers for the builder. Only clients
  // ask, so the asker is a client even after leaving the project or deleting their
  // account; so is anyone off the project who deleted their account as a client.
  const as = (u: { id: string; name: string }) => ({
    ...u,
    isClient:
      roles.get(u.id) === "CLIENT" || u.id === q.author.id || (!roles.has(u.id) && u.name === FORMER_CLIENT),
  });
  return {
    id: q.id,
    body: q.body,
    createdAt: q.createdAt,
    lastActivity: q.lastActivity,
    resolvedAt: q.resolvedAt,
    resolvedBy: q.resolvedBy,
    author: as(q.author),
    stage: q.stage,
    entry: q.entry && { id: q.entry.id, date: q.entry.date.toISOString().slice(0, 10), note: q.entry.note.slice(0, 140), deleted: q.entry.deletedAt !== null },
    replies: q.replies.map((r) => ({ ...r, author: as(r.author) })),
  };
}

function loadQuery(projectId: string, queryId: string) {
  return prisma.clientQuery.findFirst({ where: { id: queryId, projectId }, select: querySelect });
}

async function findQuery(projectId: string, rawId: string | undefined) {
  const q = await loadQuery(projectId, idParam(rawId, "Query"));
  if (!q) throw new HttpError(404, "Query not found");
  return q;
}

const about = (q: { stage: { name: string } | null; entry: { date: Date } | null }) =>
  q.stage ? ` about ${q.stage.name}` : q.entry
      ? ` about the entry of ${q.entry.date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`
      : "";

// Open queries first, then the most recently active.
feedbackRouter.get("/queries", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireMember(projectId, currentUser(req).id);
  const [queries, roles] = await Promise.all([
    prisma.clientQuery.findMany({ where: { projectId }, orderBy: { lastActivity: "desc" }, select: querySelect }),
    rolesOf(projectId),
  ]);
  const json = queries.map((q) => queryJson(q, roles));
  json.sort((a, b) => Number(a.resolvedAt !== null) - Number(b.resolvedAt !== null));
  res.json({ queries: json, open: json.filter((q) => !q.resolvedAt).length });
});

feedbackRouter.get("/queries/:queryId", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireMember(projectId, currentUser(req).id);
  res.json({ query: queryJson(await findQuery(projectId, req.params.queryId), await rolesOf(projectId)) });
});

// A client asks. The question can point at a stage or an entry of this project.
feedbackRouter.post("/queries", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  if ((await requireMember(projectId, user.id)) !== "CLIENT") throw onlyClients();
  const data = parse(askSchema, req.body);
  if (data.stageId && !(await prisma.stage.count({ where: { id: data.stageId, projectId } }))) {
    throw new HttpError(422, "That stage isn't part of this project");
  }
  if (data.entryId && !(await prisma.entry.count({ where: { id: data.entryId, projectId, deletedAt: null } }))) {
    throw new HttpError(422, "That entry isn't part of this project");
  }
  const created = await prisma.clientQuery.create({
    data: { projectId, authorId: user.id, body: data.body, stageId: data.stageId ?? null, entryId: data.entryId ?? null },
    select: { id: true },
  });
  const q = (await loadQuery(projectId, created.id))!;
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } });
  await notify(await projectManagers(projectId, user.id), {
    subject: `${user.name} asked a question${about(q)} (${project.name})`,
    lines: [`${user.name}, a client on ${project.name}, asked a question${about(q)}.`],
    quote: { who: user.name, text: q.body },
    action: "Open the project in the Site Log app to reply.",
    push: { title: `${user.name} asked a question`, body: `${project.name}: ${q.body.slice(0, 120)}`, data: { projectId, screen: "queries" } },
  });
  res.status(201).json({ query: queryJson(q, await rolesOf(projectId)) });
});

// Anyone on the project replies. A reply to a resolved query reopens it: the
// conversation isn't over if someone is still talking.
feedbackRouter.post("/queries/:queryId/replies", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const role = await requireMember(projectId, user.id);
  const q = await findQuery(projectId, req.params.queryId);
  const { body: text } = parse(replySchema, req.body);
  const now = new Date();
  await prisma.$transaction([
    prisma.clientQueryReply.create({ data: { queryId: q.id, authorId: user.id, body: text, createdAt: now } }),
    prisma.clientQuery.update({ where: { id: q.id }, data: { lastActivity: now, resolvedAt: null, resolvedById: null } }),
  ]);

  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } });
  if (role === "CLIENT") {
    await notify(await projectManagers(projectId, user.id), {
      subject: `${user.name} replied${about(q)} (${project.name})`,
      lines: [`${user.name} replied to a query on ${project.name}${about(q)}.`],
      quote: { who: user.name, text },
      action: "Open the project in the Site Log app to answer.",
      push: { title: `${user.name} replied`, body: `${project.name}: ${text.slice(0, 120)}`, data: { projectId, screen: "queries" } },
    });
  } else if (q.author.id !== user.id) {
    const asker = await prisma.user.findUniqueOrThrow({ where: { id: q.author.id }, select: { id: true, email: true, name: true } });
    await notify([asker], {
      subject: `${user.name} answered your question${about(q)} (${project.name})`,
      lines: [`${user.name} answered your question on ${project.name}${about(q)}.`],
      quote: { who: user.name, text },
      action: "Open the project in the Site Log app to see the conversation or reply.",
      push: { title: `${user.name} answered your question`, body: `${project.name}: ${text.slice(0, 120)}`, data: { projectId, screen: "queries" } },
    });
  }
  res.status(201).json({ query: queryJson((await loadQuery(projectId, q.id))!, await rolesOf(projectId)) });
});

// The person who asked, or a manager, closes a query once it's answered.
feedbackRouter.post("/queries/:queryId/resolve", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const role = await requireMember(projectId, user.id);
  const q = await findQuery(projectId, req.params.queryId);
  if (role !== "MANAGER" && q.author.id !== user.id) {
    throw new HttpError(403, "Only the person who asked, or a project manager, can resolve a query");
  }
  await prisma.clientQuery.updateMany({ where: { id: q.id, resolvedAt: null }, data: { resolvedAt: new Date(), resolvedById: user.id } });
  res.json({ query: queryJson((await loadQuery(projectId, q.id))!, await rolesOf(projectId)) });
});

// A client approves a stage's current sign-off. Approving twice is harmless.
feedbackRouter.post("/stages/:stageId/approve", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  if ((await requireMember(projectId, user.id)) !== "CLIENT") throw onlyClients();
  const stage = await prisma.stage.findFirst({
    where: { id: idParam(req.params.stageId, "Stage"), projectId },
    select: { id: true, name: true, completedAt: true, project: { select: { name: true } } },
  });
  if (!stage) throw new HttpError(404, "Stage not found");
  if (!stage.completedAt) throw new HttpError(409, "This stage isn't signed off, so there's nothing to approve yet");

  const created = await prisma.stageApproval
    .create({ data: { stageId: stage.id, userId: user.id, signOffAt: stage.completedAt } })
    .then(() => true)
    .catch((err: unknown) => {
      if ((err as { code?: string })?.code === "P2002") return false; // already approved
      throw err;
    });
  if (created) {
    await notify(await projectManagers(projectId, user.id), {
      subject: `${user.name} approved ${stage.name} (${stage.project.name})`,
      lines: [`${user.name}, a client on ${stage.project.name}, approved the sign-off of ${stage.name}.`],
      action: "The approval is on the stage in the Site Log app.",
      push: { title: `${user.name} approved ${stage.name}`, body: stage.project.name, data: { projectId, screen: "stages" } },
    });
  }
  res.json({ stages: (await stagesFor([projectId])).get(projectId)! });
});
