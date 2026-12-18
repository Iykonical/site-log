import { createHash, randomInt } from "node:crypto";
import type { OrgRole } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { HttpError } from "./http-error.ts";

// Creating a firm and joining one with an invite code: from the Account screen, and as
// the last step of signing up (see signin.ts).

// 12 letters and digits without look-alikes (0/O, 1/I/L): about 59 bits, easy to read
// out over the phone, and invite lookups are rate-limited.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const newInviteCode = () => Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const prettyCode = (code: string) => code.match(/.{4}/g)!.join("-");
export const normalizeCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const hashInviteCode = (code: string) => createHash("sha256").update(`firm-invite:${code}`).digest("base64url");

export type FirmJson = { id: string; name: string; role: OrgRole };

const badCode = () => new HttpError(410, "That code doesn't work. It may have expired or been used. Ask for a new one.");
const alreadyInFirm = (name: string) =>
  new HttpError(409, `You're already on the staff of ${name}. Leave it first to join or create another firm.`);

export async function myFirm(userId: string) {
  return prisma.orgMember.findFirst({ where: { userId }, include: { org: { select: { id: true, name: true } } } });
}

// A usable invite for this code, without using it up.
export async function findInvite(input: string) {
  const code = normalizeCode(input);
  if (code.length !== 12) throw badCode();
  const invite = await prisma.orgInvite.findUnique({ where: { tokenHash: hashInviteCode(code) }, include: { org: true } });
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) throw badCode();
  return invite;
}

export async function createFirm(userId: string, name: string): Promise<FirmJson> {
  const existing = await myFirm(userId);
  if (existing) throw alreadyInFirm(existing.org.name);
  const firm = await prisma.organization.create({ data: { name, members: { create: { userId, role: "OWNER" } } } });
  return { id: firm.id, name: firm.name, role: "OWNER" };
}

export async function joinFirm(userId: string, input: string): Promise<FirmJson> {
  const invite = await findInvite(input);
  const existing = await myFirm(userId);
  if (existing) throw alreadyInFirm(existing.org.name);
  await prisma
    .$transaction(async (tx) => {
      // Of two people using the same code at once, only one gets it.
      const claimed = await tx.orgInvite.updateMany({
        where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date(), usedById: userId },
      });
      if (claimed.count === 0) throw badCode();
      await tx.orgMember.create({ data: { orgId: invite.orgId, userId, role: invite.role } });
    })
    .catch((err: unknown) => {
      if ((err as { code?: string })?.code === "P2002") throw alreadyInFirm(invite.org.name);
      throw err;
    });
  return { id: invite.org.id, name: invite.org.name, role: invite.role };
}
