import type { Prisma } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { HttpError } from "./http-error.ts";

export type Role = "MANAGER" | "SUPERVISOR" | "CLIENT";

// Returns the user's role in the project. Non-members get the same 404 as a
// project that doesn't exist, so ids can't be probed.
// A firm's owner and admins manage every project of the firm, team or not.
export async function requireMember(projectId: string, userId: string): Promise<Role> {
  const [member, firmAdmin] = await Promise.all([
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } }),
    isFirmAdminOf(projectId, userId),
  ]);
  if (firmAdmin) return "MANAGER";
  if (!member) throw new HttpError(404, "Project not found");
  return member.role;
}

export async function isFirmAdminOf(projectId: string, userId: string): Promise<boolean> {
  const found = await prisma.orgMember.findFirst({
    where: { userId, role: { in: ["OWNER", "ADMIN"] }, org: { projects: { some: { id: projectId } } } },
    select: { orgId: true },
  });
  return found !== null;
}

export async function requireManager(projectId: string, userId: string): Promise<void> {
  const role = await requireMember(projectId, userId);
  if (role !== "MANAGER") throw new HttpError(403, "Only project managers can do that");
}

const readOnly = () => new HttpError(403, "Clients can view this project but not change it");

// Managers and supervisors log entries; clients only read.
export function requireCanLog(role: Role): void {
  if (role === "CLIENT") throw readOnly();
}

// Supervisors edit their own entries; managers can edit any entry in the project.
export function requireCanEdit(role: Role, authorId: string, userId: string): void {
  if (role === "CLIENT") throw readOnly();
  if (role !== "MANAGER" && authorId !== userId) {
    throw new HttpError(403, "You can only change your own entries");
  }
}

// Locks the project row until the transaction ends and returns the next change number.
// Every change to a project's entries goes through this, so changes are numbered in
// the order they commit and the change feed can't skip one.
export async function nextChangeSeq(tx: Prisma.TransactionClient, projectId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ changeSeq: number }[]>`
    UPDATE "Project" SET "changeSeq" = "changeSeq" + 1
    WHERE id = ${projectId}::uuid
    RETURNING "changeSeq"`;
  if (!rows[0]) throw new HttpError(404, "Project not found");
  return rows[0].changeSeq;
}
