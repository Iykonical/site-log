import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { requireManager, requireMember } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { notify, projectClients } from "../lib/notify.ts";
import { stagesFor } from "../lib/stages.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Mounted at /api/projects/:projectId. Everyone on the project reads stages; only
// managers change them or sign them off.
export const stagesRouter = Router({ mergeParams: true });
stagesRouter.use(requireAuth);
const projectIdOf = (params: object) => idParam((params as { projectId?: string }).projectId, "Project");

const MAX_STAGES = 40;
const MAX_CLOSING_PHOTOS = 12;
const name = z.string().trim().min(1).max(80);
const plannedDays = z.number().int().min(1).max(1_000).nullable();
const createSchema = z.object({ name, plannedDays: plannedDays.optional() });
const updateSchema = z.object({ name: name.optional(), plannedDays: plannedDays.optional() });
const moveSchema = z.object({ direction: z.enum(["up", "down"]) });
const completeSchema = z.object({
  photoIds: z.array(z.uuid()).min(1, "choose at least one photo that shows the stage finished").max(MAX_CLOSING_PHOTOS),
  note: z.string().trim().max(1_000).default(""),
});
const reopenSchema = z.object({ reason: z.string().trim().min(3, "say why the stage is being reopened").max(1_000) });

async function stagesJson(projectId: string) {
  return (await stagesFor([projectId])).get(projectId)!;
}

async function findStage(projectId: string, rawId: string | undefined) {
  const stageId = idParam(rawId, "Stage");
  const stage = await prisma.stage.findUnique({ where: { id: stageId } });
  if (!stage || stage.projectId !== projectId) throw new HttpError(404, "Stage not found");
  return stage;
}

stagesRouter.get("/stages", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireMember(projectId, currentUser(req).id);
  res.json({ stages: await stagesJson(projectId) });
});

stagesRouter.post("/stages", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, currentUser(req).id);
  const data = parse(createSchema, req.body);
  const count = await prisma.stage.count({ where: { projectId } });
  if (count >= MAX_STAGES) throw new HttpError(422, `A project can have at most ${MAX_STAGES} stages`);
  const last = await prisma.stage.aggregate({ where: { projectId }, _max: { position: true } });
  await prisma.stage.create({ data: { ...data, projectId, position: (last._max.position ?? 0) + 1 } });
  res.status(201).json({ stages: await stagesJson(projectId) });
});

stagesRouter.patch("/stages/:stageId", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, currentUser(req).id);
  const stage = await findStage(projectId, req.params.stageId);
  await prisma.stage.update({ where: { id: stage.id }, data: parse(updateSchema, req.body) });
  res.json({ stages: await stagesJson(projectId) });
});

// Swaps the stage with its neighbour.
stagesRouter.post("/stages/:stageId/move", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, currentUser(req).id);
  const stage = await findStage(projectId, req.params.stageId);
  const { direction } = parse(moveSchema, req.body);
  const neighbour = await prisma.stage.findFirst({
    where: { projectId, position: direction === "up" ? { lt: stage.position } : { gt: stage.position } },
    orderBy: { position: direction === "up" ? "desc" : "asc" },
  });
  if (neighbour) {
    await prisma.$transaction([
      prisma.stage.update({ where: { id: stage.id }, data: { position: neighbour.position } }),
      prisma.stage.update({ where: { id: neighbour.id }, data: { position: stage.position } }),
    ]);
  }
  res.json({ stages: await stagesJson(projectId) });
});

// Only a stage nothing was logged against (deleted entries included) can be removed,
// so no entry ever loses its stage.
stagesRouter.delete("/stages/:stageId", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, currentUser(req).id);
  const stage = await findStage(projectId, req.params.stageId);
  if (await prisma.entry.count({ where: { stageId: stage.id } })) {
    throw new HttpError(409, "Entries were logged against this stage, so it can't be removed. Rename it instead.");
  }
  await prisma.stage.delete({ where: { id: stage.id } });
  res.json({ stages: await stagesJson(projectId) });
});

// Sign-off: the manager picks the photos that show the stage finished. They must come
// from this stage's own entries, so a sign-off always points at real site evidence.
stagesRouter.post("/stages/:stageId/complete", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, user.id);
  const stage = await findStage(projectId, req.params.stageId);
  const { photoIds, note } = parse(completeSchema, req.body);
  const unique = [...new Set(photoIds)];

  const photos = await prisma.photo.findMany({
    where: { id: { in: unique }, entry: { stageId: stage.id, deletedAt: null } },
    select: { id: true },
  });
  if (photos.length !== unique.length) {
    throw new HttpError(422, "Every sign-off photo must come from an entry logged against this stage");
  }

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.stage.updateMany({
      where: { id: stage.id, completedAt: null },
      data: { completedAt: new Date(), completedById: user.id, completionNote: note },
    });
    if (claimed.count === 0) throw new HttpError(409, "This stage is already signed off");
    await tx.stageClosingPhoto.createMany({ data: unique.map((photoId) => ({ stageId: stage.id, photoId })) });
    await tx.stageEvent.create({ data: { stageId: stage.id, kind: "COMPLETED", byId: user.id, note } });
  });
  // Clients are asked to look and approve, or ask about it.
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } });
  await notify(await projectClients(projectId), {
    subject: `${stage.name} is signed off (${project.name})`,
    lines: [
      `${user.name} signed off ${stage.name} on ${project.name}, with photos showing it finished.`,
      ...(note ? [`Their note: ${note}`] : []),
    ],
    action: "Open the project in the Site Log app to look at the photos, then approve the stage or ask a question.",
    push: { title: `${stage.name} is signed off`, body: `${project.name}: look at the photos and approve it.`, data: { projectId, screen: "stages" } },
  });
  res.json({ stages: await stagesJson(projectId) });
});

// Undo a sign-off. The reason is recorded and shown to clients with the earlier sign-off.
stagesRouter.post("/stages/:stageId/reopen", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, user.id);
  const stage = await findStage(projectId, req.params.stageId);
  const { reason } = parse(reopenSchema, req.body);

  await prisma.$transaction(async (tx) => {
    const reopened = await tx.stage.updateMany({
      where: { id: stage.id, completedAt: { not: null } },
      data: { completedAt: null, completedById: null, completionNote: "" },
    });
    if (reopened.count === 0) throw new HttpError(409, "This stage isn't signed off");
    await tx.stageClosingPhoto.deleteMany({ where: { stageId: stage.id } });
    await tx.stageEvent.create({ data: { stageId: stage.id, kind: "REOPENED", byId: user.id, note: reason } });
  });
  res.json({ stages: await stagesJson(projectId) });
});

// Every sign-off and reopening of a stage, oldest first.
stagesRouter.get("/stages/:stageId/events", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireMember(projectId, currentUser(req).id);
  const stage = await findStage(projectId, req.params.stageId);
  const events = await prisma.stageEvent.findMany({
    where: { stageId: stage.id },
    orderBy: { at: "asc" },
    select: { kind: true, note: true, at: true, by: { select: { id: true, name: true } } },
  });
  res.json({ events });
});
