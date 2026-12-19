import type { OrgRole, Plan, Prisma } from "../../generated/prisma/client.ts";
import { prisma } from "../db.ts";
import { HttpError } from "./http-error.ts";

// Plans and their limits. A plan belongs to a firm, or to a person working on their own
// (their projects outside any firm). Limits only stop new things: a new site, staff
// member, client or report. Nothing already there is hidden or deleted, and entries from
// phones always sync, so a lapsed plan never costs anyone a day's log.
//
// Every plan keeps every trust check (camera-only photos, site location, both times,
// visible history), stages, approvals and questions, and the emailed sign-in codes for
// owners and admins: those are what make a Site Log record believable and safe.

export type Limits = {
  name: string;
  priceNgn: number | null; // a month, before VAT; null = agreed per firm
  sites: number | null; // active sites; null = no limit
  staff: number | null; // firm staff, and non-client people on each project
  clientsPerSite: number | null;
  reports: boolean; // PDF reports
  weeklyEmail: boolean; // the Monday summary to clients
  admins: boolean; // the firm admin role
};

export const PLANS: Record<Plan, Limits> = {
  FREE: { name: "Free", priceNgn: 0, sites: 1, staff: 2, clientsPerSite: 1, reports: false, weeklyEmail: false, admins: false },
  SOLO: { name: "Solo", priceNgn: 25_000, sites: 2, staff: null, clientsPerSite: null, reports: true, weeklyEmail: true, admins: false },
  FIRM: { name: "Firm", priceNgn: 75_000, sites: 6, staff: null, clientsPerSite: null, reports: true, weeklyEmail: true, admins: true },
  ENTERPRISE: { name: "Enterprise", priceNgn: null, sites: null, staff: null, clientsPerSite: null, reports: true, weeklyEmail: true, admins: true },
};
export const PLAN_ORDER: Plan[] = ["FREE", "SOLO", "FIRM", "ENTERPRISE"];

// A site counts as active if it was created, or had an entry reach the server, in the
// last 30 days. Finished or paused sites stop counting by themselves.
export const ACTIVE_DAYS = 30;

export type Account = { orgId: string; userId?: undefined } | { userId: string; orgId?: undefined };
type Db = Prisma.TransactionClient | typeof prisma;

export type PlanState = { plan: Plan; limits: Limits; paidUntil: Date | null; lapsed: boolean };

const accountWhere = (a: Account) => (a.orgId ? { orgId: a.orgId } : { userId: a.userId });

export async function planOf(account: Account | null, db: Db = prisma, now = new Date()): Promise<PlanState> {
  const sub = account ? await db.subscription.findUnique({ where: accountWhere(account) }) : null;
  const current = sub && (sub.paidUntil === null || sub.paidUntil > now);
  const plan: Plan = current ? sub.plan : "FREE";
  const limits = { ...PLANS[plan] };
  if (current && sub.siteLimit !== null) limits.sites = sub.siteLimit;
  return { plan, limits, paidUntil: current ? sub.paidUntil : null, lapsed: Boolean(sub && !current && sub.plan !== "FREE") };
}

// Whose plan a project counts against: its firm's, or else the person who made it.
export async function accountOfProject(projectId: string, db: Db = prisma): Promise<Account | null> {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { orgId: true, createdById: true } });
  if (!p) throw new HttpError(404, "Project not found");
  if (p.orgId) return { orgId: p.orgId };
  return p.createdById ? { userId: p.createdById } : null;
}

export const planOfProject = async (projectId: string, db: Db = prisma) => planOf(await accountOfProject(projectId, db), db);

// The account a user sees and pays through: their firm if they're on one, else their own.
export async function accountOfUser(userId: string, db: Db = prisma) {
  const m = await db.orgMember.findFirst({ where: { userId }, select: { orgId: true, role: true, org: { select: { name: true } } } });
  if (m) return { account: { orgId: m.orgId } as Account, firm: { name: m.org.name, role: m.role as OrgRole } };
  return { account: { userId } as Account, firm: null };
}

const projectsOf = (a: Account) => (a.orgId ? { orgId: a.orgId } : { orgId: null, createdById: a.userId });

export async function activeSiteCount(account: Account, db: Db = prisma, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - ACTIVE_DAYS * 86_400_000);
  return db.project.count({
    where: { ...projectsOf(account), OR: [{ createdAt: { gte: since } }, { entries: { some: { createdAt: { gte: since } } } }] },
  });
}

