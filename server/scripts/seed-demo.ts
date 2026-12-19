// Creates the demo firm and project used to show Site Log to building firms: a terrace
// house about 10 weeks into its build, with signed-off and reopened stages, a client
// approval, warnings with their explanations, an edited and a deleted entry, and
// client questions. Dates are counted back from the day it runs, so it always looks current.
//
//   npx tsx scripts/seed-demo.ts --photos <folder> --manager <email> --client <email>
//   npx tsx scripts/seed-demo.ts --reset
//
// --photos has one folder per stage, photos in build order inside each (JPEG, PNG or HEIC):
//   1-site-preparation/  2-foundation/  3-substructure/  4-blockwork/  5-slab/
// Photos are resized to 1600 px like the app does, and their metadata (including any
// GPS position) is removed. Needs macOS (it uses the built-in `sips` tool).
//
// --manager and --client are two addresses you can read (e.g. you+demo-manager@gmail.com
// and you+demo-client@gmail.com). They get no usable password: set one with "Forgot
// password" on each. Other demo people get addresses that can't receive mail.
//
// Against the live database, put DATABASE_URL and the four R2_* values (from the Render
// dashboard) and NODE_ENV=production in server/.env.production (ignored by git), then:
//   npx tsx --env-file=.env.production scripts/seed-demo.ts ...
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { DEFAULT_STAGES } from "../src/lib/stages.ts";
import { storage } from "../src/lib/storage.ts";

const FIRM = "Harbourline Homes (demo)";
const NOWHERE = "demo.sitelog.invalid"; // .invalid never delivers mail

const { values: args } = parseArgs({
  options: {
    photos: { type: "string" },
    manager: { type: "string" },
    client: { type: "string" },
    reset: { type: "boolean", default: false },
  },
});

async function reset() {
  const org = await prisma.organization.findFirst({ where: { name: FIRM }, include: { members: true, projects: true } });
  if (!org) return console.log("No demo to remove.");
  const projectIds = org.projects.map((p) => p.id);
  const members = await prisma.projectMember.findMany({ where: { projectId: { in: projectIds } }, select: { userId: true } });
  const userIds = [...new Set([...org.members.map((m) => m.userId), ...members.map((m) => m.userId)])];
  const photos = await prisma.photo.findMany({ where: { entry: { projectId: { in: projectIds } } }, select: { id: true } });
  for (const p of photos) await storage.delete(p.id);
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  await prisma.organization.delete({ where: { id: org.id } });
  // Demo people only: anyone who is now in no other project or firm.
  const leftovers = await prisma.user.findMany({
    where: { id: { in: userIds }, memberships: { none: {} }, orgMemberships: { none: {} } },
    select: { id: true },
  });
  await prisma.user.deleteMany({ where: { id: { in: leftovers.map((u) => u.id) } } });
  console.log(`Removed the demo: ${projectIds.length} project, ${photos.length} photos, ${leftovers.length} people.`);
}

if (args.reset) {
  await reset();
  await prisma.$disconnect();
  process.exit(0);
}

if (!args.photos || !args.manager || !args.client) {
  console.error("Usage: npx tsx scripts/seed-demo.ts --photos <folder> --manager <email> --client <email>   (or --reset)");
  process.exit(1);
}
if (env.NODE_ENV === "production") console.log("Writing to the PRODUCTION database and R2 bucket.");
if (await prisma.organization.findFirst({ where: { name: FIRM } })) {
  console.error(`"${FIRM}" already exists. Run with --reset first.`);
  process.exit(1);
}
const managerEmail = args.manager.trim().toLowerCase();
const clientEmail = args.client.trim().toLowerCase();
for (const email of [managerEmail, clientEmail]) {
  if (await prisma.user.findUnique({ where: { email } })) {
    console.error(`${email} already has a Site Log account. Use an address that doesn't (e.g. a +demo address).`);
    process.exit(1);
  }
}

// ---- Photos -------------------------------------------------------------------------

