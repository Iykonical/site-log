import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { requireManager, requireMember } from "../lib/access.ts";
import { createClientInvite, pendingInvites } from "../lib/client-invites.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { defaultStagesData, stagesFor } from "../lib/stages.ts";
import { defaultMaterialsData, materialsFor } from "../lib/materials.ts";
import { storage } from "../lib/storage.ts";
import { publicUserSelect } from "../lib/users.ts";
import { assertCanAddClient, assertCanAddProjectStaff, assertCanAddSite } from "../lib/plans.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

const role = z.enum(["MANAGER", "SUPERVISOR", "CLIENT"]);
const projectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().max(300).optional(),
});
// Set by a manager standing on site; null clears it.
const siteSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusM: z.number().int().min(25).max(5_000),
  })
  .nullable();
const updateSchema = projectSchema.partial().extend({ site: siteSchema.optional() });

type SiteColumns = { siteLatitude: number | null; siteLongitude: number | null; siteRadiusM: number | null };
const siteJson = (p: SiteColumns) =>
  p.siteLatitude === null || p.siteLongitude === null || p.siteRadiusM === null
    ? null
    : { latitude: p.siteLatitude, longitude: p.siteLongitude, radiusM: p.siteRadiusM };
// Staff are added directly. Clients join only through an emailed invite, so every
// client has seen the invite and chosen to follow the project.
const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  role: z.enum(["MANAGER", "SUPERVISOR"], "clients are invited with Add client, which emails them").default("SUPERVISOR"),
});
const changeRoleSchema = z.object({ role });

