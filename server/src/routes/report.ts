import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { requireMember } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { buildReport, type ReportEntry } from "../lib/report.ts";
import { storage } from "../lib/storage.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Mounted at /api/projects/:projectId (see entries.ts for why projectIdOf exists).
export const reportRouter = Router({ mergeParams: true });
const projectIdOf = (params: object) => idParam((params as { projectId?: string }).projectId, "Project");
reportRouter.use(requireAuth);

const MAX_DAYS = 31;
// Photos are held in memory while the PDF is built; this keeps a report within a few
// tens of MB on a small server.
const MAX_PHOTOS = 120;

const validTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const reportQuery = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    tz: z.string().max(64).refine(validTimeZone, "unknown time zone").default("UTC"),
  })
  .refine((q) => q.from <= q.to, { message: "from must be on or before to", path: ["from"] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_DAYS, {
    message: `a report covers at most ${MAX_DAYS} days`,
    path: ["to"],
  });

// GET /report?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=Africa/Kigali → application/pdf
reportRouter.get("/report", async (req, res) => {
  const projectId = projectIdOf(req.params);
  const { from, to, tz } = parse(reportQuery, req.query);
  await requireMember(projectId, currentUser(req).id);

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new HttpError(404, "Project not found");

  const rows = await prisma.entry.findMany({
    where: { projectId, deletedAt: null, date: { gte: new Date(from), lte: new Date(to) } },
    orderBy: [{ date: "asc" }, { recordedAt: "asc" }],
    include: { author: { select: { name: true } }, photos: { orderBy: { createdAt: "asc" } } },
  });

  let budget = MAX_PHOTOS;
  let photosLeftOut = 0;
  const entries: ReportEntry[] = [];
  for (const row of rows) {
    const photos = [];
    for (const p of row.photos) {
      if (budget === 0) {
        photosLeftOut++;
        continue;
      }
      budget--;
      photos.push({ contentType: p.contentType, data: await readPhoto(p.id) });
    }
    entries.push({
      date: row.date.toISOString().slice(0, 10),
      recordedAt: row.recordedAt,
      authorName: row.author.name,
      note: row.note,
      latitude: row.latitude,
      longitude: row.longitude,
      accuracyM: row.accuracyM,
      photos,
    });
  }

  const pdf = await buildReport({
    projectName: project.name,
    address: project.address,
    from,
    to,
    timeZone: tz,
    generatedAt: new Date(),
    entries,
    photosLeftOut,
  });

  const fileName = `${project.name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "site"}-${from}-to-${to}.pdf`;
  res
    .type("application/pdf")
    .set("Content-Disposition", `attachment; filename="${fileName}"`)
    .set("Cache-Control", "private, no-store")
    .send(pdf);
});

async function readPhoto(id: string): Promise<Buffer | null> {
  const file = await storage.get(id);
  if (!file) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of file.stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
