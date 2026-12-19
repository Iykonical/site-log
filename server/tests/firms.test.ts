import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { addMember, app, createProject, lastCode, resetDb, signUp, testMailer, type TestUser, givePlan } from "./helpers.ts";

// Firms: an owner, staff invited by code, firm-wide access for owners and admins,
// and sign-in codes required for them.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function createFirm(owner: TestUser, name = "Giant Designs") {
  const res = await owner.post("/api/firms").send({ name });
  expect(res.status).toBe(201);
  // These tests are about firms, not plans: give the firm an unlimited one.
  await givePlan({ orgId: res.body.firm.id }, "ENTERPRISE");
  return res.body.firm.id as string;
}

async function inviteCode(admin: TestUser, firmId: string, role: string) {
  const res = await admin.post(`/api/firms/${firmId}/invites`).send({ role });
  expect(res.status).toBe(201);
  expect(res.body.invite.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  return res.body.invite.code as string;
}

async function join(user: TestUser, firmId: string, admin: TestUser, role: string) {
  const res = await user.post("/api/firms/join").send({ code: await inviteCode(admin, firmId, role) });
  expect(res.status).toBe(200);
}

describe("firms", () => {
  it("are created with the caller as owner, one firm per person", async () => {
    const ada = await signUp("Ada");
    expect((await ada.get("/api/firms/mine")).body.firm).toBeNull();
    const firmId = await createFirm(ada);
    expect((await ada.get("/api/firms/mine")).body.firm).toEqual({ id: firmId, name: "Giant Designs", role: "OWNER" });
    expect((await ada.post("/api/firms").send({ name: "Another" })).status).toBe(409);
  });

  it("put new projects in the firm, and owners and admins see and manage all of them", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const [bola, chi, dayo] = [await signUp("Bola"), await signUp("Chi"), await signUp("Dayo")];
    await join(bola, firmId, ada, "MANAGER");
    await join(chi, firmId, ada, "ADMIN");
    await join(dayo, firmId, ada, "SUPERVISOR");

    // A manager's new project belongs to the firm; the admin and owner see it without being added.
    const created = await bola.post("/api/projects").send({ name: "Lekki Duplex" });
    expect(created.body.project.firm).toBe("Giant Designs");
    const projectId = created.body.project.id;
    for (const boss of [ada, chi]) {
      const list = await boss.get("/api/projects");
      expect(list.body.projects).toEqual([expect.objectContaining({ id: projectId, role: "MANAGER", firm: "Giant Designs" })]);
      expect((await boss.patch(`/api/projects/${projectId}`).send({ name: "Lekki Duplex B" })).status).toBe(200);
    }
    // Supervisors see only the projects they're added to.
    expect((await dayo.get("/api/projects")).body.projects).toEqual([]);
    expect((await dayo.get(`/api/projects/${projectId}`)).status).toBe(404);
    await addMember(chi, projectId, dayo);
    expect((await dayo.get(`/api/projects/${projectId}`)).body.project.role).toBe("SUPERVISOR");

    // A project made by someone with no firm stays theirs alone.
    const eze = await signUp("Eze");
    const own = await createProject(eze, "Eze's House");
    expect((await ada.get(`/api/projects/${own}`)).status).toBe(404);
  });

  it("list staff, their projects and open invites to owners and admins only", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const bola = await signUp("Bola");
    await join(bola, firmId, ada, "MANAGER");
    const projectId = (await bola.post("/api/projects").send({ name: "Lekki Duplex" })).body.project.id;
    await inviteCode(ada, firmId, "SUPERVISOR");

    const res = await ada.get(`/api/firms/${firmId}/staff`);
    expect(res.status).toBe(200);
    expect(res.body.staff).toEqual([
      expect.objectContaining({ name: "Ada", role: "OWNER", projects: [] }),
      expect.objectContaining({ name: "Bola", email: "bola@example.com", role: "MANAGER", projects: [{ id: projectId, name: "Lekki Duplex" }] }),
    ]);
    expect(res.body.invites).toEqual([expect.objectContaining({ role: "SUPERVISOR", createdBy: "Ada" })]);
    expect(JSON.stringify(res.body.invites)).not.toMatch(/code|tokenHash/);
    expect((await bola.get(`/api/firms/${firmId}/staff`)).status).toBe(403);
    expect((await (await signUp("Eze")).get(`/api/firms/${firmId}/staff`)).status).toBe(404);
  });
});

