import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import { sendWeeklyEmails } from "../src/lib/weekly.ts";
import {
  addClient,
  addMember,
  createEntry,
  createProject,
  givePlan,
  inviteClient,
  resetDb,
  signUp,
  testMailer,
  type TestUser,
} from "./helpers.ts";

// Plans: Free, Solo, Firm and Enterprise. Limits stop new sites, staff, clients and
// reports; they never stop entries syncing or hide what's already there.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const free = (name: string) => signUp(name, undefined, { plan: null });
const DAY = 86_400_000;

// Makes a site look idle: created, and last logged, more than 30 days ago.
async function makeIdle(projectId: string) {
  const old = new Date(Date.now() - 31 * DAY);
  await prisma.project.update({ where: { id: projectId }, data: { createdAt: old } });
  await prisma.entry.updateMany({ where: { projectId }, data: { createdAt: old } });
}

async function createFirm(owner: TestUser, name = "Giant Designs") {
  const res = await owner.post("/api/firms").send({ name });
  expect(res.status).toBe(201);
  return res.body.firm.id as string;
}

const expectPlanLimit = (res: { status: number; body: { code?: string; reason?: string } }, reason: string) => {
  expect(res.status).toBe(402);
  expect(res.body.code).toBe("plan_limit");
  expect(res.body.reason).toBe(reason);
};

