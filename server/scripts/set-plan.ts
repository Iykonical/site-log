// Sets a firm's or a person's plan, once their invoice is paid. Site Log staff only:
// it writes straight to the database named by DATABASE_URL.
//
//   npx tsx scripts/set-plan.ts --firm "Giant Designs" --plan FIRM --months 1
//   npx tsx scripts/set-plan.ts --user someone@example.com --plan SOLO --until 2027-06-30
//   npx tsx scripts/set-plan.ts --firm <firm id> --plan ENTERPRISE --months 12 --sites 15 --note "Invoice 0007"
//   npx tsx scripts/set-plan.ts --firm "Giant Designs"            (shows the plan, changes nothing)
//   npx tsx scripts/set-plan.ts --requests                        (lists the last 20 plan requests)
//
// Against the live database: npx tsx --env-file=.env.production scripts/set-plan.ts ...
// --months counts from the current paid-until date if it's still in the future, so an
// early renewal isn't lost. FREE removes the paid plan (nothing is deleted).
import { parseArgs } from "node:util";
import type { Plan } from "../generated/prisma/client.ts";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import { PLANS, activeSiteCount, planOf, type Account } from "../src/lib/plans.ts";

const { values: args } = parseArgs({
  options: {
    firm: { type: "string" },
    user: { type: "string" },
    plan: { type: "string" },
    months: { type: "string" },
    until: { type: "string" },
    sites: { type: "string" },
    note: { type: "string" },
    requests: { type: "boolean" },
  },
});

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "no end date");
if (env.NODE_ENV === "production") console.log("Writing to the PRODUCTION database.");

if (args.requests) {
  const requests = await prisma.planRequest.findMany({
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { org: { select: { name: true } }, user: { select: { name: true, email: true } } },
  });
  for (const r of requests) {
    console.log(`${r.createdAt.toISOString().slice(0, 16)}  ${PLANS[r.plan].name.padEnd(10)} ${r.org?.name ?? "(own account)"} · ${r.user.name} <${r.user.email}>${r.message ? `\n    "${r.message}"` : ""}`);
  }
  if (requests.length === 0) console.log("No plan requests yet.");
  process.exit(0);
}

if (Boolean(args.firm) === Boolean(args.user)) fail("Give --firm <name or id> or --user <email>.");

let account: Account;
let label: string;
if (args.firm) {
  const isId = /^[0-9a-f-]{36}$/i.test(args.firm);
  const firms = await prisma.organization.findMany({
    where: isId ? { id: args.firm } : { name: { equals: args.firm, mode: "insensitive" } },
    select: { id: true, name: true },
  });
  if (firms.length === 0) fail(`No firm called "${args.firm}".`);
  if (firms.length > 1) fail(`${firms.length} firms are called "${args.firm}". Use the id: ${firms.map((f) => f.id).join(", ")}`);
  account = { orgId: firms[0]!.id };
  label = firms[0]!.name;
} else {
  const user = await prisma.user.findUnique({ where: { email: args.user!.toLowerCase() }, select: { id: true, name: true } });
  if (!user) fail(`No user with the email ${args.user}.`);
  account = { userId: user!.id };
  label = `${user!.name} (own account)`;
}

const show = async () => {
  const state = await planOf(account);
  const sites = await activeSiteCount(account);
  console.log(
    `${label}: ${state.limits.name}${state.plan === "FREE" ? "" : `, paid until ${day(state.paidUntil)}`}${state.lapsed ? " (paid plan has lapsed)" : ""}; ` +
      `${sites} active site${sites === 1 ? "" : "s"} of ${state.limits.sites ?? "unlimited"}.`,
  );
};

if (!args.plan) {
  await show();
  process.exit(0);
}

const plan = args.plan.toUpperCase() as Plan;
if (!(plan in PLANS)) fail(`--plan must be one of ${Object.keys(PLANS).join(", ")}.`);
const where = account.orgId ? { orgId: account.orgId } : { userId: account.userId };

if (plan === "FREE") {
  await prisma.subscription.deleteMany({ where });
  console.log("Paid plan removed.");
  await show();
  process.exit(0);
}

if (args.months && args.until) fail("Give --months or --until, not both.");
if (!args.months && !args.until) fail("Give --months <n> or --until <YYYY-MM-DD> for the end of the paid period.");
let paidUntil: Date;
if (args.until) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.until)) fail("--until must look like 2027-06-30.");
  // Paid through the end of that day, Lagos time (UTC+1).
  paidUntil = new Date(`${args.until}T23:00:00Z`);
} else {
  const months = Number(args.months);
  if (!Number.isInteger(months) || months < 1 || months > 36) fail("--months must be a whole number from 1 to 36.");
  const existing = await prisma.subscription.findUnique({ where });
  const from = existing?.paidUntil && existing.paidUntil > new Date() ? existing.paidUntil : new Date();
  paidUntil = new Date(from);
  paidUntil.setUTCMonth(paidUntil.getUTCMonth() + months);
}
let siteLimit: number | null = null;
if (args.sites) {
  siteLimit = Number(args.sites);
  if (!Number.isInteger(siteLimit) || siteLimit < 1) fail("--sites must be a whole number above 0.");
}
if (siteLimit !== null && plan !== "ENTERPRISE") fail("--sites is only for Enterprise deals.");

const data = { plan, paidUntil, siteLimit, ...(args.note !== undefined && { note: args.note }) };
await prisma.subscription.upsert({ where, create: { ...where, ...data }, update: data });
console.log(`Set ${label} to ${PLANS[plan].name}, paid until ${day(paidUntil)}.`);
await show();
await prisma.$disconnect();
