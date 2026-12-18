import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { addClient, addMember, app, createEntry, createProject, entryBody, fakeJpeg, inviteClient, lastInviteCode, resetDb, signUp, testMailer } from "./helpers.ts";

// Week 2: invite links, the read-only client role, entry history, and web sessions.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

// Accepts an emailed invite on the web page as a new client and returns request helpers.
async function acceptAsNewClient(code: string) {
  const res = await request(app).post("/api/client-invites/web/accept").send({ code, password: "password123" });
  expect(res.status).toBe(200);
  const auth = (t: request.Test) => t.set("Authorization", `Bearer ${res.body.accessToken}`);
  return {
    res,
    get: (url: string) => auth(request(app).get(url)),
    post: (url: string) => auth(request(app).post(url)),
    put: (url: string) => auth(request(app).put(url)),
    patch: (url: string) => auth(request(app).patch(url)),
    del: (url: string) => auth(request(app).delete(url)),
  };
}

const cookieHeader = (res: request.Response) => {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return (raw ?? []).find((c) => c.startsWith("sl_refresh="));
};

describe("client invites", () => {
  it("are sent by email from managers only, and the manager never gets the code", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    const projectId = await createProject(ada, "Lekki Gardens Block C");
    await addMember(ada, projectId, bola);

    const res = await ada.post(`/api/projects/${projectId}/invites`).send({ name: "Chidi", email: " Chidi@Client.test " });
    expect(res.status).toBe(201);
    expect(res.body.invite).toMatchObject({ name: "Chidi", email: "chidi@client.test", invitedBy: "Ada" });
    expect(JSON.stringify(res.body)).not.toMatch(/code|tokenHash|#/);

    const mail = testMailer.sent.findLast((m) => m.to === "chidi@client.test")!;
    expect(mail.subject).toBe("Ada invited you to follow Lekki Gardens Block C on Site Log");
    const code = lastInviteCode("chidi@client.test");
    expect(mail.text).toContain(`/portal/#code=${code}`);
    const stored = await prisma.invite.findFirstOrThrow();
    expect(stored.tokenHash).not.toContain(code.replace(/-/g, ""));

    expect((await ada.get(`/api/projects/${projectId}/invites`)).body.invites).toHaveLength(1);
    expect((await bola.post(`/api/projects/${projectId}/invites`).send({ name: "X", email: "x@client.test" })).status).toBe(403);
    expect((await bola.get(`/api/projects/${projectId}/invites`)).status).toBe(403);
  });

  it("can't be skipped by adding a client directly", async () => {
    const ada = await signUp("Ada");
    const chidi = await signUp("Chidi");
    const projectId = await createProject(ada);
    const res = await ada.post(`/api/projects/${projectId}/members`).send({ email: chidi.user.email, role: "CLIENT" });
    expect(res.status).toBe(400);
  });

  it("show the project, then make a confirmed account with read-only access", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada, "Lekki Gardens Block C");
    const code = await inviteClient(ada, projectId);

    // Loose typing of the code still works.
    const info = await request(app).post("/api/client-invites/check").send({ code: code.toLowerCase().replace(/-/g, " ") });
    expect(info.status).toBe(200);
    expect(info.body.invite).toMatchObject({
      projectName: "Lekki Gardens Block C",
      builder: "Ada",
      name: "Chidi",
      email: "chidi@client.test",
      hasAccount: false,
    });

    const chidi = await acceptAsNewClient(code);
    expect(chidi.res.body.projectId).toBe(projectId);
    expect(chidi.res.body.refreshToken).toBeUndefined(); // it's in the httpOnly cookie
    expect(cookieHeader(chidi.res)).toBeDefined();
    // The code reached that inbox, so the email is confirmed without a second code.
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "chidi@client.test" } });
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.name).toBe("Chidi");

    const project = await chidi.get(`/api/projects/${projectId}`);
    expect(project.body.project.role).toBe("CLIENT");
    expect((await ada.get(`/api/projects/${projectId}/invites`)).body.invites).toEqual([]);
  });

  it("give the phone both tokens", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const code = await inviteClient(ada, projectId);
    const res = await request(app).post("/api/client-invites/accept").send({ code, password: "password123", name: "Chidi O." });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ projectId, user: { name: "Chidi O.", email: "chidi@client.test" } });
    expect(res.body.refreshToken).toEqual(expect.any(String));
  });

  it("work once, not after they expire, and only the newest code to a person works", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const code = await inviteClient(ada, projectId);
    await acceptAsNewClient(code);
    expect((await request(app).post("/api/client-invites/check").send({ code })).status).toBe(410);
    expect((await request(app).post("/api/client-invites/web/accept").send({ code, password: "password123" })).status).toBe(410);

    const first = await inviteClient(ada, projectId, "Dayo");
    const second = await inviteClient(ada, projectId, "Dayo");
    expect((await request(app).post("/api/client-invites/check").send({ code: first })).status).toBe(410);
    expect((await request(app).post("/api/client-invites/check").send({ code: second })).status).toBe(200);

    await prisma.invite.updateMany({ where: { usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post("/api/client-invites/check").send({ code: second })).status).toBe(410);
    expect((await request(app).post("/api/client-invites/check").send({ code: "AAAA-BBBB-CCCC" })).status).toBe(410);
  });

  it("can be cancelled by a manager", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const code = await inviteClient(ada, projectId);
    const [pending] = (await ada.get(`/api/projects/${projectId}/invites`)).body.invites;
    expect((await ada.del(`/api/projects/${projectId}/invites/${pending.id}`)).status).toBe(204);
    expect((await request(app).post("/api/client-invites/check").send({ code })).status).toBe(410);
  });

  it("can be used by only one request at the same moment", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const code = await inviteClient(ada, projectId);
    const accept = () => request(app).post("/api/client-invites/accept").send({ code, password: "password123" });
    const statuses = (await Promise.all([accept(), accept()])).map((r) => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect([409, 410]).toContain(statuses[1]);
    expect(await prisma.user.count({ where: { email: "chidi@client.test" } })).toBe(1);
    expect(await prisma.projectMember.count({ where: { projectId, role: "CLIENT" } })).toBe(1);
  });

  it("need the existing account's password, and keep a higher role", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    const projectId = await createProject(ada);
    const other = await createProject(ada, "Other site");
    await addMember(ada, projectId, bola);

    // Bola is on one project as a supervisor and invited as a client to it too.
    await prisma.projectMember.delete({ where: { projectId_userId: { projectId, userId: bola.user.id } } });
    const code = await inviteClient(ada, projectId, "Bola", bola.user.email);
    expect((await request(app).post("/api/client-invites/check").send({ code })).body.invite.hasAccount).toBe(true);
    expect((await request(app).post("/api/client-invites/accept").send({ code, password: "wrong-password" })).status).toBe(401);
    expect((await request(app).post("/api/client-invites/accept").send({ code, password: "password123" })).status).toBe(200);

    await addMember(ada, other, bola);
    const again = await inviteClient(ada, other, "Bola", bola.user.email).catch((e: Error) => e.message);
    expect(again).toMatch(/409/);
  });

  it("can be redeemed when signed in, only by the invited email", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const chidi = await addClient(ada, projectId, "Chidi");
    const second = await createProject(ada, "Second house");
    const code = await inviteClient(ada, second, "Chidi");
    const dayo = await signUp("Dayo");

    expect((await dayo.post("/api/client-invites/redeem").send({ code })).status).toBe(403);
    const res = await chidi.post("/api/client-invites/redeem").send({ code });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ projectId: second, projectName: "Second house" });
    expect((await chidi.get(`/api/projects/${second}`)).body.project.role).toBe("CLIENT");
  });
});

