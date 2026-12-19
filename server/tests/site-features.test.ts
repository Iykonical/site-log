import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import { sendDailyReminders } from "../src/lib/reminders.ts";
import {
  addClient,
  addMember,
  app,
  createEntry,
  createProject,
  entryBody,
  fakeJpeg,
  resetDb,
  signUp,
  testMailer,
  testPush,
  type TestUser,
} from "./helpers.ts";

// Push notifications, the daily reminder, the snag list and materials.

beforeEach(async () => {
  await resetDb();
  testPush.sent.length = 0;
  testPush.gone.clear();
});
afterAll(() => prisma.$disconnect());

const TOKEN_A = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const TOKEN_B = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";
const register = (u: TestUser, token: string, platform = "android") => u.post("/api/push/tokens").send({ token, platform });

// An entry logged now (not on the helper's fixed date), with one photo.
async function entryWithPhoto(u: TestUser, projectId: string, overrides: Record<string, unknown> = {}) {
  const entry = await createEntry(u, projectId, { recordedAt: new Date().toISOString(), ...overrides });
  const res = await u.put(`/api/entries/${entry.id}/photos/${randomUUID()}`).set("Content-Type", "image/jpeg").send(fakeJpeg());
  expect(res.status).toBe(201);
  return entry;
}

describe("push notifications", () => {
  it("register a phone, move it to whoever signs in next, and remove it on sign-out", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    expect((await register(ada, "not-a-token")).status).toBe(400);
    expect((await register(ada, TOKEN_A)).status).toBe(204);
    expect((await register(bola, TOKEN_A)).status).toBe(204);
    expect(await prisma.pushToken.findUniqueOrThrow({ where: { token: TOKEN_A } })).toMatchObject({ userId: bola.user.id });

    // Ada can't remove Bola's phone; Bola can.
    await ada.del("/api/push/tokens").send({ token: TOKEN_A });
    expect(await prisma.pushToken.count()).toBe(1);
    expect((await bola.del("/api/push/tokens").send({ token: TOKEN_A })).status).toBe(204);
    expect(await prisma.pushToken.count()).toBe(0);
  });

  it("go with the email when a client asks a question, and to the client when answered", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada, "Kicukiro duplex");
    const chidi = await addClient(ada, projectId);
    await register(ada, TOKEN_A);
    await register(chidi, TOKEN_B, "ios");

    const asked = await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "When is the slab poured?" });
    expect(testPush.sent).toEqual([
      expect.objectContaining({ to: TOKEN_A, title: "Chidi asked a question", data: { projectId, screen: "queries" } }),
    ]);

    await ada.post(`/api/projects/${projectId}/queries/${asked.body.query.id}/replies`).send({ body: "Tuesday." });
    expect(testPush.sent.at(-1)).toMatchObject({ to: TOKEN_B, title: "Ada answered your question" });
  });

  it("drop a phone that Expo says is gone", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const chidi = await addClient(ada, projectId);
    await register(ada, TOKEN_A);
    testPush.gone.add(TOKEN_A);
    await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "Hello?" });
    expect(await prisma.pushToken.count()).toBe(0);
  });

  it("are removed with the account", async () => {
    const ada = await signUp("Ada");
    await register(ada, TOKEN_A);
    await prisma.pushToken.count().then((n) => expect(n).toBe(1));
    const { deleteAccount } = await import("../src/lib/account-deletion.ts");
    await deleteAccount(ada.user.id);
    expect(await prisma.pushToken.count()).toBe(0);
  });
});