const STAGE_FOLDERS = ["1-site-preparation", "2-foundation", "3-substructure", "4-blockwork", "5-slab"];
const IMAGE = /\.(jpe?g|png|heic)$/i;

// Removes APP1–APP15 and comment segments (EXIF, GPS, XMP, maker notes) from a JPEG,
// keeping the JFIF header and the image itself.
function stripMetadata(jpeg: Buffer): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("not a JPEG");
  const parts: Buffer[] = [jpeg.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= jpeg.length && jpeg[i] === 0xff) {
    const marker = jpeg[i + 1]!;
    if (marker === 0xda) break; // start of scan: the rest is image data
    const length = jpeg.readUInt16BE(i + 2);
    const isMetadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadata) parts.push(jpeg.subarray(i, i + 2 + length));
    i += 2 + length;
  }
  parts.push(jpeg.subarray(i));
  return Buffer.concat(parts);
}

// The camera's orientation tag (EXIF 0x0112) in a JPEG, or null.
function exifOrientation(jpeg: Buffer): number | null {
  let i = 2;
  while (i + 4 <= jpeg.length && jpeg[i] === 0xff && jpeg[i + 1] !== 0xda) {
    const length = jpeg.readUInt16BE(i + 2);
    if (jpeg[i + 1] === 0xe1 && jpeg.toString("latin1", i + 4, i + 10) === "Exif\0\0") {
      const tiff = i + 10;
      const le = jpeg.toString("latin1", tiff, tiff + 2) === "II";
      const u16 = (o: number) => (le ? jpeg.readUInt16LE(o) : jpeg.readUInt16BE(o));
      const u32 = (o: number) => (le ? jpeg.readUInt32LE(o) : jpeg.readUInt32BE(o));
      const ifd = tiff + u32(tiff + 4);
      for (let k = 0; k < u16(ifd); k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) return u16(e + 8);
      }
    }
    i += 2 + length;
  }
  return null;
}

const sipsValue = (file: string, key: string) =>
  new RegExp(`${key}: (\\d+)`).exec(execFileSync("sips", ["-g", key, file]).toString())?.[1];
const isLandscape = (file: string) => Number(sipsValue(file, "pixelWidth")) > Number(sipsValue(file, "pixelHeight"));

const work = mkdtempSync(join(tmpdir(), "site-log-demo-"));
const ROTATION: Record<number, string> = { 3: "180", 6: "90", 8: "270" };
// Converts to a 1600 px JPEG, turned upright, with no metadata. Phones store photos
// sideways plus a tag saying how to turn them; the tag is stripped below, so the pixels
// must be turned first. Whether sips turns them itself while converting isn't documented,
// so for quarter turns it checks whether width and height swapped. UNVERIFIED for a
// half turn (tag 3, upside down), which is rare: it assumes sips didn't apply it.
function preparePhoto(file: string): Buffer {
  const out = join(work, `${randomUUID()}.jpg`);
  const tag = Number(sipsValue(file, "orientation")) || (/\.jpe?g$/i.test(file) ? exifOrientation(readFileSync(file)) : null);
  // Shrink only, like the app: -Z would also enlarge smaller photos.
  const longest = Math.max(Number(sipsValue(file, "pixelWidth")), Number(sipsValue(file, "pixelHeight")));
  const resize = longest > 1600 ? ["-Z", "1600"] : [];
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "70", ...resize, file, "--out", out], { stdio: "ignore" });
  const turn = tag ? ROTATION[tag] : undefined;
  const sipsTurnedIt = (tag === 6 || tag === 8) && isLandscape(file) !== isLandscape(out);
  if (turn && !sipsTurnedIt) execFileSync("sips", ["-r", turn, out], { stdio: "ignore" });
  return stripMetadata(readFileSync(out));
}

