import { createHash } from "node:crypto";
import express, { Router } from "express";
import { prisma } from "../db.ts";
import { nextChangeSeq, requireCanEdit, requireMember } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { detectImageType, PHOTO_TYPES } from "../lib/image-type.ts";
import { storage } from "../lib/storage.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

export const photosRouter = Router();
photosRouter.use(requireAuth);

// Phones resize before upload (Milestone 2), so 8 MB is generous.
const MAX_PHOTO = "8mb";
const photoJson = (p: { id: string; contentType: string; sizeBytes: number }) => ({
  id: p.id,
  contentType: p.contentType,
  sizeBytes: p.sizeBytes,
});

// Upload a photo for an entry. The body is the raw image bytes. Like entries, the
// phone picks the id, so a retried upload returns the existing photo.
photosRouter.put(
  "/entries/:entryId/photos/:photoId",
  express.raw({ type: [...PHOTO_TYPES], limit: MAX_PHOTO }),
  async (req, res) => {
    const user = currentUser(req);
    const entryId = idParam(req.params.entryId, "Entry");
    const photoId = idParam(req.params.photoId, "Photo");

    const entry = await prisma.entry.findUnique({ where: { id: entryId } });
    if (!entry) throw new HttpError(404, "Entry not found");
    const role = await requireMember(entry.projectId, user.id).catch(() => {
      throw new HttpError(404, "Entry not found");
    });
    requireCanEdit(role, entry.authorId, user.id);
    if (entry.deletedAt) throw new HttpError(409, "This entry was deleted");

    const existing = await prisma.photo.findUnique({ where: { id: photoId } });
    if (existing) {
      if (existing.entryId !== entryId) throw new HttpError(409, "That photo id is already in use");
      res.status(200).json({ photo: photoJson(existing) });
      return;
    }

    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      throw new HttpError(415, `Send the image bytes with Content-Type ${PHOTO_TYPES.join(", ")}`);
    }
    const data: Buffer = req.body;
    const actualType = detectImageType(data);
    if (!actualType || actualType !== req.get("content-type")?.split(";")[0]?.trim().toLowerCase()) {
      throw new HttpError(415, "The file isn't a valid JPEG, PNG or WebP image of the type it claims");
    }

    // The same image can't be evidence twice: an old photo, or one from another site,
    // re-uploaded as new. 422 rather than 409: the phone treats 409 as "entry deleted".
    const sha256 = createHash("sha256").update(data).digest("hex");
    const duplicate = () => new HttpError(422, "This exact photo was already uploaded. Take a new photo.");
    if (await prisma.photo.findUnique({ where: { sha256 }, select: { id: true } })) throw duplicate();

    // Bytes first, then the row: a row must never point at a missing file.
    await storage.put(photoId, data, actualType);
    try {
      const photo = await prisma.$transaction(async (tx) => {
        const seq = await nextChangeSeq(tx, entry.projectId);
        const created = await tx.photo.create({
          data: { id: photoId, entryId, contentType: actualType, sizeBytes: data.length, sha256 },
        });
        // Bump the entry's change number (not its version: photos don't conflict
        // with note edits) so other phones fetch the new photo.
        await tx.entry.update({ where: { id: entryId }, data: { seq } });
        return created;
      });
      res.status(201).json({ photo: photoJson(photo) });
    } catch (err) {
      // A unique clash is either a simultaneous retry of this same upload (it wrote the
      // same bytes under this id and won the insert: its file must stay) or the same
      // image racing in under another id (our file is an orphan, and it's a duplicate).
      const sameUploadWon =
        (err as { code?: string })?.code === "P2002" &&
        (await prisma.photo.findUnique({ where: { id: photoId }, select: { id: true } })) !== null;
      if (!sameUploadWon) await storage.delete(photoId);
      if ((err as { code?: string })?.code === "P2002" && !sameUploadWon) throw duplicate();
      throw err;
    }
  },
);

// Download a photo. Photos never change, so phones may cache them indefinitely.
photosRouter.get("/photos/:photoId", async (req, res) => {
  const user = currentUser(req);
  const photoId = idParam(req.params.photoId, "Photo");
  const photo = await prisma.photo.findUnique({ where: { id: photoId }, include: { entry: true } });
  if (!photo || photo.entry.deletedAt) throw new HttpError(404, "Photo not found");
  await requireMember(photo.entry.projectId, user.id).catch(() => {
    throw new HttpError(404, "Photo not found");
  });

  const file = await storage.get(photoId);
  if (!file) throw new HttpError(404, "Photo not found");
  res.set({
    "Content-Type": photo.contentType,
    "Content-Length": String(file.size),
    "Cache-Control": "private, max-age=31536000, immutable",
  });
  file.stream.pipe(res);
});

photosRouter.delete("/photos/:photoId", async (req, res) => {
  const user = currentUser(req);
  const photoId = idParam(req.params.photoId, "Photo");
  const photo = await prisma.photo.findUnique({ where: { id: photoId }, include: { entry: true } });
  if (!photo) {
    res.status(204).end(); // already gone: retries are safe
    return;
  }
  const role = await requireMember(photo.entry.projectId, user.id).catch(() => {
    throw new HttpError(404, "Photo not found");
  });
  requireCanEdit(role, photo.entry.authorId, user.id);

  await prisma.$transaction(async (tx) => {
    const seq = await nextChangeSeq(tx, photo.entry.projectId);
    await tx.photo.delete({ where: { id: photoId } });
    await tx.entry.update({ where: { id: photo.entryId }, data: { seq } });
  });
  await storage.delete(photoId).catch((err) => console.error("photo cleanup", err));
  res.status(204).end();
});