describe("the daily reminder", () => {
  it("goes once to the team of an active site with nothing logged today", async () => {
    const ada = await signUp("Ada");
    const bola = await signUp("Bola");
    const quiet = await createProject(ada, "Quiet site");
    const busy = await createProject(ada, "Busy site");
    await addMember(ada, quiet, bola, "SUPERVISOR");
    await addClient(ada, quiet); // clients aren't reminded
    await register(ada, TOKEN_A);
    await register(bola, TOKEN_B);

    const now = new Date("2026-12-19T16:00:00Z");
    await createEntry(ada, busy, { date: "2026-12-19" });

    expect(await sendDailyReminders(now)).toEqual({ date: "2026-12-19", projects: 1 });
    expect(testPush.sent.map((m) => [m.to, m.body])).toEqual([
      [TOKEN_A, "Quiet site: add today's entry before you leave site."],
      [TOKEN_B, "Quiet site: add today's entry before you leave site."],
    ]);
    // Running the job again the same day sends nothing.
    expect(await sendDailyReminders(now)).toEqual({ date: "2026-12-19", projects: 0 });
    expect(testPush.sent).toHaveLength(2);
  });

  it("leaves paused sites alone", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    await register(ada, TOKEN_A);
    await prisma.project.update({ where: { id: projectId }, data: { createdAt: new Date("2026-11-01") } });
    expect(await sendDailyReminders(new Date("2026-12-19T16:00:00Z"))).toMatchObject({ projects: 0 });
  });

  it("is started by the scheduler with the jobs secret", async () => {
    expect((await request(app).post("/api/jobs/daily-reminder")).status).toBe(env.JOBS_SECRET ? 401 : 503);
  });
});

describe("snags", () => {
  async function setup() {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const bola = await signUp("Bola");
    await addMember(ada, projectId, bola, "SUPERVISOR");
    const chidi = await addClient(ada, projectId);
    return { ada, bola, chidi, projectId };
  }

  it("a client raises one, the team fixes it with photo proof, and only the client accepts it", async () => {
    const { ada, bola, chidi, projectId } = await setup();
    const before = testMailer.sent.length;
    const raised = await chidi.post(`/api/projects/${projectId}/snags`).send({ title: "Crack above the kitchen window", note: "About 30 cm" });
    expect(raised.status).toBe(201);
    expect(raised.body.snag).toMatchObject({ status: "OPEN", byClient: true, raisedBy: { name: "Chidi" }, can: { fix: false, close: true, reopen: false } });
    expect(testMailer.sent.slice(before).map((m) => m.to)).toEqual(["ada@example.com"]); // the manager, not the supervisor
    const id = raised.body.snag.id;

    // A client can't mark it fixed; the team needs an entry with photos, logged after it was raised.
    expect((await chidi.post(`/api/projects/${projectId}/snags/${id}/fix`).send({ entryId: randomUUID() })).status).toBe(403);
    const bare = await createEntry(bola, projectId, { recordedAt: new Date().toISOString() });
    expect((await bola.post(`/api/projects/${projectId}/snags/${id}/fix`).send({ entryId: bare.id })).body.error).toMatch(/photos/);
    const old = await createEntry(bola, projectId); // the helper's date is in the past
    await bola.put(`/api/entries/${old.id}/photos/${randomUUID()}`).set("Content-Type", "image/jpeg").send(fakeJpeg());
    expect((await bola.post(`/api/projects/${projectId}/snags/${id}/fix`).send({ entryId: old.id })).body.error).toMatch(/after the snag/);

    const proof = await entryWithPhoto(bola, projectId);
    const fixed = await bola.post(`/api/projects/${projectId}/snags/${id}/fix`).send({ entryId: proof.id, note: "Raked out and filled" });
    expect(fixed.body.snag).toMatchObject({ status: "FIXED" });
    expect(testMailer.sent.at(-1)).toMatchObject({ to: "chidi@client.test", subject: expect.stringContaining("Snag fixed") });

    // The manager can't close a client's snag for them.
    expect((await ada.post(`/api/projects/${projectId}/snags/${id}/close`).send({})).status).toBe(403);
    const closed = await chidi.post(`/api/projects/${projectId}/snags/${id}/close`).send({ note: "Looks good" });
    expect(closed.body.snag.status).toBe("CLOSED");
    expect(closed.body.snag.events.map((e: { kind: string }) => e.kind)).toEqual(["RAISED", "FIXED", "CLOSED"]);
    expect(closed.body.snag.events[1].entry).toMatchObject({ id: proof.id });
  });

  it("can be reopened with a reason, and the team's own snags are closed by a manager", async () => {
    const { ada, bola, chidi, projectId } = await setup();
    const own = await bola.post(`/api/projects/${projectId}/snags`).send({ title: "Door to bedroom 2 sticks" });
    const id = own.body.snag.id;
    const proof = await entryWithPhoto(bola, projectId);
    await bola.post(`/api/projects/${projectId}/snags/${id}/fix`).send({ entryId: proof.id });

    expect((await chidi.post(`/api/projects/${projectId}/snags/${id}/reopen`).send({ note: "Still sticks" })).status).toBe(403);
    expect((await ada.post(`/api/projects/${projectId}/snags/${id}/reopen`).send({ note: "" })).status).toBe(400);
    expect((await ada.post(`/api/projects/${projectId}/snags/${id}/reopen`).send({ note: "Still sticks when wet" })).body.snag.status).toBe("OPEN");

    // Closing an open team snag is for whoever raised it; a manager closes it once fixed.
    expect((await ada.post(`/api/projects/${projectId}/snags/${id}/close`).send({})).status).toBe(403);
    await bola.post(`/api/projects/${projectId}/snags/${id}/fix`).send({ entryId: proof.id });
    expect((await ada.post(`/api/projects/${projectId}/snags/${id}/close`).send({})).body.snag.status).toBe("CLOSED");

    const list = await chidi.get(`/api/projects/${projectId}/snags`);
    expect(list.body.snags).toHaveLength(1);
    expect(list.body.snags[0].can).toEqual({ fix: false, close: false, reopen: false });
  });

  it("are listed open first, and only to people on the project", async () => {
    const { ada, projectId } = await setup();
    const a = await ada.post(`/api/projects/${projectId}/snags`).send({ title: "First snag" });
    await ada.post(`/api/projects/${projectId}/snags`).send({ title: "Second snag" });
    await ada.post(`/api/projects/${projectId}/snags/${a.body.snag.id}/close`).send({});
    const list = await ada.get(`/api/projects/${projectId}/snags`);
    expect(list.body.snags.map((s: { title: string }) => s.title)).toEqual(["Second snag", "First snag"]);
    expect((await (await signUp("Eve")).get(`/api/projects/${projectId}/snags`)).status).toBe(404);
  });
});

