import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { nextChangeSeq, requireCanEdit, requireCanLog, requireMember } from "../lib/access.ts";
import { entrySelect, toEntryJson } from "../lib/entries.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Mounted at /api/projects/:projectId. mergeParams makes projectId visible here,
// but Express's types can't know that, hence projectIdOf().
export const entriesRouter = Router({ mergeParams: true });
const projectIdOf = (params: object) => idParam((params as { projectId?: string }).projectId, "Project");
entriesRouter.use(requireAuth);

const entrySchema = z
  .object({
    date: z.iso.date(),
    note: z.string().trim().min(1).max(10_000),
    latitude: z.number().min(-90).max(90).nullable().default(null),
    longitude: z.number().min(-180).max(180).nullable().default(null),
    accuracyM: z.number().min(0).max(100_000).nullable().default(null),
    // The phone's location API said the fix came from a fake-GPS app. Older app
    // versions don't send it.
    mockedLocation: z.boolean().default(false),
    // The building stage. Older app versions don't send it; on an edit, absent means
    // "keep the current stage".
    stageId: z.uuid().nullable().optional(),
    // When the entry was written on the phone.
    recordedAt: z.iso.datetime({ offset: true }),
    // The version the phone last saw. Absent when the phone is creating the entry.
    baseVersion: z.number().int().min(1).optional(),
    // Materials delivered, one line per material. Older app versions don't send it; on
    // an edit, absent means "keep the current lines".
    materials: z
      .array(z.object({ materialId: z.uuid(), quantity: z.number().positive().max(1_000_000) }))
      .max(30)
      .refine((lines) => new Set(lines.map((l) => l.materialId)).size === lines.length, "each material once per entry")
      .optional(),
  })
  .refine((e) => (e.latitude === null) === (e.longitude === null), {
    message: "latitude and longitude must be sent together",
  });

const changesQuery = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

const deleteQuery = z.object({ baseVersion: z.coerce.number().int().min(1).optional() });

// 409 with the server's copy, so the app can show both versions or merge.
const conflict = (entry: Parameters<typeof toEntryJson>[0]) =>
  new HttpError(409, "This entry was changed on the server", { entry: toEntryJson(entry) });

// Create or update an entry. The phone picks the id, so retrying after a lost
// response never creates a duplicate.
entriesRouter.put("/entries/:entryId", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const entryId = idParam(req.params.entryId, "Entry");
  const role = await requireMember(projectId, user.id);
  requireCanLog(role);
  const { baseVersion, materials, ...fields } = parse(entrySchema, req.body);
  const data = { ...fields, date: new Date(fields.date), recordedAt: new Date(fields.recordedAt) };
  if (data.stageId) {
    const stage = await prisma.stage.findUnique({ where: { id: data.stageId }, select: { projectId: true } });
    if (stage?.projectId !== projectId) throw new HttpError(422, "That stage isn't part of this project");
  }
  if (materials?.length) {
    const known = await prisma.projectMaterial.count({ where: { projectId, id: { in: materials.map((m) => m.materialId) } } });
    if (known !== materials.length) throw new HttpError(422, "That material isn't on this project's list");
  }
  const lines = materials?.map((m) => ({ materialId: m.materialId, quantity: m.quantity }));

  const result = await prisma.$transaction(async (tx) => {
    const seq = await nextChangeSeq(tx, projectId);
    const existing = await tx.entry.findUnique({ where: { id: entryId }, select: { ...entrySelect, authorId: true } });

    if (!existing) {
      // The phone believes the server has this entry, but it doesn't.
      if (baseVersion !== undefined) throw new HttpError(404, "Entry not found");
      const entry = await tx.entry.create({
        data: { ...data, id: entryId, projectId, authorId: user.id, seq, ...(lines?.length && { materials: { create: lines } }) },
        select: entrySelect,
      });
      return { status: 201, entry };
    }

    if (existing.projectId !== projectId) throw new HttpError(409, "That entry id is already in use");
    requireCanEdit(role, existing.authorId, user.id);
    const { authorId: _authorId, ...current } = existing;
    if (existing.deletedAt) throw conflict(current);

    // No baseVersion means "create". If the create already landed (the phone lost the
    // response and retried), treat the retry as an edit of version 1.
    const base = baseVersion ?? (existing.authorId === user.id && existing.version === 1 ? 1 : undefined);
    if (base !== existing.version) throw conflict(current);

    // An edit changes only the site day and the note. Where and when the entry was
    // logged, and whether the GPS was simulated, are evidence: they stay as first sent.
    const stageId = data.stageId === undefined ? existing.stageId : data.stageId;
    // Quantities delivered are part of what the entry says, so they change like the note:
    // with the earlier lines kept in the history.
    const sameLines = (a: { materialId: string; quantity: number }[], b: { materialId: string; quantity: number }[]) =>
      a.length === b.length &&
      [...a].sort((x, y) => x.materialId.localeCompare(y.materialId)).every((l, i) => {
        const o = [...b].sort((x, y) => x.materialId.localeCompare(y.materialId))[i]!;
        return l.materialId === o.materialId && l.quantity === o.quantity;
      });
    const linesChanged = lines !== undefined && !sameLines(lines, existing.materials);
    const changed =
      existing.note !== data.note ||
      existing.date.getTime() !== data.date.getTime() ||
      existing.stageId !== stageId ||
      linesChanged;
    if (changed) {
      // Keep what it said before, so readers can see every version.
      await tx.entryVersion.create({
        data: {
          entryId,
          version: existing.version,
          date: existing.date,
          note: existing.note,
          stageId: existing.stageId,
          materials: existing.materials,
          replacedById: user.id,
        },
      });
    }
    if (linesChanged) {
      await tx.entryMaterial.deleteMany({ where: { entryId } });
      if (lines.length) await tx.entryMaterial.createMany({ data: lines.map((l) => ({ ...l, entryId })) });
    }
    const entry = await tx.entry.update({
      where: { id: entryId },
      data: { date: data.date, note: data.note, stageId, version: { increment: 1 }, seq },
      select: entrySelect,
    });
    return { status: 200, entry };
  });

  res.status(result.status).json({ entry: toEntryJson(result.entry) });
});

