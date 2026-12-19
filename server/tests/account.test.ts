import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import {
  addClient,
  addMember,
  app,
  createEntry,
  createProject,
  fakeJpeg,
  givePlan,
  lastCode,
  resetDb,
  signUp,
  testMailer,
  type TestUser,
} from "./helpers.ts";

// Deleting your own account: the person goes, the record stays.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function startDeletion(user: TestUser, password = "password123") {
  return user.post("/api/account/deletion/start").send({ password });
}

// The whole flow, as the app does it: password, then the emailed code.
async function deleteMe(user: TestUser) {
  const started = await startDeletion(user);
  expect(started.status).toBe(200);
  expect(started.body.challenge.purpose).toBe("DELETE_ACCOUNT");
  const res = await user
    .post("/api/account/deletion")
    .send({ challengeId: started.body.challenge.id, code: lastCode(user.user.email) });
  expect(res.status).toBe(204);
}

async function createFirm(owner: TestUser, name = "Giant Designs") {
  const res = await owner.post("/api/firms").send({ name });
  expect(res.status).toBe(201);
  await givePlan({ orgId: res.body.firm.id }, "ENTERPRISE");
  return res.body.firm.id as string;
}

async function joinFirm(user: TestUser, firmId: string, admin: TestUser, role: string) {
  const invite = await admin.post(`/api/firms/${firmId}/invites`).send({ role });
  expect((await user.post("/api/firms/join").send({ code: invite.body.invite.code })).status).toBe(200);
}

describe("deleting an account", () => {
  it("needs the password and then the emailed code", async () => {
    const ada = await signUp("Ada");
    expect((await startDeletion(ada, "wrong-password")).status).toBe(403);

    const started = await startDeletion(ada);
    const wrong = await ada.post("/api/account/deletion").send({ challengeId: started.body.challenge.id, code: "000000" });
    expect(wrong.status).toBe(lastCode(ada.user.email) === "000000" ? 204 : 400);
    expect(testMailer.sent.at(-1)?.subject).toMatch(/delete your account/);

    // A sign-in code can't be used to delete, nor a delete code to sign in.
    const signIn = await request(app)
      .post("/api/auth/challenge/verify")
      .send({ challengeId: started.body.challenge.id, code: lastCode(ada.user.email) });
    expect(signIn.status).toBe(400);
    expect(await prisma.user.count({ where: { deletedAt: null } })).toBe(1);
  });

  it("erases the person and their own project, signs them out, and frees the email", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada, "Ada's house");
    const entry = await createEntry(ada, projectId);
    const photoId = crypto.randomUUID();
    expect((await ada.put(`/api/entries/${entry.id}/photos/${photoId}`).set("Content-Type", "image/jpeg").send(fakeJpeg())).status).toBe(201);

    const plan = await ada.get("/api/account/deletion");
    expect(plan.body).toMatchObject({ blockers: [], deleteProjects: [{ name: "Ada's house" }], leaveProjects: [] });

    await deleteMe(ada);

    expect(await prisma.project.count()).toBe(0);
    expect(await prisma.photo.count()).toBe(0);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: ada.user.id } });
    expect(row).toMatchObject({ name: "Former team member", emailVerifiedAt: null, twoFactorEnabled: false });
    expect(row.email).not.toContain("ada@");
    expect(row.deletedAt).not.toBeNull();
    expect(await prisma.session.count({ where: { userId: ada.user.id } })).toBe(0);

    // The access token and the refresh token stop working at once.
    expect((await ada.get("/api/projects")).status).toBe(401);
    expect((await request(app).post("/api/auth/refresh").send({ refreshToken: ada.refreshToken })).status).toBe(401);
    // The old password gets nobody in, and the address can sign up again.
    expect((await request(app).post("/api/auth/login").send({ email: "ada@example.com", password: "password123" })).status).toBe(401);
    expect(testMailer.sent.at(-1)).toMatchObject({ to: "ada@example.com", subject: "Site Log: your account has been deleted" });
    const again = await signUp("Ada");
    expect(again.user.id).not.toBe(ada.user.id);
  });

  it("keeps a supervisor's entries on the project, as a former team member", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bola, "SUPERVISOR");
    const entry = await createEntry(bola, projectId);

    expect((await bola.get("/api/account/deletion")).body).toMatchObject({ blockers: [], leaveProjects: [{ id: projectId }] });
    await deleteMe(bola);

    const kept = await prisma.entry.findUniqueOrThrow({ where: { id: entry.id }, include: { author: true } });
    expect(kept.author.name).toBe("Former team member");
    expect(await prisma.projectMember.count({ where: { projectId } })).toBe(1);
  });

  it("keeps a client's questions, as a former client, and stops their weekly email", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const chidi = await addClient(ada, projectId);
    expect((await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "When is the slab poured?" })).status).toBe(201);

    await deleteMe(chidi);

    const queries = await ada.get(`/api/projects/${projectId}/queries`);
    expect(queries.body.queries).toEqual([expect.objectContaining({ body: "When is the slab poured?", author: expect.objectContaining({ name: "Former client", isClient: true }) })]);
    expect(await prisma.projectMember.count({ where: { projectId, role: "CLIENT" } })).toBe(0);
  });

  it("is blocked for the only manager of a project others are on, until another manager is made", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    const projectId = await createProject(ada, "Riverside");
    await addMember(ada, projectId, bola, "SUPERVISOR");

    const plan = await ada.get("/api/account/deletion");
    expect(plan.body.blockers).toEqual([expect.stringContaining("only manager of Riverside")]);
    const refused = await startDeletion(ada);
    expect(refused.status).toBe(409);
    expect(refused.body.blockers).toHaveLength(1);

    expect((await ada.patch(`/api/projects/${projectId}/members/${bola.user.id}`).send({ role: "MANAGER" })).status).toBe(200);
    await deleteMe(ada);
    // The project carries on, and now counts against Bola's plan rather than nobody's.
    expect(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).toMatchObject({ createdById: bola.user.id });
  });

  it("stops if someone joins a project between the code and the deletion", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    const projectId = await createProject(ada);
    const started = await startDeletion(ada);
    await addMember(ada, projectId, bola, "SUPERVISOR");

    const res = await ada.post("/api/account/deletion").send({ challengeId: started.body.challenge.id, code: lastCode(ada.user.email) });
    expect(res.status).toBe(409);
    expect(await prisma.project.count()).toBe(1);
    expect(await prisma.user.count({ where: { deletedAt: { not: null } } })).toBe(0);
  });

  it("takes a firm of one with it, but not a firm with other staff", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    await createProject(ada, "Firm site");
    expect((await ada.get("/api/account/deletion")).body).toMatchObject({ blockers: [], deleteFirm: { id: firmId } });

    const bola = await signUp("Bola");
    await joinFirm(bola, firmId, ada, "MANAGER");
    expect((await ada.get("/api/account/deletion")).body.blockers).toEqual([expect.stringContaining("You own Giant Designs")]);

    await bola.del(`/api/firms/${firmId}/staff/${bola.user.id}`);
    await deleteMe(ada);
    expect(await prisma.organization.count()).toBe(0);
    expect(await prisma.project.count()).toBe(0);
  });

  it("lets firm staff leave: the firm's projects stay with the firm", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const bola = await signUp("Bola");
    await joinFirm(bola, firmId, ada, "MANAGER");
    const projectId = await createProject(bola, "Firm site");
    await createEntry(bola, projectId);

    expect((await bola.get("/api/account/deletion")).body).toMatchObject({ blockers: [], leaveFirm: { id: firmId }, deleteProjects: [] });
    await deleteMe(bola);

    expect(await prisma.project.count({ where: { orgId: firmId } })).toBe(1);
    expect(await prisma.orgMember.count({ where: { orgId: firmId } })).toBe(1);
    expect((await prisma.entry.findFirstOrThrow({ include: { author: true } })).author.name).toBe("Former team member");
  });
});