describe("materials", () => {
  async function setup() {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const bola = await signUp("Bola");
    await addMember(ada, projectId, bola, "SUPERVISOR");
    const chidi = await addClient(ada, projectId);
    const list = (await ada.get("/api/projects")).body.projects[0].materials as { id: string; name: string }[];
    const id = (name: string) => list.find((m) => m.name === name)!.id;
    return { ada, bola, chidi, projectId, cement: id("Cement"), sand: id("Sand") };
  }

  it("new projects start with the common materials, sent to phones with the project", async () => {
    const ada = await signUp("Ada");
    await createProject(ada);
    const [project] = (await ada.get("/api/projects")).body.projects;
    expect(project.materials.map((m: { name: string; unit: string }) => `${m.name} (${m.unit})`)).toEqual([
      "Cement (bags)",
      "Sand (tonnes)",
      "Granite (aggregate) (tonnes)",
      "Blocks (pieces)",
      "Steel bars (lengths)",
    ]);
  });

  it("deliveries are recorded on entries, totalled against the plan, and visible to clients", async () => {
    const { ada, bola, chidi, projectId, cement, sand } = await setup();
    expect((await ada.patch(`/api/projects/${projectId}/materials/${cement}`).send({ planned: 400 })).status).toBe(200);
    expect((await chidi.patch(`/api/projects/${projectId}/materials/${cement}`).send({ planned: 1 })).status).toBe(403);

    const first = await createEntry(bola, projectId, { date: "2026-12-14", materials: [{ materialId: cement, quantity: 120 }, { materialId: sand, quantity: 2.5 }] });
    await createEntry(bola, projectId, { date: "2026-12-16", materials: [{ materialId: cement, quantity: 80 }] });
    expect((await bola.put(`/api/projects/${projectId}/entries/${randomUUID()}`).send(entryBody({ materials: [{ materialId: randomUUID(), quantity: 1 }] }))).status).toBe(422);
    expect((await bola.put(`/api/projects/${projectId}/entries/${randomUUID()}`).send(entryBody({ materials: [{ materialId: cement, quantity: 1 }, { materialId: cement, quantity: 2 }] }))).status).toBe(400);

    const summary = await chidi.get(`/api/projects/${projectId}/materials`);
    const c = summary.body.materials.find((m: { name: string }) => m.name === "Cement");
    expect(c).toMatchObject({ planned: 400, delivered: 200 });
    expect(c.deliveries.map((d: { date: string; quantity: number; by: string }) => [d.date, d.quantity, d.by])).toEqual([
      ["2026-12-16", 80, "Bola"],
      ["2026-12-14", 120, "Bola"],
    ]);

    // The change feed carries the lines to other phones.
    const changes = await chidi.get(`/api/projects/${projectId}/changes?since=0`);
    expect(changes.body.entries.find((e: { id: string }) => e.id === first.id).materials).toHaveLength(2);
  });

  it("an edited quantity keeps the earlier one in the history, and deleted entries stop counting", async () => {
    const { bola, projectId, cement } = await setup();
    const entry = await createEntry(bola, projectId, { materials: [{ materialId: cement, quantity: 120 }] });
    const edited = await bola
      .put(`/api/projects/${projectId}/entries/${entry.id}`)
      .send(entryBody({ baseVersion: 1, materials: [{ materialId: cement, quantity: 100 }] }));
    expect(edited.status).toBe(200);
    expect(edited.body.entry).toMatchObject({ version: 2, materials: [{ materialId: cement, quantity: 100 }] });
    const history = await bola.get(`/api/projects/${projectId}/entries/${entry.id}/history`);
    expect(history.body.versions[0].materials).toEqual([{ materialId: cement, quantity: 120 }]);

    // An edit from an older app (no materials field) keeps the lines.
    await bola.put(`/api/projects/${projectId}/entries/${entry.id}`).send(entryBody({ baseVersion: 2, note: "Edited note" }));
    expect((await prisma.entryMaterial.findMany({ where: { entryId: entry.id } })).map((l) => l.quantity)).toEqual([100]);

    await bola.del(`/api/projects/${projectId}/entries/${entry.id}?baseVersion=3`);
    const summary = await bola.get(`/api/projects/${projectId}/materials`);
    expect(summary.body.materials.find((m: { name: string }) => m.name === "Cement").delivered).toBe(0);
  });

  it("managers add and rename materials; one with deliveries can't be removed", async () => {
    const { ada, bola, projectId, cement } = await setup();
    const added = await ada.post(`/api/projects/${projectId}/materials`).send({ name: "Roofing sheets", unit: "sheets", planned: 60 });
    expect(added.status).toBe(201);
    expect(added.body.materials.at(-1)).toMatchObject({ name: "Roofing sheets", planned: 60, position: 6 });
    expect((await ada.post(`/api/projects/${projectId}/materials`).send({ name: "Cement", unit: "bags" })).status).toBe(409);
    expect((await bola.post(`/api/projects/${projectId}/materials`).send({ name: "Paint", unit: "tins" })).status).toBe(403);

    await createEntry(bola, projectId, { materials: [{ materialId: cement, quantity: 5 }] });
    expect((await ada.del(`/api/projects/${projectId}/materials/${cement}`)).status).toBe(409);
    expect((await ada.patch(`/api/projects/${projectId}/materials/${cement}`).send({ name: "Cement (Dangote 42.5)" })).status).toBe(200);
    const sheets = added.body.materials.at(-1).id;
    expect((await ada.del(`/api/projects/${projectId}/materials/${sheets}`)).status).toBe(200);
  });

  it("a project with deliveries can still be deleted", async () => {
    const { ada, bola, projectId, cement } = await setup();
    await createEntry(bola, projectId, { materials: [{ materialId: cement, quantity: 5 }] });
    await prisma.projectMember.deleteMany({ where: { projectId, role: "CLIENT" } });
    expect((await ada.del(`/api/projects/${projectId}`)).status).toBe(204);
    expect(await prisma.projectMaterial.count()).toBe(0);
  });
});
