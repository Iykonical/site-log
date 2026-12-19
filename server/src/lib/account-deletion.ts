import { randomUUID } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { hashPassword } from "./auth.ts";
import { HttpError } from "./http-error.ts";
import { getMailer } from "./mailer.ts";
import { storage } from "./storage.ts";

// Deleting an account removes the person, not the record. A site log is worth something
// because nobody can quietly change it, and other people rely on it: the entries someone
// logged, the stages they signed off, a client's approvals and questions. So:
//
// - Erased: their email, name and password, every sign-in, code and phone registered for
//   notifications, their plan and plan
//   requests, the record of weekly emails sent to them, their place on every project
//   and firm, and the projects (with photos) and firm that only they were on.
// - Kept: what they did on projects that carry on. Their row stays with its details
//   replaced, so those records show "Former team member" or "Former client".
// - Blocked until sorted out: owning a firm that has other staff (hand it over first),
//   and being the only manager of a project outside a firm that other people are on.

export const FORMER_TEAM_MEMBER = "Former team member";
export const FORMER_CLIENT = "Former client";

type Db = Prisma.TransactionClient | typeof prisma;
type Named = { id: string; name: string };

export type DeletionPlan = {
  // Why it can't go ahead yet, each with what to do about it. Empty when it can.
  blockers: string[];
  // Deleted with their entries and photos: nobody else is on them.
  deleteProjects: Named[];
  // Left: the project carries on and keeps what they did.
  leaveProjects: Named[];
  // A firm they own alone, deleted with them.
  deleteFirm: Named | null;
  // A firm they're on the staff of, left.
  leaveFirm: Named | null;
};

export async function planDeletion(userId: string, db: Db = prisma): Promise<DeletionPlan> {
  const plan: DeletionPlan = { blockers: [], deleteProjects: [], leaveProjects: [], deleteFirm: null, leaveFirm: null };

  const firms = await db.orgMember.findMany({ where: { userId }, select: { role: true, org: { select: { id: true, name: true } } } });
  const firmsGoing = new Set<string>();
  for (const { role, org } of firms) {
    if (role !== "OWNER") {
      plan.leaveFirm = org;
      continue;
    }
    const staff = await db.orgMember.count({ where: { orgId: org.id, userId: { not: userId } } });
    if (staff > 0) {
      plan.blockers.push(
        `You own ${org.name}, which has ${staff === 1 ? "1 other person" : `${staff} other people`} on its staff. Make one of them the owner first (Firm › Staff).`,
      );
      continue;
    }
    // A firm of one: it goes too, with its projects, unless someone else follows one.
    const projects = await db.project.findMany({
      where: { orgId: org.id },
      select: { id: true, name: true, members: { where: { userId: { not: userId } }, select: { userId: true }, take: 1 } },
    });
    const followed = projects.filter((p) => p.members.length > 0);
    for (const p of followed) {
      plan.blockers.push(`Other people are still on ${p.name}. Remove them from its team, or delete the project, first.`);
    }
    if (followed.length === 0) {
      plan.deleteFirm = org;
      plan.deleteProjects.push(...projects.map(({ id, name }) => ({ id, name })));
      firmsGoing.add(org.id);
    }
  }

  const memberships = await db.projectMember.findMany({
    where: { userId },
    select: { role: true, project: { select: { id: true, name: true, orgId: true } } },
    orderBy: { project: { name: "asc" } },
  });
  for (const { role, project } of memberships) {
    const named = { id: project.id, name: project.name };
    if (project.orgId) {
      // A firm's project stays with the firm, unless the firm is going too.
      if (!firmsGoing.has(project.orgId)) plan.leaveProjects.push(named);
      continue;
    }
    const others = await db.projectMember.findMany({ where: { projectId: project.id, userId: { not: userId } }, select: { role: true } });
    if (others.length === 0) plan.deleteProjects.push(named);
    else if (role === "MANAGER" && !others.some((o) => o.role === "MANAGER")) {
      plan.blockers.push(
        `You're the only manager of ${project.name}, and other people are on it. Make one of them a manager, or remove them, first.`,
      );
    } else plan.leaveProjects.push(named);
  }
  return plan;
}

// Whether anything they did reads as the building team's work rather than a client's.
async function wasTeam(userId: string, tx: Db): Promise<boolean> {
  const [staff, firm, entries, events] = await Promise.all([
    tx.projectMember.count({ where: { userId, role: { not: "CLIENT" } } }),
    tx.orgMember.count({ where: { userId } }),
    tx.entry.count({ where: { authorId: userId } }),
    tx.stageEvent.count({ where: { byId: userId } }),
  ]);
  return staff + firm + entries + events > 0;
}