describe("clients", () => {
  async function setup() {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    const photoId = randomUUID();
    await ada.put(`/api/entries/${entry.id}/photos/${photoId}`).set("Content-Type", "image/jpeg").send(fakeJpeg());
    const chidi = await acceptAsNewClient(await inviteClient(ada, projectId));
    return { ada, projectId, entry, photoId, chidi };
  }

  it("can read the project, its entries, photos, history and report", async () => {
    const { projectId, entry, photoId, chidi } = await setup();
    expect((await chidi.get("/api/projects")).body.projects).toHaveLength(1);
    const changes = await chidi.get(`/api/projects/${projectId}/changes?since=0`);
    expect(changes.status).toBe(200);
    expect(changes.body.entries).toHaveLength(1);
    expect((await chidi.get(`/api/photos/${photoId}`)).status).toBe(200);
    expect((await chidi.get(`/api/projects/${projectId}/entries/${entry.id}/history`)).status).toBe(200);
    const report = await chidi.get(`/api/projects/${projectId}/report?from=2026-12-01&to=2026-12-31`);
    expect(report.status).toBe(200);
    expect(report.headers["content-type"]).toContain("application/pdf");
  });

  it("can't log, edit, delete, upload, or change the project", async () => {
    const { ada, projectId, entry, chidi } = await setup();
    const readOnly = "Clients can view this project but not change it";

    const create = await chidi.put(`/api/projects/${projectId}/entries/${randomUUID()}`).send(entryBody());
    expect(create.status).toBe(403);
    expect(create.body.error).toBe(readOnly);
    const edit = await chidi.put(`/api/projects/${projectId}/entries/${entry.id}`).send({ ...entryBody(), baseVersion: 1 });
    expect(edit.status).toBe(403);
    expect((await chidi.del(`/api/projects/${projectId}/entries/${entry.id}`)).status).toBe(403);
    const upload = await chidi
      .put(`/api/entries/${entry.id}/photos/${randomUUID()}`)
      .set("Content-Type", "image/jpeg")
      .send(fakeJpeg());
    expect(upload.status).toBe(403);
    expect((await chidi.patch(`/api/projects/${projectId}`).send({ name: "Mine now" })).status).toBe(403);
    expect((await chidi.post(`/api/projects/${projectId}/invites`)).status).toBe(403);
    const add = await chidi.post(`/api/projects/${projectId}/members`).send({ email: ada.user.email });
    expect(add.status).toBe(403);

    expect(await prisma.entry.count()).toBe(1);
    expect((await prisma.entry.findFirstOrThrow()).version).toBe(1);
  });

  it("see the site team's names, but no emails and no other clients", async () => {
    const { ada, projectId, chidi } = await setup();
    await acceptAsNewClient(await inviteClient(ada, projectId, "Dayo"));

    const members = (await chidi.get(`/api/projects/${projectId}`)).body.project.members;
    expect(members).toEqual([{ id: ada.user.id, name: "Ada", role: "MANAGER" }]);
    // Managers still see everyone.
    expect((await ada.get(`/api/projects/${projectId}`)).body.project.members).toHaveLength(3);
  });

  it("can't see other projects", async () => {
    const { ada, chidi } = await setup();
    const other = await createProject(ada, "Other estate");
    expect((await chidi.get(`/api/projects/${other}`)).status).toBe(404);
    expect((await chidi.get(`/api/projects/${other}/changes?since=0`)).status).toBe(404);
  });
});

