import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { env } from "../env.ts";
import { HttpError } from "../lib/http-error.ts";
import { notify } from "../lib/notify.ts";
import { ACTIVE_DAYS, PLAN_ORDER, PLANS, accountOfUser, activeSiteCount, planOf } from "../lib/plans.ts";
import { parse } from "../lib/validate.ts";
import { currentUser, requireAuth } from "../middleware/require-auth.ts";

// The caller's plan (their firm's, or their own when they work alone), what they use of
// it, and requests to change it. Nothing is bought here: Site Log staff answer each
// request by email with an invoice, and set the plan once it's paid.
export const planRouter = Router();
planRouter.use(requireAuth);

const requestSchema = z.object({
  plan: z.enum(["SOLO", "FIRM", "ENTERPRISE"]),
  message: z.string().trim().max(1000).default(""),
});

// Where plan requests go: SALES_EMAIL, else the address Site Log sends from.
const salesInbox = () => env.SALES_EMAIL ?? env.EMAIL_FROM?.match(/<([^>]+)>/)?.[1] ?? env.EMAIL_FROM ?? null;

async function context(userId: string) {
  const { account, firm } = await accountOfUser(userId);
  // In a firm, the owner and admins choose the plan; on your own, you do.
  const canChange = !firm || firm.role === "OWNER" || firm.role === "ADMIN";
  return { account, firm, canChange };
}

planRouter.get("/", async (req, res) => {
  const user = currentUser(req);
  const { account, firm, canChange } = await context(user.id);
  const [state, activeSites, staff, request] = await Promise.all([
    planOf(account),
    activeSiteCount(account),
    account.orgId ? prisma.orgMember.count({ where: { orgId: account.orgId } }) : Promise.resolve(null),
    prisma.planRequest.findFirst({
      where: account.orgId ? { orgId: account.orgId } : { orgId: null, requestedBy: user.id },
      orderBy: { createdAt: "desc" },
      select: { plan: true, createdAt: true },
    }),
  ]);
  res.json({
    owner: firm ? { kind: "firm", name: firm.name, role: firm.role } : { kind: "personal" },
    canChange,
    plan: state.plan,
    paidUntil: state.paidUntil,
    lapsed: state.lapsed,
    limits: state.limits,
    usage: { activeSites, staff },
    activeDays: ACTIVE_DAYS,
    lastRequest: request,
    plans: PLAN_ORDER.map((id) => ({ id, ...PLANS[id] })),
  });
});

planRouter.post("/requests", async (req, res) => {
  const user = currentUser(req);
  const { plan, message } = parse(requestSchema, req.body);
  const { account, firm, canChange } = await context(user.id);
  if (!canChange) throw new HttpError(403, "Only the firm's owner and admins can change its plan");

  const where = account.orgId ? { orgId: account.orgId } : { orgId: null, requestedBy: user.id };
  const recent = await prisma.planRequest.findFirst({
    where: { ...where, createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });
  if (recent) {
    throw new HttpError(409, "We already have a plan request from you today. We'll email you about it within one working day.");
  }
  const saved = await prisma.planRequest.create({
    data: { orgId: account.orgId ?? null, requestedBy: user.id, plan, message },
  });

  const current = await planOf(account);
  const who = firm ? `${user.name} (${firm.role.toLowerCase()} of ${firm.name})` : `${user.name} (working on their own)`;
  const inbox = salesInbox();
  // Both emails are best-effort: the request is saved either way.
  if (inbox) {
    await notify([{ email: inbox, name: "Site Log" }], {
      subject: `Plan request: ${PLANS[plan].name} for ${firm?.name ?? user.name}`,
      lines: [
        `${who} asked to move from ${current.limits.name} to ${PLANS[plan].name}.`,
        `Their email: ${user.email}. Active sites now: ${await activeSiteCount(account)}.`,
        `Request ${saved.id}. Reply with an invoice, then run scripts/set-plan.ts once it's paid.`,
      ],
      ...(message && { quote: { who: user.name, text: message } }),
      action: "Reply to them by email.",
    });
  }
  await notify([{ email: user.email, name: user.name }], {
    subject: `Your request for the Site Log ${PLANS[plan].name} plan`,
    lines: [
      `We've got your request to move ${firm ? firm.name : "your account"} to the ${PLANS[plan].name} plan.`,
      "We'll email you an invoice within one working day. Your plan changes as soon as it's paid; nothing on your sites changes in the meantime.",
    ],
    action: "Questions? Reply to this email.",
  });
  res.status(201).json({ request: { plan: saved.plan, createdAt: saved.createdAt } });
});
