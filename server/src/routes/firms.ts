import { Router } from "express";
import { z } from "zod";
import type { OrgRole } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { requireManager } from "../lib/access.ts";
import { checkPassword } from "../lib/auth.ts";
import { notify } from "../lib/notify.ts";
import { createFirm, hashInviteCode, joinFirm, myFirm, newInviteCode, prettyCode } from "../lib/firm-setup.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
import { ACTIVE_DAYS, assertCanAddFirmStaff, assertCanAddSite, assertCanHaveAdmins, planOf } from "../lib/plans.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// Firms (organizations): a building firm, its staff, and the codes that invite staff.
// Owners and admins manage every project of the firm (see access.ts) and need a code
// by email at each sign-in (see signin.ts).
export const firmsRouter = Router();
firmsRouter.use(requireAuth);

const INVITE_DAYS = 7;
const staffRole = z.enum(["ADMIN", "MANAGER", "SUPERVISOR"]);
const nameSchema = z.object({ name: z.string().trim().min(2).max(120) });
const roleSchema = z.object({ role: staffRole });
const joinSchema = z.object({ code: z.string().max(40) });
const ownerSchema = z.object({ userId: z.uuid(), password: z.string().min(1).max(72) });

const notFound = () => new HttpError(404, "Firm not found");

// The caller's role in the firm; only owners and admins get past this.
async function requireFirmAdmin(firmId: string, userId: string): Promise<OrgRole> {
  const me = await prisma.orgMember.findUnique({ where: { orgId_userId: { orgId: firmId, userId } } });
  if (!me) throw notFound();
  if (me.role !== "OWNER" && me.role !== "ADMIN") throw new HttpError(403, "Only the firm's owner and admins can do that");
  return me.role;
}

// Only the owner makes, changes or removes admins.
function checkCanManage(myRole: OrgRole, targetRole: OrgRole, newRole?: OrgRole) {
  if (targetRole === "OWNER") throw new HttpError(403, "The owner's role can't be changed or removed");
  if (myRole !== "OWNER" && (targetRole === "ADMIN" || newRole === "ADMIN")) {
    throw new HttpError(403, "Only the owner can add, change or remove admins");
  }
}

// Signs the user out everywhere, so their next sign-in asks for the emailed code.
const signOutEverywhere = (userId: string) =>
  prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });

firmsRouter.get("/mine", async (req, res) => {
  const m = await myFirm(currentUser(req).id);
  res.json({ firm: m ? { id: m.org.id, name: m.org.name, role: m.role } : null });
});

// Creates a firm with the caller as its owner. One firm per person for now.
firmsRouter.post("/", async (req, res) => {
  const { name } = parse(nameSchema, req.body);
  res.status(201).json({ firm: await createFirm(currentUser(req).id, name) });
});
firmsRouter.patch("/:firmId", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  await requireFirmAdmin(firmId, user.id);
  const { name } = parse(nameSchema, req.body);
  const firm = await prisma.organization.update({ where: { id: firmId }, data: { name } });
  res.json({ firm: { id: firm.id, name: firm.name } });
});

