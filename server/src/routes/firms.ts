import { createHash, randomInt } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { OrgRole } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { requireManager } from "../lib/access.ts";
import { HttpError } from "../lib/http-error.ts";
import { idParam } from "../lib/ids.ts";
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

// 12 letters and digits without look-alikes (0/O, 1/I/L): about 59 bits, easy to read
// out over the phone, and invite lookups are rate-limited.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const pretty = (code: string) => code.match(/.{4}/g)!.join("-");
const normalize = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, "");
const hashCode = (code: string) => createHash("sha256").update(`firm-invite:${code}`).digest("base64url");

const notFound = () => new HttpError(404, "Firm not found");
const alreadyInFirm = (name: string) =>
  new HttpError(409, `You're already on the staff of ${name}. Leave it first to join or create another firm.`);

async function myFirm(userId: string) {
  return prisma.orgMember.findFirst({ where: { userId }, include: { org: { select: { id: true, name: true } } } });
}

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
  const user = currentUser(req);
  const { name } = parse(nameSchema, req.body);
  const existing = await myFirm(user.id);
  if (existing) throw alreadyInFirm(existing.org.name);
  const firm = await prisma.organization.create({
    data: { name, members: { create: { userId: user.id, role: "OWNER" } } },
  });
  res.status(201).json({ firm: { id: firm.id, name: firm.name, role: "OWNER" } });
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
  const code = newCode();
  const invite = await prisma.orgInvite.create({
    data: {
      orgId: firmId,
      role,
      tokenHash: hashCode(code),
      createdById: user.id,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
    },
  });
  res.status(201).json({ invite: { id: invite.id, role, code: pretty(code), expiresAt: invite.expiresAt } });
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
  const user = currentUser(req);
  const code = normalize(parse(joinSchema, req.body).code);
  const bad = () => new HttpError(410, "That code doesn't work. It may have expired or been used. Ask for a new one.");
  if (code.length !== 12) throw bad();
  const invite = await prisma.orgInvite.findUnique({ where: { tokenHash: hashCode(code) }, include: { org: true } });
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) throw bad();
  const existing = await myFirm(user.id);
  if (existing) throw alreadyInFirm(existing.org.name);

  await prisma
    .$transaction(async (tx) => {
      // Of two people using the same code at once, only one gets it.
      const claimed = await tx.orgInvite.updateMany({
        where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date(), usedById: user.id },
      });
      if (claimed.count === 0) throw bad();
      await tx.orgMember.create({ data: { orgId: invite.orgId, userId: user.id, role: invite.role } });
    })
    .catch((err: unknown) => {
      if ((err as { code?: string })?.code === "P2002") throw alreadyInFirm(invite.org.name);
      throw err;
    });
  res.json({ firm: { id: invite.org.id, name: invite.org.name, role: invite.role } });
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
  // Only a project that's in no firm moves: checked in the update itself.
  const moved = await prisma.project.updateMany({ where: { id: projectId, orgId: null }, data: { orgId: firmId } });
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
  await prisma.orgMember.update({ where: { orgId_userId: { orgId: firmId, userId: targetId } }, data: { role } });
  // A new admin signs in again, this time with the emailed code.
  if (role === "ADMIN" && target.role !== "ADMIN") await signOutEverywhere(targetId);
  res.json({ staff: { id: targetId, role } });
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
