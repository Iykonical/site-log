import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { requireManager, requireMember } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { materialsFor, materialsSummary } from "../lib/materials.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Mounted at /api/projects/:projectId. Everyone on the project, clients included, sees
// what's planned and what's arrived; managers keep the list. Deliveries themselves are
// recorded on entries (routes/entries.ts), so they sync offline and carry its evidence.
export const materialsRouter = Router({ mergeParams: true });
materialsRouter.use(requireAuth);
const projectIdOf = (params: object) => idParam((params as { projectId?: string }).projectId, "Project");

const MAX_MATERIALS = 60;
const name = z.string().trim().min(1).max(80);
const unit = z.string().trim().min(1).max(30);
const planned = z.number().positive().max(10_000_000).nullable();
const createSchema = z.object({ name, unit, planned: planned.default(null) });
const updateSchema = z.object({ name: name.optional(), unit: unit.optional(), planned: planned.optional() });

const list = async (projectId: string) => (await materialsFor([projectId])).get(projectId)!;
const taken = (err: unknown) => (err as { code?: string })?.code === "P2002";
const duplicate = () => new HttpError(409, "This project already has a material with that name");

materialsRouter.get("/materials", async (req, res) => {
  const projectId = projectIdOf(req.params);
  await requireMember(projectId, currentUser(req).id);
  res.set("Cache-Control", "private, no-store").json({ materials: await materialsSummary(projectId) });
});

materialsRouter.post("/materials", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, user.id);
  const data = parse(createSchema, req.body);
  const count = await prisma.projectMaterial.count({ where: { projectId } });
  if (count >= MAX_MATERIALS) throw new HttpError(422, `A project can have up to ${MAX_MATERIALS} materials`);
  const last = await prisma.projectMaterial.aggregate({ where: { projectId }, _max: { position: true } });
  await prisma.projectMaterial
    .create({ data: { ...data, projectId, position: (last._max.position ?? 0) + 1 } })
    .catch((err: unknown) => {
      throw taken(err) ? duplicate() : err;
    });
  res.status(201).json({ materials: await list(projectId) });
});

async function findMaterial(projectId: string, raw: string | undefined) {
  const material = await prisma.projectMaterial.findUnique({ where: { id: idParam(raw, "Material") } });
  if (!material || material.projectId !== projectId) throw new HttpError(404, "Material not found");
  return material;
}

// Renaming or changing the unit is allowed even after deliveries: it fixes the label,
// and every delivery stays on its entry's record. The plan can change as the job does.
materialsRouter.patch("/materials/:materialId", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, user.id);
  const material = await findMaterial(projectId, req.params.materialId);
  const data = parse(updateSchema, req.body);
  await prisma.projectMaterial.update({ where: { id: material.id }, data }).catch((err: unknown) => {
    throw taken(err) ? duplicate() : err;
  });
  res.json({ materials: await list(projectId) });
});

// Only a material nothing was ever delivered against: deliveries are on the record.
materialsRouter.delete("/materials/:materialId", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireManager(projectId, user.id);
  const material = await findMaterial(projectId, req.params.materialId);
  const used = await prisma.entryMaterial.count({ where: { materialId: material.id } });
  if (used > 0) {
    throw new HttpError(409, `${material.name} has deliveries on record, so it stays on the list. You can rename it.`);
  }
  await prisma.projectMaterial.delete({ where: { id: material.id } });
  res.json({ materials: await list(projectId) });
});