const photosByStage = STAGE_FOLDERS.map((folder) => {
  const dir = join(args.photos!, folder);
  let names: string[] = [];
  try {
    names = statSync(dir).isDirectory() ? readdirSync(dir).filter((n) => IMAGE.test(n)).sort() : [];
  } catch {
    // A missing folder means no photos for that stage.
  }
  return names.map((n) => join(dir, n));
});
console.log(`Photos found: ${STAGE_FOLDERS.map((f, i) => `${f} ${photosByStage[i]!.length}`).join(", ")}`);

// ---- The story ----------------------------------------------------------------------

const DAY = 86_400_000;
const today = new Date(new Date().toISOString().slice(0, 10)); // midnight UTC
const day = (ago: number) => new Date(today.getTime() - ago * DAY);
// Lagos time (UTC+1) on that site day.
const at = (ago: number, hour: number, minute = 0) => new Date(day(ago).getTime() + (hour - 1) * 3_600_000 + minute * 60_000);

const SITE = { lat: 6.4412, lng: 3.5226, radiusM: 150 };
const onSite = (n: number) => ({ latitude: SITE.lat + ((n % 5) - 2) * 0.00012, longitude: SITE.lng + ((n % 3) - 1) * 0.00015, accuracyM: 6 + (n % 4) * 3 });
const SUPPLIER_YARD = { latitude: 6.4561, longitude: 3.5392, accuracyM: 9 }; // about 2.4 km away

type Who = "manager" | "supervisor";
type EntrySpec = {
  key?: string;
  stage: number; // index into DEFAULT_STAGES
  ago: number;
  hour: number;
  by: Who;
  note: string;
  photos: number;
  where?: "site" | "yard" | "none";
  receivedAfterHours?: number; // no signal on site: reached the server later
  editedFrom?: string; // the first version's note, replaced 3 hours later
  deleted?: string; // reason it was removed
};

const ENTRIES: EntrySpec[] = [
  { stage: 0, ago: 72, hour: 8, by: "manager", photos: 1, note: "Site handed over. Cleared vegetation and stripped 150 mm of topsoil across the plot. 6 labourers." },
  { stage: 0, ago: 69, hour: 9, by: "supervisor", photos: 1, note: "Setting out done from the survey plan: pegs and profile boards for all external walls. Diagonals checked: 12 mm difference, within tolerance." },
  { key: "close0", stage: 0, ago: 66, hour: 15, by: "manager", photos: 1, note: "Setting out checked by the engineer before excavation. Site preparation complete." },
  { stage: 1, ago: 64, hour: 8, by: "supervisor", photos: 1, note: "Excavation of strip foundation trenches started, 900 mm deep. 8 labourers, one excavator half day." },
  { stage: 1, ago: 60, hour: 10, by: "supervisor", photos: 1, note: "Blinding concrete (50 mm) laid in all trenches. Reinforcement for footings delivered: 12 mm and 16 mm bars." },
  { stage: 1, ago: 56, hour: 11, by: "supervisor", photos: 2, note: "Footing reinforcement fixed and inspected. Concrete poured: 18 m³ of grade 25 ready-mix, slump test done on site." },
  { key: "close1", stage: 1, ago: 52, hour: 14, by: "manager", photos: 1, note: "Footings cured for 4 days and inspected by the structural engineer. Foundation complete." },
  { stage: 2, ago: 49, hour: 9, by: "supervisor", photos: 1, note: "Foundation blockwork (9-inch, filled with concrete) up to ground level on all walls." },
  { stage: 2, ago: 45, hour: 10, by: "supervisor", photos: 1, note: "Hardcore filling and compaction in 150 mm layers; anti-termite treatment applied." },
  { key: "close2a", stage: 2, ago: 41, hour: 15, by: "manager", photos: 1, note: "DPC membrane laid and oversite concrete cast. Ready for sign-off." },
  { key: "close2b", stage: 2, ago: 36, hour: 12, by: "supervisor", photos: 1, note: "DPC laps redone at 150 mm as the engineer asked, then checked by him on site." },
  { stage: 3, ago: 33, hour: 8, by: "supervisor", photos: 1, note: "Blockwork started on the ground floor: 9-inch blocks to the external walls. 2 masons, 4 labourers." },
  { stage: 3, ago: 29, hour: 9, by: "supervisor", photos: 1, note: "External walls at 1.2 m. Door and window openings formed as per drawing A-102." },
  { key: "yard", stage: 3, ago: 26, hour: 7, by: "manager", photos: 1, where: "yard", note: "Checked the second load of 9-inch blocks at the supplier's yard before loading: 1,200 blocks, no cracked ones." },
  { stage: 3, ago: 25, hour: 10, by: "supervisor", photos: 1, note: "Second load of blocks delivered and stacked on site. Internal 6-inch partition walls started." },
  { stage: 3, ago: 21, hour: 10, by: "supervisor", photos: 1, note: "Walls at 2.1 m on the north and east sides. Scaffolding up." },
  { stage: 3, ago: 18, hour: 11, by: "supervisor", photos: 0, deleted: "Logged twice by mistake", note: "Walls at 2.1 m on the north and east sides. Scaffolding up." },
  { stage: 3, ago: 17, hour: 9, by: "supervisor", photos: 1, where: "none", note: "Blockwork on the south and west walls continued. Phone location was off this morning." },
  { stage: 3, ago: 13, hour: 10, by: "supervisor", photos: 1, note: "All walls at 2.7 m (lintel level). Rain stopped work at 2 pm." },
  { key: "close3", stage: 3, ago: 9, hour: 15, by: "manager", photos: 2, note: "Ground floor blockwork complete and plumb-checked on all corners." },
  { stage: 4, ago: 6, hour: 9, by: "supervisor", photos: 1, note: "Formwork for lintels and the first-floor slab started. Props spaced at 1 m." },
  { key: "edited", stage: 4, ago: 3, hour: 10, by: "supervisor", photos: 1, receivedAfterHours: 4,
    editedFrom: "Lintel reinforcement fixed on the north and east walls.",
    note: "Lintel reinforcement fixed on the north, east and west walls. South wall tomorrow." },
  { stage: 4, ago: 1, hour: 11, by: "supervisor", photos: 1, note: "Slab reinforcement (12 mm at 150 mm both ways) being fixed. Concrete booked for the casting date agreed with the engineer." },
];