describe("entry history", () => {
  it("keeps every earlier version, and counts edits", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId, { note: "First" });
    const url = `/api/projects/${projectId}/entries/${entry.id}`;

    await ada.put(url).send({ ...entryBody({ note: "Second" }), baseVersion: 1 });
    const third = await ada.put(url).send({ ...entryBody({ note: "Third", date: "2026-12-14" }), baseVersion: 2 });
    expect(third.body.entry.editCount).toBe(2);

    const history = await ada.get(`${url}/history`);
    expect(history.body.versions).toMatchObject([
      { version: 1, note: "First", date: "2026-12-15", replacedBy: { name: "Ada" } },
      { version: 2, note: "Second", date: "2026-12-15", replacedBy: { name: "Ada" } },
    ]);
  });

  it("doesn't record a save that changed nothing", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    const res = await ada.put(`/api/projects/${projectId}/entries/${entry.id}`).send({ ...entryBody(), baseVersion: 1 });
    expect(res.status).toBe(200);
    expect(res.body.entry.editCount).toBe(0);
  });

  it("an edit can't move the entry, change when it was logged, or clear the fake-GPS flag", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId, { mockedLocation: true });

    const res = await ada.put(`/api/projects/${projectId}/entries/${entry.id}`).send({
      ...entryBody({ note: "Edited", latitude: 6.4474, longitude: 3.4723, accuracyM: 3 }),
      recordedAt: "2026-12-01T08:00:00Z",
      mockedLocation: false,
      baseVersion: 1,
    });
    expect(res.status).toBe(200);
    expect(res.body.entry).toMatchObject({
      note: "Edited",
      latitude: entryBody().latitude,
      longitude: entryBody().longitude,
      accuracyM: entryBody().accuracyM,
      recordedAt: new Date(entryBody().recordedAt as string).toISOString(),
      mockedLocation: true,
    });
  });

  it("isn't readable from another project", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const other = await createProject(ada, "Other");
    const entry = await createEntry(ada, projectId);
    expect((await ada.get(`/api/projects/${other}/entries/${entry.id}/history`)).status).toBe(404);
  });

  it("records who deleted an entry, and single photos can't be deleted", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bola);
    const entry = await createEntry(bola, projectId);
    const photoId = randomUUID();
    await bola.put(`/api/entries/${entry.id}/photos/${photoId}`).set("Content-Type", "image/jpeg").send(fakeJpeg());

    expect((await bola.del(`/api/photos/${photoId}`)).status).toBe(404);
    expect(await prisma.photo.count()).toBe(1);

    await ada.del(`/api/projects/${projectId}/entries/${entry.id}`);
    const feed = await bola.get(`/api/projects/${projectId}/changes?since=0`);
    expect(feed.body.entries[0].deletedAt).not.toBeNull();
    expect(feed.body.entries[0].deletedBy).toEqual({ id: ada.user.id, name: "Ada" });
  });
});