// The error the app and web page turn into a "Go Premium" prompt.
export class PlanLimitError extends HttpError {
  constructor(message: string, plan: Plan, reason: string) {
    super(402, message, { code: "plan_limit", plan, reason });
  }
}

const upgradeHint = (plan: Plan) =>
  plan === "FREE" ? "Go Premium to add more." : "Move to a bigger plan to add more.";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Before a new site: under a per-account lock, so two sites made at once can't both
// squeeze under the limit. Pass the transaction the project is created in.
export async function assertCanAddSite(account: Account, tx: Prisma.TransactionClient): Promise<void> {
  const key = account.orgId ?? account.userId;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sites:${key}`}))`;
  const { plan, limits } = await planOf(account, tx);
  if (limits.sites === null) return;
  const active = await activeSiteCount(account, tx);
  if (active >= limits.sites) {
    throw new PlanLimitError(
      `The ${limits.name} plan includes ${plural(limits.sites, "active site")}, and you have ${active}. ` +
        `A site stops counting 30 days after its last entry. ${upgradeHint(plan)}`,
      plan,
      "sites",
    );
  }
}

// Firm staff, counting invite codes not yet used.
export async function assertCanAddFirmStaff(orgId: string): Promise<void> {
  const { plan, limits } = await planOf({ orgId });
  if (limits.staff === null) return;
  const [members, invites] = await Promise.all([
    prisma.orgMember.count({ where: { orgId } }),
    prisma.orgInvite.count({ where: { orgId, usedAt: null, expiresAt: { gt: new Date() } } }),
  ]);
  if (members + invites >= limits.staff) {
    throw new PlanLimitError(
      `The ${limits.name} plan includes ${plural(limits.staff, "staff member")}, counting unused invite codes. ${upgradeHint(plan)}`,
      plan,
      "staff",
    );
  }
}

// Non-client people on one project.
export async function assertCanAddProjectStaff(projectId: string): Promise<void> {
  const { plan, limits } = await planOfProject(projectId);
  if (limits.staff === null) return;
  const staff = await prisma.projectMember.count({ where: { projectId, role: { not: "CLIENT" } } });
  if (staff >= limits.staff) {
    throw new PlanLimitError(
      `The ${limits.name} plan includes ${plural(limits.staff, "person")} working on each site. ${upgradeHint(plan)}`,
      plan,
      "staff",
    );
  }
}

// Clients on one project, counting invites not yet used (a new invite to the same
// address replaces the old one, so that address isn't counted twice).
export async function assertCanAddClient(projectId: string, email: string): Promise<void> {
  const { plan, limits } = await planOfProject(projectId);
  if (limits.clientsPerSite === null) return;
  const [clients, invites] = await Promise.all([
    prisma.projectMember.count({ where: { projectId, role: "CLIENT" } }),
    prisma.invite.count({ where: { projectId, usedAt: null, expiresAt: { gt: new Date() }, email: { not: email } } }),
  ]);
  if (clients + invites >= limits.clientsPerSite) {
    throw new PlanLimitError(
      `The ${limits.name} plan includes ${plural(limits.clientsPerSite, "client")} on each site, counting invites not yet used. ${upgradeHint(plan)}`,
      plan,
      "clients",
    );
  }
}

export async function assertCanHaveAdmins(orgId: string): Promise<void> {
  const { plan, limits } = await planOf({ orgId });
  if (!limits.admins) {
    throw new PlanLimitError(`Admins come with the Firm plan. On the ${limits.name} plan, the owner runs the firm.`, plan, "admins");
  }
}

export async function assertCanMakeReports(projectId: string): Promise<void> {
  const { plan, limits } = await planOfProject(projectId);
  if (!limits.reports) {
    throw new PlanLimitError("PDF reports come with the Solo, Firm and Enterprise plans. Go Premium to get them.", plan, "reports");
  }
}

// Projects whose plan includes the Monday client email, out of the ones given.
export async function projectsWithWeeklyEmail(projectIds: string[], now = new Date()): Promise<Set<string>> {
  const projects = await prisma.project.findMany({
    where: { id: { in: projectIds } },
    select: { id: true, orgId: true, createdById: true },
  });
  const plans = new Map<string, boolean>();
  const allowed = new Set<string>();
  for (const p of projects) {
    const account: Account | null = p.orgId ? { orgId: p.orgId } : p.createdById ? { userId: p.createdById } : null;
    const key = account ? (account.orgId ?? account.userId) : "";
    if (!plans.has(key)) plans.set(key, (await planOf(account, prisma, now)).limits.weeklyEmail);
    if (plans.get(key)) allowed.add(p.id);
  }
  return allowed;
}
