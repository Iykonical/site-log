import { randomUUID } from "node:crypto";
import { prisma } from "../db.ts";
import { env } from "../env.ts";
import { getMailer } from "./mailer.ts";
import { pushTo, type PushMessage } from "./push.ts";

// Short emails about activity on a project: a client's query or approval, the builder's
// answer, a stage ready for review. Email is the channel on purpose: everything about a
// build stays on record in Site Log and the inbox, not in messaging apps.
//
// These are best-effort. The action itself (the query, the approval) is already saved,
// so a failed email is logged and never turns the request into an error.

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const portalUrl = () => `${env.PUBLIC_URL}/portal/`;

// The id, when there is one, also sends the notice to their phones as a push.
type Recipient = { id?: string; email: string; name: string };
type Notice = {
  subject: string;
  // Plain paragraphs; each is escaped for the HTML version.
  lines: string[];
  // A quoted message (a query or reply), shown set apart.
  quote?: { who: string; text: string };
  action: string; // what to do next, e.g. "Open the project in the Site Log app to reply."
  // The same notice as a push: short, and where a tap opens the app.
  push?: PushMessage;
};

function render(to: Recipient, n: Notice) {
  const text = [
    `Hi ${to.name},`,
    "",
    ...n.lines,
    ...(n.quote ? ["", `${n.quote.who} wrote:`, n.quote.text] : []),
    "",
    n.action,
    `On the web: ${portalUrl()}`,
  ].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;color:#1C2430;max-width:520px">
<p style="color:#E07B00;font-weight:700">Site Log</p>
<p>Hi ${esc(to.name)},</p>
${n.lines.map((l) => `<p>${esc(l)}</p>`).join("\n")}
${
  n.quote
    ? `<p style="color:#667085;font-size:14px;margin-bottom:4px">${esc(n.quote.who)} wrote:</p>
<blockquote style="margin:0;padding:8px 12px;border-left:3px solid #F28C28;white-space:pre-wrap">${esc(n.quote.text)}</blockquote>`
    : ""
}
<p>${esc(n.action)}</p>
<p style="color:#667085;font-size:14px">On the web: <a href="${esc(portalUrl())}">${esc(portalUrl())}</a></p></div>`;
  return { text, html };
}

export async function notify(recipients: Recipient[], n: Notice): Promise<void> {
  const unique = [...new Map(recipients.map((r) => [r.email, r])).values()];
  if (unique.length === 0) return;
  if (n.push) await pushTo(unique.flatMap((r) => (r.id ? [r.id] : [])), n.push);
  const mailer = getMailer();
  if (!mailer) {
    if (env.NODE_ENV !== "production") console.info(`[dev] email "${n.subject}" to ${unique.map((r) => r.email).join(", ")}`);
    return;
  }
  await Promise.all(
    unique.map(async (to) => {
      try {
        await mailer.send({ to: to.email, subject: n.subject, ...render(to, n), idempotencyKey: `notice-${randomUUID()}` });
      } catch (err) {
        console.error(`notice to ${to.email} failed`, err);
      }
    }),
  );
}

// Who runs a project: its managers, and the owner and admins of its firm.
export async function projectManagers(projectId: string, exceptUserId?: string): Promise<Recipient[]> {
  const [members, project] = await Promise.all([
    prisma.projectMember.findMany({
      where: { projectId, role: "MANAGER" },
      select: { user: { select: { id: true, email: true, name: true } } },
    }),
    prisma.project.findUnique({
      where: { id: projectId },
      select: { org: { select: { members: { where: { role: { in: ["OWNER", "ADMIN"] } }, select: { user: { select: { id: true, email: true, name: true } } } } } } },
    }),
  ]);
  return [...members, ...(project?.org?.members ?? [])].map((m) => m.user).filter((u) => u.id !== exceptUserId);
}

export async function projectClients(projectId: string): Promise<Recipient[]> {
  const members = await prisma.projectMember.findMany({
    where: { projectId, role: "CLIENT" },
    select: { user: { select: { id: true, email: true, name: true } } },
  });
  return members.map((m) => m.user);
}
