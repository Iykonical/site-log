import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { addClient, addMember, createEntry, createProject, fakeJpeg, resetDb, signUp, testMailer, type TestUser } from "./helpers.ts";

// Clients' queries to the builder and their approvals of stage sign-offs.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

type Stage = { id: string; name: string; completedAt: string | null; approvals: { by: { name: string } }[] };

async function setup() {
  const ada = await signUp("Ada"); // manager
  const bola = await signUp("Bola"); // supervisor
  const projectId = await createProject(ada, "Riverside Apartments");
  await addMember(ada, projectId, bola);
  const chidi = await addClient(ada, projectId, "Chidi");
  const stages: Stage[] = (await ada.get(`/api/projects/${projectId}/stages`)).body.stages;
  return { ada, bola, chidi, projectId, foundation: stages[1]! };
}

async function signOff(manager: TestUser, projectId: string, stageId: string) {
  const entry = await createEntry(manager, projectId, { stageId });
  const photoId = randomUUID();
  await manager.put(`/api/entries/${entry.id}/photos/${photoId}`).set("Content-Type", "image/jpeg").send(fakeJpeg());
  const res = await manager.post(`/api/projects/${projectId}/stages/${stageId}/complete`).send({ photoIds: [photoId], note: "Slab poured" });
  expect(res.status).toBe(200);
  return entry;
}

const mailsTo = (email: string) => testMailer.sent.filter((m) => m.to === email);

describe("queries", () => {
  it("are asked by clients only, and email the managers but not supervisors", async () => {
    const { ada, bola, chidi, projectId, foundation } = await setup();
    const before = testMailer.sent.length;

    const res = await chidi
      .post(`/api/projects/${projectId}/queries`)
      .send({ body: "Why is the slab thinner on the east side?", stageId: foundation.id });
    expect(res.status).toBe(201);
    expect(res.body.query).toMatchObject({
      body: "Why is the slab thinner on the east side?",
      author: { name: "Chidi", isClient: true },
      stage: { id: foundation.id, name: "Foundation" },
      resolvedAt: null,
      replies: [],
    });

    const sent = testMailer.sent.slice(before);
    expect(sent.map((m) => m.to)).toEqual([ada.user.email]);
    expect(sent[0]!.subject).toBe("Chidi asked a question about Foundation (Riverside Apartments)");
    expect(sent[0]!.text).toContain("Why is the slab thinner on the east side?");

    expect((await ada.post(`/api/projects/${projectId}/queries`).send({ body: "Hi" })).status).toBe(403);
    expect((await bola.post(`/api/projects/${projectId}/queries`).send({ body: "Hi" })).status).toBe(403);
  });

  it("can point at an entry, but not at another project's stage or entry", async () => {
    const { ada, chidi, projectId } = await setup();
    const entry = await createEntry(ada, projectId);
    const other = await createProject(ada, "Other");
    const otherEntry = await createEntry(ada, other);
    const otherStage = (await ada.get(`/api/projects/${other}/stages`)).body.stages[0];

    const ok = await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "Which wall is this?", entryId: entry.id });
    expect(ok.status).toBe(201);
    expect(ok.body.query.entry).toMatchObject({ id: entry.id, date: "2026-12-15", deleted: false });
    // The email names the day as people write it, not as 2026-12-15.
    expect(mailsTo(ada.user.email).at(-1)!.subject).toBe("Chidi asked a question about the entry of 15 Dec 2026 (Riverside Apartments)");
    // Private answers: no phone, browser or proxy should keep a copy.
    expect((await chidi.get(`/api/projects/${projectId}/queries`)).headers["cache-control"]).toBe("private, no-store");
    expect((await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "x", entryId: otherEntry.id })).status).toBe(422);
    expect((await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "x", stageId: otherStage.id })).status).toBe(422);
    expect((await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "   " })).status).toBe(400);
  });

  it("are answered by the team, which emails the client; client replies email the managers", async () => {
    const { ada, bola, chidi, projectId } = await setup();
    const asked = (await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "When do windows arrive?" })).body.query;
    const url = `/api/projects/${projectId}/queries/${asked.id}`;

    const before = testMailer.sent.length;
    const answer = await bola.post(`${url}/replies`).send({ body: "Next Tuesday." });
    expect(answer.status).toBe(201);
    expect(answer.body.query.replies).toEqual([expect.objectContaining({ body: "Next Tuesday.", author: { id: bola.user.id, name: "Bola", isClient: false } })]);
    expect(testMailer.sent.slice(before).map((m) => m.to)).toEqual([chidi.user.email]);
    expect(mailsTo(chidi.user.email).at(-1)!.subject).toBe("Bola answered your question (Riverside Apartments)");

    const mid = testMailer.sent.length;
    expect((await chidi.post(`${url}/replies`).send({ body: "Thanks, morning or afternoon?" })).status).toBe(201);
    expect(testMailer.sent.slice(mid).map((m) => m.to)).toEqual([ada.user.email]);
  });

  it("are resolved by the asker or a manager, and a new reply reopens them", async () => {
    const { ada, bola, chidi, projectId } = await setup();
    const asked = (await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "Is the roof insulated?" })).body.query;
    const url = `/api/projects/${projectId}/queries/${asked.id}`;

    expect((await bola.post(`${url}/resolve`)).status).toBe(403);
    const resolved = await ada.post(`${url}/resolve`);
    expect(resolved.status).toBe(200);
    expect(resolved.body.query.resolvedBy).toEqual({ id: ada.user.id, name: "Ada" });

    const reopened = await chidi.post(`${url}/replies`).send({ body: "Not quite: which material?" });
    expect(reopened.body.query.resolvedAt).toBeNull();
    expect((await chidi.post(`${url}/resolve`)).status).toBe(200);
  });

  it("list open ones first, readable by everyone on the project and nobody else", async () => {
    const { ada, bola, chidi, projectId } = await setup();
    const first = (await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "First" })).body.query;
    await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "Second" });
    await ada.post(`/api/projects/${projectId}/queries/${first.id}/resolve`);
    await new Promise((r) => setTimeout(r, 5));
    await ada.post(`/api/projects/${projectId}/queries/${first.id}/replies`).send({ body: "Reopening" });
    const third = (await chidi.post(`/api/projects/${projectId}/queries`).send({ body: "Third" })).body.query;
    await ada.post(`/api/projects/${projectId}/queries/${third.id}/resolve`);

    for (const who of [ada, bola, chidi]) {
      const res = await who.get(`/api/projects/${projectId}/queries`);
      expect(res.status).toBe(200);
      expect(res.body.queries.map((q: { body: string }) => q.body)).toEqual(["First", "Second", "Third"]);
      expect(res.body.open).toBe(2);
    }
    const stranger = await signUp("Dayo");
    expect((await stranger.get(`/api/projects/${projectId}/queries`)).status).toBe(404);
    expect((await stranger.get(`/api/projects/${projectId}/queries/${first.id}`)).status).toBe(404);
    // A query id from another project isn't found here.
    const other = await createProject(ada, "Other");
    expect((await ada.get(`/api/projects/${other}/queries/${first.id}`)).status).toBe(404);
  });
});