// Which entry's photos close each signed-off stage, and the stage plan.
const PLANNED_DAYS = [7, 14, 10, 21, 14, 14, 21, 21, 14, 28, 14];

// ---- Write it -----------------------------------------------------------------------

// Nobody can sign in with this; each demo login is set up with "Forgot password".
const unusable = await hashPassword(randomBytes(32).toString("base64url"));
const person = (name: string, email: string, ago: number) =>
  prisma.user.create({ data: { name, email, passwordHash: unusable, emailVerifiedAt: at(ago, 9), createdAt: at(ago, 9) } });

const owner = await person("Folake Adebayo", `owner@${NOWHERE}`, 75);
const manager = await person("Tunde Bakare", managerEmail, 75);
const supervisor = await person("Emeka Obi", `supervisor@${NOWHERE}`, 74);
const client = await person("Adaeze Nwosu", clientEmail, 73);
const client2 = await person("Kola Nwosu", `client2@${NOWHERE}`, 73);
const author = { manager, supervisor };

const org = await prisma.organization.create({
  data: {
    name: FIRM,
    createdAt: at(75, 9),
    members: {
      create: [
        { userId: owner.id, role: "OWNER", createdAt: at(75, 9) },
        { userId: manager.id, role: "MANAGER", createdAt: at(75, 9) },
        { userId: supervisor.id, role: "SUPERVISOR", createdAt: at(74, 9) },
      ],
    },
    // The Firm plan, so the demo shows PDF reports and the Monday email. Deleted with the firm.
    subscription: { create: { plan: "FIRM", paidUntil: null, note: "Demo firm" } },
  },
});