describe("web sessions", () => {
  it("keep the refresh token in an httpOnly, SameSite=Strict cookie", async () => {
    await signUp("Ada");
    const res = await request(app).post("/api/auth/web/login").send({ email: "ada@example.com", password: "password123" });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeUndefined();
    const cookie = cookieHeader(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/auth\/web/i);
  });

  it("refresh with the cookie, rotate it, and end on logout", async () => {
    await signUp("Ada");
    const login = await request(app).post("/api/auth/web/login").send({ email: "ada@example.com", password: "password123" });
    const first = cookieHeader(login)!.split(";")[0]!;

    const refreshed = await request(app).post("/api/auth/web/refresh").set("Cookie", first);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.user.name).toBe("Ada");
    const second = cookieHeader(refreshed)!.split(";")[0]!;
    expect(second).not.toBe(first);

    expect((await request(app).post("/api/auth/web/refresh")).status).toBe(401);

    expect((await request(app).post("/api/auth/web/logout").set("Cookie", second)).status).toBe(204);
    expect((await request(app).post("/api/auth/web/refresh").set("Cookie", second)).status).toBe(401);
  });
});

describe("client web page", () => {
  it("is served with a CSP that allows photo blobs and nothing from other sites", async () => {
    const page = await request(app).get("/portal/");
    expect(page.status).toBe(200);
    expect(page.text).toContain('<script type="module" src="portal.js">');
    const csp = page.headers["content-security-policy"] as string;
    expect(csp).toContain("img-src 'self' blob:");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect((await request(app).get("/portal/portal.js")).status).toBe(200);
  });
});
