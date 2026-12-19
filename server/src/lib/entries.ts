import type { Prisma } from "../../generated/prisma/client.ts";

// What the API returns for an entry.
export const entrySelect = {
  id: true,
  projectId: true,
  date: true,
  note: true,
  latitude: true,
  longitude: true,
  accuracyM: true,
  mockedLocation: true,
  stageId: true,
  recordedAt: true,
  version: true,
  seq: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  author: { select: { id: true, name: true } },
  deletedBy: { select: { id: true, name: true } },
  // How many times the note or date was edited; earlier versions are at /history.
  _count: { select: { versions: true } },
  photos: { select: { id: true, contentType: true, sizeBytes: true }, orderBy: { createdAt: "asc" } },
  // Materials delivered, recorded on this entry.
  materials: { select: { materialId: true, quantity: true }, orderBy: { materialId: "asc" } },
} satisfies Prisma.EntrySelect;

type SelectedEntry = Prisma.EntryGetPayload<{ select: typeof entrySelect }>;

// The site day goes out as "YYYY-MM-DD", the same form it comes in.
export function toEntryJson(entry: SelectedEntry) {
  const { _count, ...rest } = entry;
  return { ...rest, date: entry.date.toISOString().slice(0, 10), editCount: _count.versions };
}