describe("active sites", () => {
  it("Free allows one active site; an idle site stops counting", async () => {
    const ada = await free("Ada");
    const first = await createProject(ada, "Site A");
    const res = await ada.post("/api/projects").send({ name: "Site B" });
    expectPlanLimit(res, "sites");
    expect(res.body.error).toMatch(/Free plan includes 1 active site/);

    await createEntry(ada, first);
    await makeIdle(first);
    expect((await ada.post("/api/projects").send({ name: "Site B" })).status).toBe(201);
  });

  it("an entry in the last 30 days keeps a site active", async () => {
    const ada = await free("Ada");
    const site = await createProject(ada);
    await makeIdle(site);
    await createEntry(ada, site); // reaches the server now
    expectPlanLimit(await ada.post("/api/projects").send({ name: "Second" }), "sites");
  });

  it("Solo allows two, and an agreed Enterprise limit is kept", async () => {
    const ada = await signUp("Ada", undefined, { plan: "SOLO" });
    await createProject(ada, "One");
    await createProject(ada, "Two");
    expectPlanLimit(await ada.post("/api/projects").send({ name: "Three" }), "sites");

    await givePlan({ userId: ada.user.id }, "ENTERPRISE", 3);
    expect((await ada.post("/api/projects").send({ name: "Three" })).status).toBe(201);
    expectPlanLimit(await ada.post("/api/projects").send({ name: "Four" }), "sites");
  });

  it("two sites created at once can't both get under the limit", async () => {
    const ada = await free("Ada");
    const results = await Promise.all([
      ada.post("/api/projects").send({ name: "A" }),
      ada.post("/api/projects").send({ name: "B" }),
      ada.post("/api/projects").send({ name: "C" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 402, 402]);
  });

  it("a firm's sites count against the firm's plan, not its staff's own plans", async () => {
    const ada = await signUp("Ada"); // her own plan is unlimited
    await createFirm(ada); // the firm starts on Free
    await createProject(ada, "Firm site");
    expectPlanLimit(await ada.post("/api/projects").send({ name: "Second firm site" }), "sites");
  });

  it("moving a site in use into a firm counts as a new site for the firm", async () => {
    const ada = await free("Ada");
    const own = await createProject(ada, "Her own site");
    const firmId = await createFirm(ada);
    await givePlan({ orgId: firmId }, "SOLO");
    await createProject(ada, "Firm one");
    await createProject(ada, "Firm two");
    expectPlanLimit(await ada.post(`/api/firms/${firmId}/projects/${own}`), "sites");

    await makeIdle(own); // a finished site moves in freely
    expect((await ada.post(`/api/firms/${firmId}/projects/${own}`)).status).toBe(200);
  });
});

describe("a lapsed plan", () => {
  it("falls back to Free but never stops entries syncing or hides sites", async () => {
    const ada = await signUp("Ada", undefined, { plan: "FIRM" });
    const a = await createProject(ada, "A");
    const b = await createProject(ada, "B");
    await prisma.subscription.update({ where: { userId: ada.user.id }, data: { paidUntil: new Date(Date.now() - DAY) } });

    // Both sites still take entries (a phone may be syncing a day's work).
    await createEntry(ada, a);
    await createEntry(ada, b);
    expect((await ada.get("/api/projects")).body.projects).toHaveLength(2);
    // But no new site, and the plan says it lapsed.
    expectPlanLimit(await ada.post("/api/projects").send({ name: "C" }), "sites");
    const plan = (await ada.get("/api/plan")).body;
    expect(plan.plan).toBe("FREE");
    expect(plan.lapsed).toBe(true);
    expect(plan.usage.activeSites).toBe(2);
  });
});

describe("people", () => {
  it("Free allows two people working on a site", async () => {
    const ada = await free("Ada");
    const project = await createProject(ada);
    await addMember(ada, project, await signUp("Bola"));
    const res = await ada.post(`/api/projects/${project}/members`).send({ email: (await signUp("Chi")).user.email });
    expectPlanLimit(res, "staff");
  });

  it("Free allows one client per site, and re-inviting the same person is fine", async () => {
    const ada = await free("Ada");
    const project = await createProject(ada);
    await inviteClient(ada, project, "Chidi");
    await inviteClient(ada, project, "Chidi"); // a new code for the same person
    expectPlanLimit(await ada.post(`/api/projects/${project}/invites`).send({ name: "Dayo", email: "dayo@client.test" }), "clients");

    await givePlan({ userId: ada.user.id }, "SOLO");
    expect((await ada.post(`/api/projects/${project}/invites`).send({ name: "Dayo", email: "dayo@client.test" })).status).toBe(201);
  });

  it("a Free firm has two staff, counting unused codes, and admins need the Firm plan", async () => {
    const ada = await free("Ada");
    const firmId = await createFirm(ada);
    expectPlanLimit(await ada.post(`/api/firms/${firmId}/invites`).send({ role: "ADMIN" }), "admins");
    expect((await ada.post(`/api/firms/${firmId}/invites`).send({ role: "MANAGER" })).status).toBe(201);
    expectPlanLimit(await ada.post(`/api/firms/${firmId}/invites`).send({ role: "SUPERVISOR" }), "staff");

    await givePlan({ orgId: firmId }, "FIRM");
    expect((await ada.post(`/api/firms/${firmId}/invites`).send({ role: "ADMIN" })).status).toBe(201);
  });

  it("an existing staff member can't be made an admin below the Firm plan", async () => {
    const ada = await free("Ada");
    const firmId = await createFirm(ada);
    await givePlan({ orgId: firmId }, "SOLO");
    const code = (await ada.post(`/api/firms/${firmId}/invites`).send({ role: "MANAGER" })).body.invite.code;
    const bola = await signUp("Bola");
    expect((await bola.post("/api/firms/join").send({ code })).status).toBe(200);
    expectPlanLimit(await ada.patch(`/api/firms/${firmId}/staff/${bola.user.id}`).send({ role: "ADMIN" }), "admins");
  });
});

describe("reports and the Monday email", () => {
  it("PDF reports come with the paid plans", async () => {
    const ada = await free("Ada");
    const project = await createProject(ada);
    const url = `/api/projects/${project}/report?from=2026-12-01&to=2026-12-31`;
    expectPlanLimit(await ada.get(url), "reports");
    await givePlan({ userId: ada.user.id }, "SOLO");
    const res = await ada.get(url);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
  });

  it("goes only to clients of sites on a paid plan", async () => {
    const ada = await free("Ada");
    const paid = await signUp("Bisi", undefined, { plan: "SOLO" });
    const freeSite = await createProject(ada, "Free site");
    const paidSite = await createProject(paid, "Paid site");
    await addClient(ada, freeSite, "Chi");
    await addClient(paid, paidSite, "Dayo");
    await createEntry(ada, freeSite, { date: "2026-12-08", recordedAt: "2026-12-08T09:00:00+01:00" });
    await createEntry(paid, paidSite, { date: "2026-12-08", recordedAt: "2026-12-08T09:00:00+01:00" });

    testMailer.sent.length = 0;
    const result = await sendWeeklyEmails(new Date("2026-12-14T06:00:00Z"), testMailer);
    expect(result.sent).toBe(1);
    expect(testMailer.sent.map((m) => m.to)).toEqual(["dayo@client.test"]);
  });
});

describe("the plan screen and upgrade requests", () => {
  it("shows the plan, usage and the plans on offer", async () => {
    const ada = await free("Ada");
    await createProject(ada);
    const res = await ada.get("/api/plan");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      owner: { kind: "personal" },
      canChange: true,
      plan: "FREE",
      usage: { activeSites: 1, staff: null },
      limits: { sites: 1, reports: false },
    });
    expect(res.body.plans.map((p: { id: string }) => p.id)).toEqual(["FREE", "SOLO", "FIRM", "ENTERPRISE"]);
  });

  it("owners request a plan once a day; the request is emailed; staff can't request", async () => {
    const previous = env.SALES_EMAIL;
    env.SALES_EMAIL = "sales@sitelog.test";
    try {
      const ada = await free("Ada");
      const firmId = await createFirm(ada);
      const code = (await ada.post(`/api/firms/${firmId}/invites`).send({ role: "MANAGER" })).body.invite.code;
      const bola = await signUp("Bola");
      await bola.post("/api/firms/join").send({ code });

      const plan = (await bola.get("/api/plan")).body;
      expect(plan.owner).toMatchObject({ kind: "firm", name: "Giant Designs", role: "MANAGER" });
      expect(plan.canChange).toBe(false);
      expect((await bola.post("/api/plan/requests").send({ plan: "FIRM" })).status).toBe(403);

      testMailer.sent.length = 0;
      const res = await ada.post("/api/plan/requests").send({ plan: "FIRM", message: "We run 4 sites." });
      expect(res.status).toBe(201);
      const toSales = testMailer.sent.find((m) => m.to === "sales@sitelog.test");
      expect(toSales?.subject).toBe("Plan request: Firm for Giant Designs");
      expect(toSales?.text).toContain("We run 4 sites.");
      expect(testMailer.sent.some((m) => m.to === ada.user.email && m.subject.includes("Firm plan"))).toBe(true);

      expect((await ada.post("/api/plan/requests").send({ plan: "SOLO" })).status).toBe(409);
      expect((await ada.get("/api/plan")).body.lastRequest.plan).toBe("FIRM");
      expect((await ada.post("/api/plan/requests").send({ plan: "FREE" })).status).toBe(400);
    } finally {
      env.SALES_EMAIL = previous;
    }
  });
});
