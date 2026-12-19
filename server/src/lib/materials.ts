import { prisma } from "../db.ts";

// Materials: what the builder plans to bring to site, and what actually arrived.
//
// Why this matters to clients: materials are most of a build's cost, and the commonest
// way a client loses money is paying for cement, blocks or rods that never reached the
// site, or arrived short. Here every delivery is recorded on an entry, so it carries
// the entry's evidence: photos from the app's camera (of the load and the delivery
// note), where and when it was logged, and every later edit. Against the planned
// quantities, a client sees at a glance what has arrived and what hasn't.
//
// Quantities only, never prices: firms won't show their margins, and the question a
// client can check on site is "did it arrive", not "what did it cost".

// Every new project starts with these; managers rename, add, plan and remove them.
// The materials migration gives existing projects the same list.
export const DEFAULT_MATERIALS = [
  { name: "Cement", unit: "bags" },
  { name: "Sand", unit: "tonnes" },
  { name: "Granite (aggregate)", unit: "tonnes" },
  { name: "Blocks", unit: "pieces" },
  { name: "Steel bars", unit: "lengths" },
];

export const defaultMaterialsData = () => DEFAULT_MATERIALS.map((m, i) => ({ ...m, position: i + 1 }));

export type MaterialJson = { id: string; name: string; unit: string; planned: number | null; position: number };

const materialSelect = { id: true, projectId: true, name: true, unit: true, planned: true, position: true } as const;

// Each project's materials list, for phones (sent with the project, like stages).
export async function materialsFor(projectIds: string[]): Promise<Map<string, MaterialJson[]>> {
  const rows = await prisma.projectMaterial.findMany({
    where: { projectId: { in: projectIds } },
    select: materialSelect,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  const map = new Map<string, MaterialJson[]>(projectIds.map((id) => [id, []]));
  for (const { projectId, ...m } of rows) map.get(projectId)?.push(m);
  return map;
}

// Rounds away float noise (0.1 + 0.2) without hiding real halves and quarters.
const tidy = (n: number) => Math.round(n * 1000) / 1000;

// The materials page: each material with what's planned, what's arrived, and every
// delivery with the entry that records it. Deleted entries don't count.
export async function materialsSummary(projectId: string) {
  const materials = await prisma.projectMaterial.findMany({
    where: { projectId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      unit: true,
      planned: true,
      position: true,
      deliveries: {
        where: { entry: { deletedAt: null } },
        select: {
          quantity: true,
          entry: {
            select: {
              id: true,
              date: true,
              note: true,
              recordedAt: true,
              author: { select: { name: true } },
              _count: { select: { photos: true } },
            },
          },
        },
        orderBy: { entry: { date: "desc" } },
      },
    },
  });
  return materials.map(({ deliveries, ...m }) => ({
    ...m,
    delivered: tidy(deliveries.reduce((sum, d) => sum + d.quantity, 0)),
    deliveries: deliveries.map((d) => ({
      quantity: d.quantity,
      entryId: d.entry.id,
      date: d.entry.date.toISOString().slice(0, 10),
      note: d.entry.note.slice(0, 140),
      by: d.entry.author.name,
      photoCount: d.entry._count.photos,
    })),
  }));
}

// "12 bags of Cement, 3 tonnes of Sand": for emails and reports.
export function describeLines(lines: { quantity: number; material: { name: string; unit: string } }[]): string {
  return lines.map((l) => `${tidy(l.quantity)} ${l.material.unit} of ${l.material.name}`).join(", ");
}