// Deletes the account. The caller has already checked the password and the emailed code.
export async function deleteAccount(userId: string): Promise<void> {
  // An unusable password: nobody knows it, and the email it went with is gone anyway.
  const passwordHash = await hashPassword(randomUUID());
  const { email, name, photos } = await prisma.$transaction(async (tx) => {
    // One deletion at a time per person, and nobody joins their projects meanwhile.
    const [me] = await tx.$queryRaw<{ email: string; name: string; deletedAt: Date | null }[]>`
      SELECT email, name, "deletedAt" FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    if (!me || me.deletedAt) throw new HttpError(404, "This account has already been deleted");

    const plan = await planDeletion(userId, tx);
    if (plan.blockers.length > 0) throw new HttpError(409, plan.blockers[0]!, { blockers: plan.blockers });

    const placeholder = (await wasTeam(userId, tx)) ? FORMER_TEAM_MEMBER : FORMER_CLIENT;
    const goingIds = plan.deleteProjects.map((p) => p.id);
    const photos = await tx.photo.findMany({ where: { entry: { projectId: { in: goingIds } } }, select: { id: true } });

    // Only projects that still have nobody else on them: someone added a moment ago
    // keeps the project, and the deletion stops so the person can look again.
    const deleted = await tx.project.deleteMany({ where: { id: { in: goingIds }, members: { every: { userId } } } });
    if (deleted.count !== goingIds.length) {
      throw new HttpError(409, "Someone joined one of your projects just now. Look at the list again before deleting your account.");
    }
    if (plan.deleteFirm) await tx.organization.delete({ where: { id: plan.deleteFirm.id } });

    // Projects that carry on outside a firm count against their creator's plan: hand
    // those to the longest-serving manager left, so they don't count against nobody.
    const kept = await tx.project.findMany({ where: { createdById: userId, orgId: null }, select: { id: true } });
    for (const { id } of kept) {
      const next = await tx.projectMember.findFirst({
        where: { projectId: id, role: "MANAGER", userId: { not: userId } },
        orderBy: { createdAt: "asc" },
        select: { userId: true },
      });
      await tx.project.update({ where: { id }, data: { createdById: next?.userId ?? null } });
    }

    await tx.projectMember.deleteMany({ where: { userId } });
    await tx.orgMember.deleteMany({ where: { userId } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.pushToken.deleteMany({ where: { userId } });
    await tx.authChallenge.deleteMany({ where: { userId } });
    await tx.weeklyEmail.deleteMany({ where: { userId } });
    await tx.subscription.deleteMany({ where: { userId } });
    await tx.planRequest.deleteMany({ where: { requestedBy: userId } });
    await tx.user.update({
      where: { id: userId },
      data: {
        // Unique and undeliverable (.invalid is reserved), so the real address is free
        // to sign up again.
        email: `deleted-${userId}@deleted.invalid`,
        name: placeholder,
        passwordHash,
        emailVerifiedAt: null,
        twoFactorEnabled: false,
        deletedAt: new Date(),
      },
    });
    return { email: me.email, name: me.name, photos };
  });

  // Files go after the rows: a leftover file is harmless, a row pointing at no file is not.
  await Promise.all(photos.map((p) => storage.delete(p.id).catch((err) => console.error("photo cleanup", err))));
  await sendGoodbye(email, name);
}

// The last email to the address: so the person knows it happened, and can tell us if it
// wasn't them. Best-effort: the account is already gone.
async function sendGoodbye(to: string, name: string) {
  const mailer = getMailer();
  if (!mailer) return;
  const text = `Hi ${name},\n\nYour Site Log account has been deleted. You can't sign in with it any more, and this email address can be used to make a new account.\n\nEntries, sign-offs, approvals and questions you made on projects that carry on stay on their record, shown as "${FORMER_TEAM_MEMBER}" or "${FORMER_CLIENT}" instead of your name.\n\nIf you didn't do this, reply to this email.`;
  const html = `<div style="font-family:system-ui,sans-serif;color:#1C2430;max-width:520px">
<p style="color:#E07B00;font-weight:700">Site Log</p>
${text
  .split("\n\n")
  .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`)
  .join("\n")}</div>`;
  try {
    await mailer.send({ to, subject: "Site Log: your account has been deleted", text, html, idempotencyKey: `goodbye-${randomUUID()}` });
  } catch (err) {
    console.error("goodbye email failed", err);
  }
}
