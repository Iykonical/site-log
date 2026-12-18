import { createHash } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { env } from "../env.ts";
import { checkPassword, DUMMY_HASH, hashPassword } from "./auth.ts";
import { newInviteCode, normalizeCode, prettyCode } from "./firm-setup.ts";
import { HttpError } from "./http-error.ts";
import { getMailer } from "./mailer.ts";
import { esc, portalUrl } from "./notify.ts";

// Client invites. A manager enters the client's name and email; the server emails the
// client a one-time code (and a web link carrying it). Nothing is handed to the manager
// to forward, so invites only ever travel by email. The code works only for the email
// it was sent to, which is also why using it confirms that address.

export const INVITE_DAYS = 7;
const hashCode = (code: string) => createHash("sha256").update(`client-invite:${code}`).digest("base64url");

const badCode = () =>
  new HttpError(410, "That code doesn't work. It may have expired, been used, or been replaced by a newer one. Ask your builder to send a new invite.");

export type InviteJson = { id: string; name: string; email: string; expiresAt: Date; createdAt: Date; invitedBy: string };

// Pending invites of a project, for its managers. Never includes the code.
export async function pendingInvites(projectId: string): Promise<InviteJson[]> {
  const invites = await prisma.invite.findMany({
    where: { projectId, usedAt: null, expiresAt: { gt: new Date() }, email: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, email: true, expiresAt: true, createdAt: true, createdBy: { select: { name: true } } },
  });
  return invites.map((i) => ({ ...i, name: i.name ?? "", email: i.email!, invitedBy: i.createdBy.name }));
}

export async function createClientInvite(
  manager: { id: string; name: string },
  projectId: string,
  client: { name: string; email: string },
): Promise<InviteJson> {
  const onProject = await prisma.projectMember.findFirst({ where: { projectId, user: { email: client.email } } });
  if (onProject) throw new HttpError(409, `${client.email} is already on this project.`);

  const project = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { name: true, org: { select: { name: true } } },
  });
  const code = newInviteCode();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
  // A new invite to the same person replaces any earlier one, so only the newest code works.
  const [, invite] = await prisma.$transaction([
    prisma.invite.deleteMany({ where: { projectId, email: client.email, usedAt: null } }),
    prisma.invite.create({
      data: { tokenHash: hashCode(code), projectId, role: "CLIENT", createdById: manager.id, expiresAt, ...client },
    }),
  ]);

  try {
    await sendInviteEmail(client, code, { project: project.name, builder: project.org?.name ?? manager.name, expiresAt });
  } catch (err) {
    // No email went out, so the invite would be a dead end: take it back.
    await prisma.invite.delete({ where: { id: invite.id } }).catch(() => {});
    if (err instanceof HttpError) throw err;
    console.error("client invite email failed", err);
    throw new HttpError(502, "The invite email couldn't be sent. Check the address and try again.");
  }
  return { id: invite.id, name: client.name, email: client.email, expiresAt, createdAt: invite.createdAt, invitedBy: manager.name };
}

async function sendInviteEmail(
  to: { name: string; email: string },
  code: string,
  about: { project: string; builder: string; expiresAt: Date },
) {
  const pretty = prettyCode(code);
  // The code goes after "#": browsers don't send that part to servers or in Referer headers.
  const link = `${portalUrl()}#code=${pretty}`;
  const until = about.expiresAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const subject = `${about.builder} invited you to follow ${about.project} on Site Log`;
  const text = [
    `Hi ${to.name},`,
    "",
    `${about.builder} invited you to follow the building of ${about.project} on Site Log: every photo, note and stage sign-off, with where and when it was logged. You can ask questions and approve finished stages there too.`,
    "",
    `Your code: ${pretty}`,
    "",
    "In the Site Log app: choose \"I'm a client\" and enter the code.",
    `On the web: ${link}`,
    "",
    `The code is for ${to.email} only, works once, and expires on ${until}. If you weren't expecting this, ignore it: nothing happens without the code.`,
  ].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;color:#1C2430;max-width:520px">
<p style="color:#E07B00;font-weight:700">Site Log</p>
<p>Hi ${esc(to.name)},</p>
<p>${esc(about.builder)} invited you to follow the building of <strong>${esc(about.project)}</strong> on Site Log: every photo, note and stage sign-off, with where and when it was logged. You can ask questions and approve finished stages there too.</p>
<p style="margin-bottom:4px">Your code:</p>
<p style="font-size:28px;letter-spacing:3px;font-weight:700;margin:0 0 16px">${esc(pretty)}</p>
<p>In the Site Log app: choose <strong>I'm a client</strong> and enter the code.</p>
<p>On the web: <a href="${esc(link)}">open your project</a></p>
<p style="color:#667085;font-size:14px">The code is for ${esc(to.email)} only, works once, and expires on ${esc(until)}. If you weren't expecting this, ignore it: nothing happens without the code.</p></div>`;

  const mailer = getMailer();
  if (!mailer) {
    if (env.NODE_ENV !== "production") {
      console.info(`[dev] CLIENT_INVITE code for ${to.email}: ${pretty}`);
      return;
    }
    throw new HttpError(503, "Email isn't set up on this server, so invites can't be sent");
  }
  await mailer.send({ to: to.email, subject, text, html, idempotencyKey: `client-invite-${hashCode(code).slice(0, 16)}` });
}

