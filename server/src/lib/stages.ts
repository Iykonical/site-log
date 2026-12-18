import type { Prisma } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";

// Every new project starts with these, in this order. Managers can rename, reorder,
// add and remove them. The stages migration uses the same list for older projects.
export const DEFAULT_STAGES = [
  "Site preparation and setting out",
  "Foundation",
  "Substructure and DPC",
  "Blockwork",
  "Lintel and upper floor slab",
  "Roofing",
  "Plastering",
  "Electrical and plumbing",
  "Windows and doors",
  "Finishes",
  "External works",
];

export const defaultStagesData = () => DEFAULT_STAGES.map((name, i) => ({ name, position: i + 1 }));

const stageSelect = {
  id: true,
  projectId: true,
  name: true,
  position: true,
  plannedDays: true,
  completedAt: true,
  completionNote: true,
  completedBy: { select: { id: true, name: true } },
  closingPhotos: { select: { photoId: true } },
  // The newest sign-off or reopening, so readers see a reopened stage's reason.
  events: {
    orderBy: { at: "desc" },
    take: 1,
    select: { kind: true, note: true, at: true, by: { select: { id: true, name: true } } },
  },
  _count: { select: { events: true } },
  // Clients' approvals; only those of the current sign-off count (filtered below).
  approvals: { orderBy: { at: "asc" }, select: { signOffAt: true, at: true, user: { select: { id: true, name: true } } } },
} satisfies Prisma.StageSelect;

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);


// Each project's stages in order, with what's been logged against them. Started and
// last-logged days come from the entries' site days, so they can't be set by hand.
export async function stagesFor(projectIds: string[]) {
  const [stages, stats] = await Promise.all([
    prisma.stage.findMany({ where: { projectId: { in: projectIds } }, orderBy: { position: "asc" }, select: stageSelect }),
    prisma.entry.groupBy({
      by: ["stageId"],
      where: { projectId: { in: projectIds }, deletedAt: null, stageId: { not: null } },
      _count: { _all: true },
      _min: { date: true },
      _max: { date: true },
    }),
  ]);
  const statsOf = new Map(stats.map((s) => [s.stageId, s]));
  const byProject = new Map(projectIds.map((id) => [id, [] as ReturnType<typeof toJson>[]]));
  function toJson(s: (typeof stages)[number]) {
    const st = statsOf.get(s.id);
    return {
      id: s.id,
      name: s.name,
      position: s.position,
      plannedDays: s.plannedDays,
      completedAt: s.completedAt,
      completedBy: s.completedBy,
      completionNote: s.completionNote,
      closingPhotoIds: s.closingPhotos.map((p) => p.photoId),
      lastEvent: s.events[0] ?? null,
      approvals: s.approvals
        .filter((a) => s.completedAt !== null && a.signOffAt.getTime() === s.completedAt.getTime())
        .map((a) => ({ by: a.user, at: a.at })),
      eventCount: s._count.events,
      entryCount: st?._count._all ?? 0,
      firstEntryOn: ymd(st?._min.date),
      lastEntryOn: ymd(st?._max.date),
    };
  }
  for (const s of stages) byProject.get(s.projectId)!.push(toJson(s));
  return byProject;
}