const project = await prisma.project.create({
  data: {
    orgId: org.id,
    createdById: manager.id,
    name: "Palm Grove Terraces, Unit B4",
    address: "Plot 14, Palm Grove Estate, Lekki, Lagos (demo)",
    siteLatitude: SITE.lat,
    siteLongitude: SITE.lng,
    siteRadiusM: SITE.radiusM,
    createdAt: at(74, 10),
    members: {
      create: [
        { userId: manager.id, role: "MANAGER", createdAt: at(74, 10) },
        { userId: supervisor.id, role: "SUPERVISOR", createdAt: at(74, 10) },
        { userId: client.id, role: "CLIENT", createdAt: at(73, 12) },
        // Can't receive mail, so no weekly email.
        { userId: client2.id, role: "CLIENT", weeklyEmail: false, createdAt: at(73, 12) },
      ],
    },
    stages: {
      create: DEFAULT_STAGES.map((name, i) => ({ name, position: i + 1, plannedDays: PLANNED_DAYS[i] ?? null, createdAt: at(74, 10) })),
    },
  },
  include: { stages: { orderBy: { position: "asc" } } },
});
const stageId = (i: number) => project.stages[i]!.id;

let seq = 0;
const photoIdsOf = new Map<string, string[]>();
const entryIdOf = new Map<string, string>();
const nextPhoto = STAGE_FOLDERS.map(() => 0);
let uploaded = 0;

for (const [n, e] of ENTRIES.entries()) {
  const id = randomUUID();
  const recordedAt = at(e.ago, e.hour, (n * 7) % 50);
  const createdAt = new Date(recordedAt.getTime() + (e.receivedAfterHours ?? 0) * 3_600_000 + 40_000);
  const where = e.where === "yard" ? SUPPLIER_YARD : e.where === "none" ? { latitude: null, longitude: null, accuracyM: null } : onSite(n);
  const by = author[e.by];
  await prisma.entry.create({
    data: {
      id,
      projectId: project.id,
      authorId: by.id,
      date: day(e.ago),
      note: e.editedFrom ?? e.note,
      ...where,
      recordedAt,
      stageId: stageId(e.stage),
      seq: ++seq,
      createdAt,
      ...(e.deleted ? { deletedAt: new Date(createdAt.getTime() + 2 * 3_600_000), deletedById: manager.id } : {}),
    },
  });
  if (e.editedFrom) {
    await prisma.entryVersion.create({
      data: { entryId: id, version: 1, date: day(e.ago), note: e.editedFrom, stageId: stageId(e.stage), replacedById: by.id, replacedAt: new Date(createdAt.getTime() + 3 * 3_600_000) },
    });
    await prisma.entry.update({ where: { id }, data: { note: e.note, version: 2, seq: ++seq } });
  }
  const ids: string[] = [];
  const pool = photosByStage[Math.min(e.stage, STAGE_FOLDERS.length - 1)]!;
  const folder = Math.min(e.stage, STAGE_FOLDERS.length - 1);
  for (let k = 0; k < e.photos && nextPhoto[folder]! < pool.length; k++) {
    const data = preparePhoto(pool[nextPhoto[folder]!++]!);
    const photoId = randomUUID();
    const sha256 = createHash("sha256").update(data).digest("hex");
    await storage.put(photoId, data, "image/jpeg");
    await prisma.photo.create({ data: { id: photoId, entryId: id, contentType: "image/jpeg", sizeBytes: data.length, sha256, createdAt: new Date(createdAt.getTime() + 20_000) } });
    ids.push(photoId);
    uploaded++;
  }
  if (e.key) {
    photoIdsOf.set(e.key, ids);
    entryIdOf.set(e.key, id);
  }
}
await prisma.project.update({ where: { id: project.id }, data: { changeSeq: seq } });