describe("staff invite codes", () => {
  it("work once, ignore spacing and case, and not after they expire or are revoked", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const code = await inviteCode(ada, firmId, "SUPERVISOR");
    const bola = await signUp("Bola");
    const messy = ` ${code.toLowerCase().replaceAll("-", " ")} `;
    expect((await bola.post("/api/firms/join").send({ code: messy })).body.firm).toMatchObject({ name: "Giant Designs", role: "SUPERVISOR" });
    expect((await (await signUp("Chi")).post("/api/firms/join").send({ code })).status).toBe(410);

    const expiring = await inviteCode(ada, firmId, "MANAGER");
    await prisma.orgInvite.updateMany({ where: { usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await (await signUp("Dayo")).post("/api/firms/join").send({ code: expiring })).status).toBe(410);

    const revoked = await ada.post(`/api/firms/${firmId}/invites`).send({ role: "MANAGER" });
    expect((await ada.del(`/api/firms/${firmId}/invites/${revoked.body.invite.id}`)).status).toBe(204);
    expect((await (await signUp("Eze")).post("/api/firms/join").send({ code: revoked.body.invite.code })).status).toBe(410);
  });

  it("can't be used by someone already in a firm, and only one of two at once gets it", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const other = await signUp("Zed");
    await createFirm(other, "Other Builders");
    const used = await other.post("/api/firms/join").send({ code: await inviteCode(ada, firmId, "MANAGER") });
    expect(used.status).toBe(409);
    expect(used.body.error).toMatch(/Other Builders/);

    const code = await inviteCode(ada, firmId, "MANAGER");
    const [bola, chi] = [await signUp("Bola"), await signUp("Chi")];
    const both = await Promise.all([bola.post("/api/firms/join").send({ code }), chi.post("/api/firms/join").send({ code })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
  });

  it("for admins are made by the owner only", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const chi = await signUp("Chi");
    await join(chi, firmId, ada, "ADMIN");
    expect((await chi.post(`/api/firms/${firmId}/invites`).send({ role: "ADMIN" })).status).toBe(403);
    expect((await chi.post(`/api/firms/${firmId}/invites`).send({ role: "OWNER" })).status).toBe(400);
    await inviteCode(chi, firmId, "MANAGER");
  });
});

describe("removing staff", () => {
  it("lets firm admins take the only project manager off a firm project", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const bola = await signUp("Bola");
    await join(bola, firmId, ada, "MANAGER");
    const projectId = (await bola.post("/api/projects").send({ name: "Lekki Duplex" })).body.project.id;
    expect((await ada.del(`/api/projects/${projectId}/members/${bola.user.id}`)).status).toBe(204);
    expect((await ada.get(`/api/projects/${projectId}`)).status).toBe(200); // still managed by the owner

    // Outside a firm the last manager still can't be removed.
    const eze = await signUp("Eze");
    const own = await createProject(eze, "Eze's House");
    expect((await eze.del(`/api/projects/${own}/members/${eze.user.id}`)).status).toBe(400);
  });

  it("takes them off every firm project, and keeps their other projects", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const dayo = await signUp("Dayo");
    await join(dayo, firmId, ada, "SUPERVISOR");
    const p1 = (await ada.post("/api/projects").send({ name: "One" })).body.project.id;
    const p2 = (await ada.post("/api/projects").send({ name: "Two" })).body.project.id;
    await addMember(ada, p1, dayo);
    await addMember(ada, p2, dayo);
    const eze = await signUp("Eze");
    const outside = await createProject(eze, "Eze's House");
    await addMember(eze, outside, dayo);

    const res = await ada.del(`/api/firms/${firmId}/staff/${dayo.user.id}`);
    expect(res.status).toBe(200);
    expect(res.body.removedFromProjects).toBe(2);
    expect((await dayo.get("/api/projects")).body.projects.map((p: { name: string }) => p.name)).toEqual(["Eze's House"]);
    expect((await dayo.get("/api/firms/mine")).body.firm).toBeNull();
  });

  it("follows the rules: owner stays, admins are the owner's to change, anyone else can leave", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const [bola, chi, dayo] = [await signUp("Bola"), await signUp("Chi"), await signUp("Dayo")];
    await join(bola, firmId, ada, "MANAGER");
    await join(chi, firmId, ada, "ADMIN");
    await join(dayo, firmId, ada, "ADMIN");

    expect((await chi.del(`/api/firms/${firmId}/staff/${ada.user.id}`)).status).toBe(403);
    expect((await ada.del(`/api/firms/${firmId}/staff/${ada.user.id}`)).status).toBe(403);
    expect((await chi.del(`/api/firms/${firmId}/staff/${dayo.user.id}`)).status).toBe(403);
    expect((await chi.patch(`/api/firms/${firmId}/staff/${bola.user.id}`).send({ role: "ADMIN" })).status).toBe(403);
    expect((await chi.patch(`/api/firms/${firmId}/staff/${bola.user.id}`).send({ role: "SUPERVISOR" })).status).toBe(200);
    expect((await bola.del(`/api/firms/${firmId}/staff/${chi.user.id}`)).status).toBe(403);
    expect((await bola.del(`/api/firms/${firmId}/staff/${bola.user.id}`)).status).toBe(200); // leaves
    expect((await ada.del(`/api/firms/${firmId}/staff/${dayo.user.id}`)).status).toBe(200);
  });
});