// Projects the user is on, plus every project of a firm they own or administer.
projectsRouter.get("/", async (req, res) => {
  const user = currentUser(req);
  const projects = await prisma.project.findMany({
    where: {
      OR: [
        { members: { some: { userId: user.id } } },
        { org: { members: { some: { userId: user.id, role: { in: ["OWNER", "ADMIN"] } } } } },
      ],
    },
    include: {
      _count: { select: { entries: { where: { deletedAt: null } } } },
      members: { where: { userId: user.id }, select: { role: true } },
      org: { select: { name: true, members: { where: { userId: user.id }, select: { role: true } } } },
      entries: { where: { deletedAt: null }, orderBy: { recordedAt: "desc" }, take: 1, select: { recordedAt: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const ids = projects.map((p) => p.id);
  const [stages, materials] = await Promise.all([stagesFor(ids), materialsFor(ids)]);
  // The newest photo of each project, for its card.
  const covers = ids.length
    ? await prisma.$queryRaw<{ projectId: string; photoId: string }[]>`
        SELECT DISTINCT ON (e."projectId") e."projectId", p.id AS "photoId"
        FROM "Photo" p JOIN "Entry" e ON e.id = p."entryId"
        WHERE e."projectId" = ANY(${ids}::uuid[]) AND e."deletedAt" IS NULL
        ORDER BY e."projectId", e."recordedAt" DESC, p."createdAt" DESC`
    : [];
  const coverOf = new Map(covers.map((c) => [c.projectId, c.photoId]));
  res.json({
    projects: projects.map((project) => {
      const firmRole = project.org?.members[0]?.role;
      return {
        id: project.id,
        name: project.name,
        address: project.address,
        site: siteJson(project),
        role: firmRole === "OWNER" || firmRole === "ADMIN" ? "MANAGER" : project.members[0]!.role,
        firm: project.org?.name ?? null,
        entryCount: project._count.entries,
        lastEntryAt: project.entries[0]?.recordedAt ?? null,
        coverPhotoId: coverOf.get(project.id) ?? null,
        stages: stages.get(project.id)!,
        materials: materials.get(project.id)!,
      };
    }),
  });
});

projectsRouter.post("/", async (req, res) => {
  const user = currentUser(req);
  const data = parse(projectSchema, req.body);
  // Staff who run projects create them in their firm; supervisors and people with no
  // firm get a project of their own.
  const firm = await prisma.orgMember.findFirst({
    where: { userId: user.id, role: { in: ["OWNER", "ADMIN", "MANAGER"] } },
    select: { orgId: true, org: { select: { name: true } } },
  });
  const project = await prisma.$transaction(async (tx) => {
    await assertCanAddSite(firm ? { orgId: firm.orgId } : { userId: user.id }, tx);
    return tx.project.create({
      data: {
        ...data,
        orgId: firm?.orgId ?? null,
        createdById: user.id,
        members: { create: { userId: user.id, role: "MANAGER" } },
        stages: { create: defaultStagesData() },
        materials: { create: defaultMaterialsData() },
      },
    });
  });
  const stages = (await stagesFor([project.id])).get(project.id)!;
  res.status(201).json({
    project: {
      id: project.id,
      name: project.name,
      address: project.address,
      site: null,
      role: "MANAGER",
      firm: firm?.org.name ?? null,
      stages,
      materials: (await materialsFor([project.id])).get(project.id)!,
    },
  });
});

projectsRouter.get("/:projectId", async (req, res) => {
  const user = currentUser(req);
  const projectId = idParam(req.params.projectId, "Project");
  const myRole = await requireMember(projectId, user.id);
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    include: { members: { include: { user: { select: publicUserSelect } }, orderBy: { createdAt: "asc" } } },
  });
  res.json({
    project: {
      id: project.id,
      name: project.name,
      address: project.address,
      site: siteJson(project),
      role: myRole,
      weeklyEmail: project.members.find((m) => m.userId === user.id)?.weeklyEmail ?? false,
      stages: (await stagesFor([project.id])).get(project.id)!,
      materials: (await materialsFor([project.id])).get(project.id)!,
      // Clients see who works on the project, but not other clients or anyone's email.
      members:
        myRole === "CLIENT"
          ? project.members.filter((m) => m.role !== "CLIENT").map((m) => ({ id: m.user.id, name: m.user.name, role: m.role }))
          : project.members.map((m) => ({ ...m.user, role: m.role })),
    },
  });
});

projectsRouter.patch("/:projectId", async (req, res) => {
  const user = currentUser(req);
  const projectId = idParam(req.params.projectId, "Project");
  await requireManager(projectId, user.id);
  const { site, ...fields } = parse(updateSchema, req.body);
  const data = {
    ...fields,
    ...(site !== undefined && {
      siteLatitude: site?.latitude ?? null,
      siteLongitude: site?.longitude ?? null,
      siteRadiusM: site?.radiusM ?? null,
    }),
  };
  const project = await prisma.project.update({ where: { id: projectId }, data });
  res.json({ project: { id: project.id, name: project.name, address: project.address, site: siteJson(project) } });
});

projectsRouter.delete("/:projectId", async (req, res) => {
  const user = currentUser(req);
  const projectId = idParam(req.params.projectId, "Project");
  await requireManager(projectId, user.id);

  const photos = await prisma.photo.findMany({ where: { entry: { projectId } }, select: { id: true } });
  // A project clients follow is their record of the build: deleting it would take that
  // away without warning. The manager removes the clients first, which is deliberate
  // and visible. One statement, so a client joining at the same moment still blocks it.
  const deleted = await prisma.project.deleteMany({ where: { id: projectId, members: { none: { role: "CLIENT" } } } });
  if (deleted.count === 0) {
    const clients = await prisma.projectMember.count({ where: { projectId, role: "CLIENT" } });
    throw new HttpError(
      409,
      `${clients === 1 ? "A client follows" : `${clients} clients follow`} this project. Remove them from the team before deleting it.`,
    );
  } // entries and photo rows cascade
  // Files go after the rows: a leftover file is harmless, a row pointing at no file is not.
  await Promise.all(photos.map((p) => storage.delete(p.id).catch((err) => console.error("photo cleanup", err))));
  res.status(204).end();
});

projectsRouter.post("/:projectId/members", async (req, res) => {
  const user = currentUser(req);
  const projectId = idParam(req.params.projectId, "Project");
  await requireManager(projectId, user.id);
  const { email, role } = parse(addMemberSchema, req.body);

  const invitee = await prisma.user.findUnique({ where: { email }, select: publicUserSelect });
  if (!invitee) throw new HttpError(404, "No user with that email");
  const existing = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: invitee.id } },
  });
  if (existing) throw new HttpError(409, "Already a member of this project");
  await assertCanAddProjectStaff(projectId);

  await prisma.projectMember.create({ data: { projectId, userId: invitee.id, role } });
  res.status(201).json({ member: { ...invitee, role } });
});