// Sign-offs, a reopening, and approvals.
async function signOff(stage: number, ago: number, hour: number, closing: string, note: string) {
  const photoIds = photoIdsOf.get(closing) ?? [];
  if (photoIds.length === 0) throw new Error(`No photos for the ${DEFAULT_STAGES[stage]} sign-off: add some to ${STAGE_FOLDERS[Math.min(stage, 4)]}/`);
  const when = at(ago, hour);
  await prisma.stage.update({ where: { id: stageId(stage) }, data: { completedAt: when, completedById: manager.id, completionNote: note } });
  await prisma.stageClosingPhoto.deleteMany({ where: { stageId: stageId(stage) } });
  await prisma.stageClosingPhoto.createMany({ data: photoIds.map((photoId) => ({ stageId: stageId(stage), photoId })) });
  await prisma.stageEvent.create({ data: { stageId: stageId(stage), kind: "COMPLETED", byId: manager.id, note, at: when } });
  return when;
}
const approve = (stage: number, signOffAt: Date, ago: number, hour: number) =>
  prisma.stageApproval.create({ data: { stageId: stageId(stage), userId: client.id, signOffAt, at: at(ago, hour) } });

await approve(0, await signOff(0, 66, 16, "close0", "Setting out checked against the survey plan by the engineer."), 65, 19);
await approve(1, await signOff(1, 52, 15, "close1", "Footings inspected and approved by the structural engineer."), 51, 20);
const firstDpc = await signOff(2, 41, 16, "close2a", "DPC and oversite concrete done.");
await approve(2, firstDpc, 40, 18);
await prisma.stage.update({ where: { id: stageId(2) }, data: { completedAt: null, completedById: null, completionNote: "" } });
await prisma.stageEvent.create({
  data: { stageId: stageId(2), kind: "REOPENED", byId: manager.id, at: at(39, 11), note: "The engineer asked for the DPC membrane laps to be 150 mm, not 100 mm. Redoing them before we build on it." },
});
await approve(2, await signOff(2, 36, 15, "close2b", "Laps redone at 150 mm and checked by the engineer."), 35, 21);
// Blockwork is signed off but not yet approved: the client can approve it live in a demo.
await signOff(3, 9, 16, "close3", "All walls plumb and at lintel level. Checked by the site engineer.");

// Client questions: one answered and resolved, one answered and still open, one new.
const yard = entryIdOf.get("yard")!;
const q1 = await prisma.clientQuery.create({
  data: {
    projectId: project.id, entryId: yard, authorId: client.id, createdAt: at(26, 20), lastActivity: at(25, 9), resolvedAt: at(25, 12), resolvedById: client.id,
    body: "This entry says it was logged 2.4 km from the site. Was this work done somewhere else?",
  },
});
await prisma.clientQueryReply.createMany({
  data: [
    { queryId: q1.id, authorId: manager.id, createdAt: at(25, 8), body: "That was me at the block supplier's yard in Ajah, checking the blocks before they were loaded. They reached the site the next morning: see the entry of the day after." },
    { queryId: q1.id, authorId: client.id, createdAt: at(25, 9), body: "Thank you, that makes sense." },
  ],
});
const q2 = await prisma.clientQuery.create({
  data: { projectId: project.id, stageId: stageId(4), authorId: client.id, createdAt: at(2, 19), lastActivity: at(1, 8), body: "Will the first-floor slab be cast before the Christmas break?" },
});
await prisma.clientQueryReply.create({
  data: { queryId: q2.id, authorId: manager.id, createdAt: at(1, 8), body: "Yes. The engineer checks the reinforcement this week and we cast the next day, weather permitting. We'll log the pour with photos." },
});
await prisma.clientQuery.create({
  data: { projectId: project.id, authorId: client2.id, createdAt: at(1, 18), lastActivity: at(1, 18), body: "Can we visit the site on Saturday morning to see the blockwork?" },
});

rmSync(work, { recursive: true, force: true });
console.log(`Created "${project.name}" for ${FIRM}: ${ENTRIES.length} entries (1 deleted), ${uploaded} photos, 4 stages signed off.`);
console.log(`Sign in as the manager (${managerEmail}) and the client (${clientEmail}) after setting each password with "Forgot password".`);
await prisma.$disconnect();