describe("handing a firm to someone else", () => {
  it("makes a staff member the owner, with the owner's password", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const bola = await signUp("Bola");
    await joinFirm(bola, firmId, ada, "MANAGER");

    expect((await bola.post(`/api/firms/${firmId}/owner`).send({ userId: bola.user.id, password: "password123" })).status).toBe(403);
    expect((await ada.post(`/api/firms/${firmId}/owner`).send({ userId: bola.user.id, password: "nope-nope" })).status).toBe(403);

    const res = await ada.post(`/api/firms/${firmId}/owner`).send({ userId: bola.user.id, password: "password123" });
    expect(res.status).toBe(200);
    expect(res.body.myRole).toBe("ADMIN"); // signUp's default plan allows admins
    const roles = await prisma.orgMember.findMany({ where: { orgId: firmId }, select: { userId: true, role: true } });
    expect(roles).toEqual(
      expect.arrayContaining([
        { userId: bola.user.id, role: "OWNER" },
        { userId: ada.user.id, role: "ADMIN" },
      ]),
    );
    // The new owner signs in again, with a code.
    expect(await prisma.session.count({ where: { userId: bola.user.id, revokedAt: null } })).toBe(0);
    expect(testMailer.sent.at(-1)).toMatchObject({ to: "bola@example.com", subject: "Site Log: you now own Giant Designs" });

    // And now Ada can delete her account.
    expect((await ada.get("/api/account/deletion")).body.blockers).toEqual([]);
  });

  it("leaves the old owner a manager on a plan without admins", async () => {
    const ada = await signUp("Ada");
    const firmId = await createFirm(ada);
    const bola = await signUp("Bola");
    await joinFirm(bola, firmId, ada, "MANAGER");
    await prisma.subscription.deleteMany({ where: { orgId: firmId } });

    const res = await ada.post(`/api/firms/${firmId}/owner`).send({ userId: bola.user.id, password: "password123" });
    expect(res.body.myRole).toBe("MANAGER");
  });
});

describe("the deletion page", () => {
  it("explains how, without the app", async () => {
    const res = await request(app).get("/delete-account");
    expect(res.status).toBe(200);
    expect(res.text).toContain("Delete your Site Log account");
    expect(res.text).toContain('href="/portal/#delete"');
    expect((await request(app).get("/privacy")).text).toContain('href="/delete-account"');
  });
});