// Role changes and removals keep at least one manager (outside firms), checked under a
// lock on the project row so two managers demoting each other at once can't leave none.
async function withManagerGuard(
  projectId: string,
  targetId: string,
  change: (tx: Prisma.TransactionClient) => Promise<void>,
  demotes: boolean,
) {
  await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ orgId: string | null }[]>`
      SELECT "orgId" FROM "Project" WHERE id = ${projectId}::uuid FOR UPDATE`;
    const target = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: targetId } } });
    if (!target) throw new HttpError(404, "Member not found");
    // A firm's projects always have its owner as a manager, so they never end up with none.
    if (demotes && target.role === "MANAGER" && !locked?.orgId) {
      const managers = await tx.projectMember.count({ where: { projectId, role: "MANAGER" } });
      if (managers === 1) throw new HttpError(400, "A project needs at least one manager");
    }
    await change(tx);
  });
}

projectsRouter.patch("/:projectId/members/:userId", async (req, res) => {
  const user = currentUser(req);
  const projectId = idParam(req.params.projectId, "Project");
  const targetId = idParam(req.params.userId, "Member");
  await requireManager(projectId, user.id);
  const { role } = parse(changeRoleSchema, req.body);

  await withManagerGuard(
    projectId,
    targetId,
    async (tx) => {
      await tx.projectMember.update({ where: { projectId_userId: { projectId, userId: targetId } }, data: { role } });
    },
    role !== "MANAGER",
  );
  res.json({ member: { id: targetId, role } });
});

// Managers remove anyone; anyone can remove themselves (leave the project).
projectsRouter.delete("/:projectId/members/:userId", async (req, res) => {
  const user = currentUser(req);
  const projectId = idParam(req.params.projectId, "Project");
  const targetId = idParam(req.params.userId, "Member");
  const myRole = await requireMember(projectId, user.id);
  if (myRole !== "MANAGER" && targetId !== user.id) {
    throw new HttpError(403, "Only project managers can do that");
  }

  await withManagerGuard(
    projectId,
    targetId,
    async (tx) => {
      await tx.projectMember.delete({ where: { projectId_userId: { projectId, userId: targetId } } });
    },
    true,
  );
  res.status(204).end();
});

// Clients are invited by email only: the manager gives the client's name and email, and
// the server emails them a one-time code. The manager never sees the code.
const inviteSchema = z.object({
  name: z.string().trim().min(1, "enter the client's name").max(80),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});

projectsRouter.post("/:projectId/invites", async (req, res) => {
  const user = currentUser(req);
  const projectId = idParam(req.params.projectId, "Project");
  await requireManager(projectId, user.id);
  const client = parse(inviteSchema, req.body);
  await assertCanAddClient(projectId, client.email);
  const invite = await createClientInvite(user, projectId, client);
  res.status(201).json({ invite, invites: await pendingInvites(projectId) });
});

projectsRouter.get("/:projectId/invites", async (req, res) => {
  const projectId = idParam(req.params.projectId, "Project");
  await requireManager(projectId, currentUser(req).id);
  res.json({ invites: await pendingInvites(projectId) });
});

// Cancels an invite that hasn't been used: its code stops working.
projectsRouter.delete("/:projectId/invites/:inviteId", async (req, res) => {
  const projectId = idParam(req.params.projectId, "Project");
  await requireManager(projectId, currentUser(req).id);
  const inviteId = idParam(req.params.inviteId, "Invite");
  const deleted = await prisma.invite.deleteMany({ where: { id: inviteId, projectId, usedAt: null } });
  if (deleted.count === 0) throw new HttpError(404, "Invite not found");
  res.status(204).end();
});