describe("sign-in codes for firm owners and admins", () => {
  const login = (email: string) => request(app).post("/api/auth/login").send({ email, password: "password123" });

  it("are required, and can't be turned off", async () => {
    const ada = await signUp("Ada");
    await createFirm(ada);
    const me = await ada.get("/api/auth/me");
    expect(me.body.security).toEqual({ twoFactorEnabled: true, twoFactorRequiredBy: "owners of Giant Designs" });
    const off = await ada.post("/api/auth/two-factor").send({ enabled: false, password: "password123" });
    expect(off.status).toBe(409);

    testMailer.sent = [];
    const started = await login("ada@example.com");
    expect(started.body).toEqual({ challenge: expect.objectContaining({ purpose: "LOGIN" }) });
    const done = await request(app)
      .post("/api/auth/challenge/verify")
      .send({ challengeId: started.body.challenge.id, code: lastCode("ada@example.com") });
    expect(done.body.accessToken).toEqual(expect.any(String));
  });

  it("are optional for managers and supervisors, and a new admin is signed out to set them up", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const bola = await signUp("Bola");
    await join(bola, firmId, ada, "MANAGER");
    expect((await login("bola@example.com")).body.accessToken).toEqual(expect.any(String));

    expect((await ada.patch(`/api/firms/${firmId}/staff/${bola.user.id}`).send({ role: "ADMIN" })).status).toBe(200);
    expect((await request(app).post("/api/auth/refresh").send({ refreshToken: bola.refreshToken })).status).toBe(401);
    expect((await login("bola@example.com")).body.challenge.purpose).toBe("LOGIN");
  });
});

describe("moving a project into the firm", () => {
  it("lets a project's manager who runs the firm bring it in, and then admins see it", async () => {
    const ada = await signUp("Ada");
    const old = await createProject(ada, "Old Site"); // made before the firm
    const firmId = await createFirm(ada);
    const chi = await signUp("Chi");
    await join(chi, firmId, ada, "ADMIN");
    expect((await chi.get(`/api/projects/${old}`)).status).toBe(404);

    expect((await ada.post(`/api/firms/${firmId}/projects/${old}`)).status).toBe(200);
    expect((await chi.get(`/api/projects/${old}`)).body.project.role).toBe("MANAGER");
    expect((await ada.get("/api/projects")).body.projects[0].firm).toBe("Giant Designs");
    expect((await ada.post(`/api/firms/${firmId}/projects/${old}`)).status).toBe(409); // already in
  });

  it("refuses supervisors, people outside the firm, and projects you don't manage", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const dayo = await signUp("Dayo");
    await join(dayo, firmId, ada, "SUPERVISOR");
    const dayos = await createProject(dayo, "Dayo's House"); // supervisors' own projects stay outside
    expect((await dayo.post(`/api/firms/${firmId}/projects/${dayos}`)).status).toBe(403);

    const eze = await signUp("Eze");
    const ezes = await createProject(eze, "Eze's House");
    expect((await eze.post(`/api/firms/${firmId}/projects/${ezes}`)).status).toBe(404); // not staff
    expect((await ada.post(`/api/firms/${firmId}/projects/${ezes}`)).status).toBe(404); // not her project
    await addMember(eze, ezes, ada, "SUPERVISOR");
    expect((await ada.post(`/api/firms/${firmId}/projects/${ezes}`)).status).toBe(403); // on it, but not a manager
    expect(await prisma.project.count({ where: { orgId: firmId } })).toBe(0);
  });
});