// A usable invite for this code, without using it up.
export async function findClientInvite(input: string) {
  const code = normalizeCode(input);
  if (code.length !== 12) throw badCode();
  const invite = await prisma.invite.findUnique({
    where: { tokenHash: hashCode(code) },
    include: {
      project: { select: { id: true, name: true, org: { select: { name: true } } } },
      createdBy: { select: { name: true } },
    },
  });
  if (!invite || !invite.email || invite.usedAt || invite.expiresAt < new Date()) throw badCode();
  return { ...invite, email: invite.email };
}

// What the client sees after entering the code, before signing in or up.
export async function describeInvite(input: string) {
  const invite = await findClientInvite(input);
  const account = await prisma.user.findUnique({ where: { email: invite.email }, select: { id: true } });
  return {
    projectName: invite.project.name,
    builder: invite.project.org?.name ?? invite.createdBy.name,
    invitedBy: invite.createdBy.name,
    name: invite.name ?? "",
    email: invite.email,
    expiresAt: invite.expiresAt,
    // The code was sent to this address, so its holder may know whether it has an account.
    hasAccount: account !== null,
  };
}

// Uses up the invite and adds the user to the project as a client. Someone already on
// the project (say, a supervisor) keeps their role.
async function claim(tx: Prisma.TransactionClient, inviteId: string, projectId: string, userId: string) {
  const claimed = await tx.invite.updateMany({
    where: { id: inviteId, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date(), usedById: userId },
  });
  if (claimed.count === 0) throw badCode();
  await tx.projectMember.upsert({
    where: { projectId_userId: { projectId, userId } },
    create: { projectId, userId, role: "CLIENT" },
    update: {},
  });
}

// Signed out: the code plus a password. An existing account (the invite's email) signs
// in with its password; otherwise a new account is made with the name given. Either
// way the email counts as confirmed: the code could only have been read there.
export async function acceptClientInvite(input: { code: string; password: string; name?: string }) {
  const invite = await findClientInvite(input.code);
  const existing = await prisma.user.findUnique({ where: { email: invite.email } });

  if (existing) {
    const ok = await checkPassword(input.password, existing.passwordHash);
    if (!ok) throw new HttpError(401, "Incorrect password for this account");
    await prisma.$transaction(async (tx) => {
      await claim(tx, invite.id, invite.projectId, existing.id);
      if (!existing.emailVerifiedAt) await tx.user.update({ where: { id: existing.id }, data: { emailVerifiedAt: new Date() } });
    });
    return { userId: existing.id, projectId: invite.projectId };
  }

  // Same work as a password check, so the answer's timing doesn't differ.
  await checkPassword(input.password, DUMMY_HASH);
  const name = input.name?.trim() || invite.name?.trim();
  if (!name) throw new HttpError(400, "Enter your name");
  if (input.password.length < 8) throw new HttpError(400, "Choose a password of at least 8 characters");
  const passwordHash = await hashPassword(input.password);
  const userId = await prisma
    .$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name, email: invite.email, passwordHash, emailVerifiedAt: new Date() },
        select: { id: true },
      });
      await claim(tx, invite.id, invite.projectId, user.id);
      return user.id;
    })
    .catch((err: unknown) => {
      // The same email signed up between the check and the insert: they sign in instead.
      if ((err as { code?: string })?.code === "P2002") throw new HttpError(409, "An account with this email now exists. Enter its password.");
      throw err;
    });
  return { userId, projectId: invite.projectId };
}

// Signed in: adds the project to the user's account, if the code was sent to their email.
export async function redeemClientInvite(user: { id: string; email: string }, code: string) {
  const invite = await findClientInvite(code);
  if (invite.email !== user.email) {
    throw new HttpError(403, `This code was sent to a different email. Sign in with that account to use it.`);
  }
  await prisma.$transaction(async (tx) => claim(tx, invite.id, invite.projectId, user.id));
  return { projectId: invite.projectId, projectName: invite.project.name };
}