// Soft delete: the row stays as a tombstone so other phones learn about it from the
// change feed. Deleting an already deleted entry succeeds, so retries are safe.
entriesRouter.delete("/entries/:entryId", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const entryId = idParam(req.params.entryId, "Entry");
  const role = await requireMember(projectId, user.id);
  const { baseVersion } = parse(deleteQuery, req.query);

  await prisma.$transaction(async (tx) => {
    const seq = await nextChangeSeq(tx, projectId);
    const existing = await tx.entry.findUnique({ where: { id: entryId }, select: { ...entrySelect, authorId: true } });
    if (!existing || existing.projectId !== projectId) throw new HttpError(404, "Entry not found");
    requireCanEdit(role, existing.authorId, user.id);
    if (existing.deletedAt) return;
    const { authorId: _authorId, ...current } = existing;
    // Optional: don't delete over someone else's edit the phone hasn't seen.
    if (baseVersion !== undefined && baseVersion !== existing.version) throw conflict(current);
    // A sign-off points at this entry's photos; deleting it would hide the proof.
    const closing = await tx.stageClosingPhoto.findFirst({
      where: { photo: { entryId } },
      select: { stage: { select: { name: true } } },
    });
    if (closing) {
      throw new HttpError(
        422,
        `This entry's photos are the sign-off for the ${closing.stage.name} stage. Reopen the stage before deleting it.`,
      );
    }

    await tx.entry.update({
      where: { id: entryId },
      data: { deletedAt: new Date(), deletedById: user.id, version: { increment: 1 }, seq },
    });
    // A deleted entry's photos stop counting as used, so "keep mine" after a conflict
    // can re-upload them on the replacement entry. The deletion itself stays on record.
    await tx.photo.updateMany({ where: { entryId }, data: { sha256: null } });
  });

  res.status(204).end();
});

// Everything that changed in the project after change number `since`, oldest first,
// including deleted entries. The phone stores `cursor` and passes it as `since` next time.
entriesRouter.get("/changes", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  await requireMember(projectId, user.id);
  const { since, limit } = parse(changesQuery, req.query);

  const rows = await prisma.entry.findMany({
    where: { projectId, seq: { gt: since } },
    orderBy: { seq: "asc" },
    take: limit + 1,
    select: entrySelect,
  });
  const page = rows.slice(0, limit);
  res.json({
    entries: page.map(toEntryJson),
    cursor: page.at(-1)?.seq ?? since,
    hasMore: rows.length > limit,
  });
});

// Earlier versions of an entry, oldest first. Everyone on the project can read them,
// clients included: that's what makes an edit visible.
entriesRouter.get("/entries/:entryId/history", async (req, res) => {
  const user = currentUser(req);
  const projectId = projectIdOf(req.params);
  const entryId = idParam(req.params.entryId, "Entry");
  await requireMember(projectId, user.id);
  const entry = await prisma.entry.findUnique({ where: { id: entryId }, select: { projectId: true } });
  if (!entry || entry.projectId !== projectId) throw new HttpError(404, "Entry not found");

  const versions = await prisma.entryVersion.findMany({
    where: { entryId },
    orderBy: { version: "asc" },
    select: {
      version: true,
      date: true,
      note: true,
      stageId: true,
      materials: true,
      replacedAt: true,
      replacedBy: { select: { id: true, name: true } },
    },
  });
  res.json({ versions: versions.map((v) => ({ ...v, date: v.date.toISOString().slice(0, 10) })) });
});