describe("stage approvals", () => {
  it("are asked for by email when a stage is signed off", async () => {
    const { ada, chidi, projectId, foundation } = await setup();
    const before = testMailer.sent.length;
    await signOff(ada, projectId, foundation.id);
    const sent = testMailer.sent.slice(before);
    expect(sent.map((m) => m.to)).toEqual([chidi.user.email]);
    expect(sent[0]!.subject).toBe("Foundation is signed off (Riverside Apartments)");
    expect(sent[0]!.text).toContain("Their note: Slab poured");
  });

  it("are made by clients on signed-off stages only, once, and email the managers", async () => {
    const { ada, bola, chidi, projectId, foundation } = await setup();
    const url = `/api/projects/${projectId}/stages/${foundation.id}/approve`;
    expect((await chidi.post(url)).status).toBe(409); // not signed off yet

    await signOff(ada, projectId, foundation.id);
    const before = testMailer.sent.length;
    const res = await chidi.post(url);
    expect(res.status).toBe(200);
    const stage = res.body.stages.find((s: Stage) => s.id === foundation.id);
    expect(stage.approvals).toEqual([{ by: { id: chidi.user.id, name: "Chidi" }, at: expect.any(String) }]);
    expect(testMailer.sent.slice(before).map((m) => [m.to, m.subject])).toEqual([
      [ada.user.email, "Chidi approved Foundation (Riverside Apartments)"],
    ]);

    // Again: no second approval, no second email.
    const again = testMailer.sent.length;
    expect((await chidi.post(url)).status).toBe(200);
    expect(testMailer.sent.length).toBe(again);
    expect(await prisma.stageApproval.count()).toBe(1);

    expect((await ada.post(url)).status).toBe(403);
    expect((await bola.post(url)).status).toBe(403);
  });

  it("stop counting after a reopening, but stay on record", async () => {
    const { ada, chidi, projectId, foundation } = await setup();
    await signOff(ada, projectId, foundation.id);
    await chidi.post(`/api/projects/${projectId}/stages/${foundation.id}/approve`);
    await ada.post(`/api/projects/${projectId}/stages/${foundation.id}/reopen`).send({ reason: "Cracks found" });

    const stages: Stage[] = (await chidi.get(`/api/projects/${projectId}/stages`)).body.stages;
    expect(stages.find((s) => s.id === foundation.id)!.approvals).toEqual([]);

    const photoId = (await prisma.photo.findFirstOrThrow()).id;
    await ada.post(`/api/projects/${projectId}/stages/${foundation.id}/complete`).send({ photoIds: [photoId] });
    const after: Stage[] = (await chidi.get(`/api/projects/${projectId}/stages`)).body.stages;
    expect(after.find((s) => s.id === foundation.id)!.approvals).toEqual([]);
    expect(await prisma.stageApproval.count()).toBe(1);
  });
});