// Staff, open invites, and the firm's projects with who is on each.
firmsRouter.get("/:firmId/staff", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  await requireFirmAdmin(firmId, user.id);
  const [members, invites, projects] = await Promise.all([
    prisma.orgMember.findMany({
      where: { orgId: firmId },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.orgInvite.findMany({
      where: { orgId: firmId, usedAt: null, expiresAt: { gt: new Date() } },
      include: { createdBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.project.findMany({
      where: { orgId: firmId },
      select: { id: true, name: true, members: { where: { role: { not: "CLIENT" } }, select: { userId: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  res.json({
    staff: members.map((m) => ({
      ...m.user,
      role: m.role,
      joinedAt: m.createdAt,
      projects: projects.filter((p) => p.members.some((pm) => pm.userId === m.userId)).map((p) => ({ id: p.id, name: p.name })),
    })),
    invites: invites.map((i) => ({ id: i.id, role: i.role, expiresAt: i.expiresAt, createdBy: i.createdBy.name })),
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
  });
});

// A one-time code for a new staff member. Shown once; only its hash is stored.
firmsRouter.post("/:firmId/invites", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  const myRole = await requireFirmAdmin(firmId, user.id);
  const { role } = parse(roleSchema, req.body);
  if (role === "ADMIN" && myRole !== "OWNER") throw new HttpError(403, "Only the owner can add, change or remove admins");
  if (role === "ADMIN") await assertCanHaveAdmins(firmId);
  await assertCanAddFirmStaff(firmId);
  const code = newInviteCode();
  const invite = await prisma.orgInvite.create({
    data: {
      orgId: firmId,
      role,
      tokenHash: hashInviteCode(code),
      createdById: user.id,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
    },
  });
  res.status(201).json({ invite: { id: invite.id, role, code: prettyCode(code), expiresAt: invite.expiresAt } });
});

firmsRouter.delete("/:firmId/invites/:inviteId", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  const inviteId = idParam(req.params.inviteId, "Invite");
  await requireFirmAdmin(firmId, user.id);
  await prisma.orgInvite.deleteMany({ where: { id: inviteId, orgId: firmId, usedAt: null } });
  res.status(204).end();
});

// Joins the firm the code belongs to, with the role it was made for.
firmsRouter.post("/join", async (req, res) => {
  const { code } = parse(joinSchema, req.body);
  res.json({ firm: await joinFirm(currentUser(req).id, code) });
});

// Moves a project made outside the firm into it. The caller must manage the project and
// be on the firm's staff as owner, admin or manager. From then on the firm's owner and
// admins manage it too; its team and clients stay as they are. There is no moving out.
firmsRouter.post("/:firmId/projects/:projectId", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  const projectId = idParam(req.params.projectId, "Project");
  const me = await prisma.orgMember.findUnique({ where: { orgId_userId: { orgId: firmId, userId: user.id } } });
  if (!me) throw notFound();
  if (me.role === "SUPERVISOR") throw new HttpError(403, "Only the firm's owner, admins and managers can move projects into it");
  await requireManager(projectId, user.id);
  // Only a project that's in no firm moves: checked in the update itself. A site still in
  // use counts as a new active site for the firm's plan.
  const since = new Date(Date.now() - ACTIVE_DAYS * 86_400_000);
  const moved = await prisma.$transaction(async (tx) => {
    const active = await tx.project.count({
      where: { id: projectId, OR: [{ createdAt: { gte: since } }, { entries: { some: { createdAt: { gte: since } } } }] },
    });
    if (active > 0) await assertCanAddSite({ orgId: firmId }, tx);
    return tx.project.updateMany({ where: { id: projectId, orgId: null }, data: { orgId: firmId } });
  });
  if (moved.count === 0) throw new HttpError(409, "This project already belongs to a firm");
  res.json({ project: { id: projectId, firmId } });
});

firmsRouter.patch("/:firmId/staff/:userId", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  const targetId = idParam(req.params.userId, "Staff member");
  const myRole = await requireFirmAdmin(firmId, user.id);
  const { role } = parse(roleSchema, req.body);
  const target = await prisma.orgMember.findUnique({ where: { orgId_userId: { orgId: firmId, userId: targetId } } });
  if (!target) throw new HttpError(404, "Staff member not found");
  checkCanManage(myRole, target.role, role);
  if (role === "ADMIN" && target.role !== "ADMIN") await assertCanHaveAdmins(firmId);
  await prisma.orgMember.update({ where: { orgId_userId: { orgId: firmId, userId: targetId } }, data: { role } });
  // A new admin signs in again, this time with the emailed code.
  if (role === "ADMIN" && target.role !== "ADMIN") await signOutEverywhere(targetId);
  res.json({ staff: { id: targetId, role } });
});

// The owner hands the firm to someone on its staff, with their password. The new owner
// signs in again with an emailed code; the old one stays on as an admin (a manager on a
// plan without admins). Needed before an owner can delete their account.
firmsRouter.post("/:firmId/owner", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  const { userId: targetId, password } = parse(ownerSchema, req.body);
  const myRole = await requireFirmAdmin(firmId, user.id);
  if (myRole !== "OWNER") throw new HttpError(403, "Only the owner can hand the firm to someone else");
  if (targetId === user.id) throw new HttpError(400, "You already own this firm");
  const me = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  // 403, not 401: a wrong password isn't an ended session, so the app and web page
  // must not sign the person out over it.
  if (!(await checkPassword(password, me.passwordHash))) throw new HttpError(403, "Incorrect password");

  const { limits } = await planOf({ orgId: firmId });
  const myNewRole: OrgRole = limits.admins ? "ADMIN" : "MANAGER";
  const firm = await prisma.$transaction(async (tx) => {
    // Under a lock on the firm, so two hand-overs at once can't leave two owners.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${firmId}::uuid FOR UPDATE`;
    const target = await tx.orgMember.findUnique({
      where: { orgId_userId: { orgId: firmId, userId: targetId } },
      include: { user: { select: { name: true, email: true } }, org: { select: { name: true } } },
    });
    if (!target) throw new HttpError(404, "Staff member not found");
    const still = await tx.orgMember.findUnique({ where: { orgId_userId: { orgId: firmId, userId: user.id } } });
    if (still?.role !== "OWNER") throw new HttpError(403, "Only the owner can hand the firm to someone else");
    await tx.orgMember.update({ where: { orgId_userId: { orgId: firmId, userId: user.id } }, data: { role: myNewRole } });
    await tx.orgMember.update({ where: { orgId_userId: { orgId: firmId, userId: targetId } }, data: { role: "OWNER" } });
    return target;
  });
  // Owners need the emailed code at sign-in: the new one signs in again with it.
  await signOutEverywhere(targetId);
  await notify([firm.user], {
    subject: `Site Log: you now own ${firm.org.name}`,
    lines: [`${user.name} made you the owner of ${firm.org.name} on Site Log. You can now add and remove admins and staff, and change the firm's plan.`],
    action: "Sign in to the Site Log app again: you'll be asked for a code sent to this address.",
  });
  res.json({ owner: { id: targetId }, myRole: myNewRole });
});

// Removes someone from the staff and from every project of the firm. Anyone but the
// owner can also leave.
firmsRouter.delete("/:firmId/staff/:userId", async (req, res) => {
  const user = currentUser(req);
  const firmId = idParam(req.params.firmId, "Firm");
  const targetId = idParam(req.params.userId, "Staff member");
  const target = await prisma.orgMember.findUnique({ where: { orgId_userId: { orgId: firmId, userId: targetId } } });
  if (targetId === user.id) {
    if (!target) throw notFound();
    if (target.role === "OWNER") throw new HttpError(403, "The owner can't leave the firm");
  } else {
    const myRole = await requireFirmAdmin(firmId, user.id);
    if (!target) throw new HttpError(404, "Staff member not found");
    checkCanManage(myRole, target.role);
  }
  const [, removed] = await prisma.$transaction([
    prisma.orgMember.delete({ where: { orgId_userId: { orgId: firmId, userId: targetId } } }),
    prisma.projectMember.deleteMany({ where: { userId: targetId, project: { orgId: firmId } } }),
  ]);
  res.json({ removedFromProjects: removed.count });
});
