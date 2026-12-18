import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { DEFAULT_STAGES } from "../src/lib/stages.ts";
import { addMember, app, createEntry, createProject, entryBody, fakeJpeg, lastCode, resetDb, signUp, type TestUser } from "./helpers.ts";

// Week 3: building stages, planned durations, and sign-off with photos.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

type Stage = {
  id: string;
  name: string;
  position: number;
  plannedDays: number | null;
  completedAt: string | null;
  completedBy: { id: string; name: string } | null;
  completionNote: string;
  closingPhotoIds: string[];
  entryCount: number;
  firstEntryOn: string | null;
  lastEntryOn: string | null;
};

async function stagesOf(user: TestUser, projectId: string): Promise<Stage[]> {
  const res = await user.get(`/api/projects/${projectId}/stages`);
  expect(res.status).toBe(200);
  return res.body.stages;
}

async function photo(user: TestUser, entryId: string) {
  const id = randomUUID();
  const res = await user.put(`/api/entries/${entryId}/photos/${id}`).set("Content-Type", "image/jpeg").send(fakeJpeg());
  expect(res.status).toBe(201);
  return id;
}

async function setup() {
  const ada = await signUp("Ada");
  const bola = await signUp("Bola");
  const projectId = await createProject(ada);
  await addMember(ada, projectId, bola);
  const [, foundation, , blockwork] = await stagesOf(ada, projectId);
  return { ada, bola, projectId, foundation: foundation!, blockwork: blockwork! };
}

describe("stages", () => {
  it("start from the default list on a new project", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const stages = await stagesOf(ada, projectId);
    expect(stages.map((s) => s.name)).toEqual(DEFAULT_STAGES);
    expect(stages.map((s) => s.position)).toEqual(DEFAULT_STAGES.map((_, i) => i + 1));
    expect(stages[0]).toMatchObject({
      plannedDays: null,
      completedAt: null,
      entryCount: 0,
      firstEntryOn: null,
      lastEvent: null,
      eventCount: 0,
    });
    // Also on the project itself, which is how phones get them.
    expect((await ada.get(`/api/projects/${projectId}`)).body.project.stages).toHaveLength(DEFAULT_STAGES.length);
  });

  it("are edited, added, reordered and removed by managers only", async () => {
    const { ada, bola, projectId, foundation } = await setup();
    const base = `/api/projects/${projectId}/stages`;

    expect((await bola.patch(`${base}/${foundation.id}`).send({ plannedDays: 14 })).status).toBe(403);
    expect((await bola.post(base).send({ name: "Fence" })).status).toBe(403);

    let res = await ada.patch(`${base}/${foundation.id}`).send({ name: "Foundation and footings", plannedDays: 14 });
    expect(res.status).toBe(200);
    expect(res.body.stages[1]).toMatchObject({ name: "Foundation and footings", plannedDays: 14 });

    res = await ada.post(base).send({ name: "Fence and gate", plannedDays: 10 });
    expect(res.status).toBe(201);
    const fence = res.body.stages.at(-1);
    expect(fence).toMatchObject({ name: "Fence and gate", position: 12 });

    res = await ada.post(`${base}/${fence.id}/move`).send({ direction: "up" });
    expect(res.body.stages.map((s: Stage) => s.name).slice(-2)).toEqual(["Fence and gate", "External works"]);
    // Moving the first stage up changes nothing.
    res = await ada.post(`${base}/${res.body.stages[0].id}/move`).send({ direction: "up" });
    expect(res.body.stages[0].name).toBe(DEFAULT_STAGES[0]);

    res = await ada.del(`${base}/${fence.id}`);
    expect(res.status).toBe(200);
    expect(res.body.stages).toHaveLength(DEFAULT_STAGES.length);

    expect((await ada.patch(`${base}/${foundation.id}`).send({ plannedDays: 0 })).status).toBe(400);
    expect((await ada.post(base).send({ name: "  " })).status).toBe(400);
  });

  it("can't be removed once something was logged against them, even if deleted", async () => {
    const { ada, projectId, foundation } = await setup();
    const entry = await createEntry(ada, projectId, { stageId: foundation.id });
    await ada.del(`/api/projects/${projectId}/entries/${entry.id}`);
    const res = await ada.del(`/api/projects/${projectId}/stages/${foundation.id}`);
    expect(res.status).toBe(409);
  });

  it("aren't reachable from another project", async () => {
    const { ada, foundation } = await setup();
    const other = await createProject(ada, "Other");
    expect((await ada.patch(`/api/projects/${other}/stages/${foundation.id}`).send({ plannedDays: 3 })).status).toBe(404);
  });
});

describe("entries and stages", () => {
  it("record the stage, count entries, and give the first and last site days", async () => {
    const { ada, bola, projectId, foundation } = await setup();
    await createEntry(bola, projectId, { stageId: foundation.id, date: "2026-12-10" });
    await createEntry(bola, projectId, { stageId: foundation.id, date: "2026-12-14" });
    const deleted = await createEntry(bola, projectId, { stageId: foundation.id, date: "2026-12-20" });
    await bola.del(`/api/projects/${projectId}/entries/${deleted.id}`);
    await createEntry(bola, projectId); // no stage: an older app version

    const stage = (await stagesOf(ada, projectId))[1]!;
    expect(stage).toMatchObject({ entryCount: 2, firstEntryOn: "2026-12-10", lastEntryOn: "2026-12-14" });
  });

  it("refuse a stage from another project", async () => {
    const { ada, projectId } = await setup();
    const other = await createProject(ada, "Other");
    const [otherStage] = await stagesOf(ada, other);
    const res = await ada
      .put(`/api/projects/${projectId}/entries/${randomUUID()}`)
      .send(entryBody({ stageId: otherStage!.id }));
    expect(res.status).toBe(422);
  });

  it("keep the stage when an older app edits without one, and record a stage change in history", async () => {
    const { ada, projectId, foundation, blockwork } = await setup();
    const entry = await createEntry(ada, projectId, { stageId: foundation.id });
    const url = `/api/projects/${projectId}/entries/${entry.id}`;

    let res = await ada.put(url).send({ ...entryBody(), baseVersion: 1 });
    expect(res.body.entry).toMatchObject({ stageId: foundation.id, editCount: 0 });

    res = await ada.put(url).send({ ...entryBody(), stageId: blockwork.id, baseVersion: 2 });
    expect(res.body.entry).toMatchObject({ stageId: blockwork.id, editCount: 1 });
    expect((await ada.get(`${url}/history`)).body.versions[0].stageId).toBe(foundation.id);
  });
});

describe("sign-off", () => {
  it("needs a manager and photos from the stage's own entries", async () => {
    const { ada, bola, projectId, foundation, blockwork } = await setup();
    const inStage = await createEntry(bola, projectId, { stageId: foundation.id });
    const elsewhere = await createEntry(bola, projectId, { stageId: blockwork.id });
    const good = await photo(bola, inStage.id);
    const wrongStage = await photo(bola, elsewhere.id);
    const url = `/api/projects/${projectId}/stages/${foundation.id}/complete`;

    expect((await bola.post(url).send({ photoIds: [good] })).status).toBe(403);
    expect((await ada.post(url).send({ photoIds: [] })).status).toBe(400);
    expect((await ada.post(url).send({ photoIds: [wrongStage] })).status).toBe(422);
    expect((await ada.post(url).send({ photoIds: [randomUUID()] })).status).toBe(422);

    const res = await ada.post(url).send({ photoIds: [good, good], note: "Footings inspected by the engineer." });
    expect(res.status).toBe(200);
    expect(res.body.stages[1]).toMatchObject({
      completedBy: { id: ada.user.id, name: "Ada" },
      completionNote: "Footings inspected by the engineer.",
      closingPhotoIds: [good],
    });
    expect(res.body.stages[1].completedAt).not.toBeNull();

    expect((await ada.post(url).send({ photoIds: [good] })).status).toBe(409);
  });

  it("won't use photos from a deleted entry", async () => {
    const { ada, projectId, foundation } = await setup();
    const entry = await createEntry(ada, projectId, { stageId: foundation.id });
    const id = await photo(ada, entry.id);
    await ada.del(`/api/projects/${projectId}/entries/${entry.id}`);
    const res = await ada.post(`/api/projects/${projectId}/stages/${foundation.id}/complete`).send({ photoIds: [id] });
    expect(res.status).toBe(422);
  });

  it("protects the sign-off photos' entry from deletion until the stage is reopened", async () => {
    const { ada, bola, projectId, foundation } = await setup();
    const entry = await createEntry(bola, projectId, { stageId: foundation.id });
    const id = await photo(bola, entry.id);
    const stageUrl = `/api/projects/${projectId}/stages/${foundation.id}`;
    await ada.post(`${stageUrl}/complete`).send({ photoIds: [id] });

    const refused = await ada.del(`/api/projects/${projectId}/entries/${entry.id}`);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toContain("Foundation");

    expect((await bola.post(`${stageUrl}/reopen`).send({ reason: "Mistake" })).status).toBe(403);
    expect((await ada.post(`${stageUrl}/reopen`).send({ reason: "" })).status).toBe(400);
    const reopened = await ada.post(`${stageUrl}/reopen`).send({ reason: "Engineer asked for extra footing on the east side" });
    expect(reopened.status).toBe(200);
    expect(reopened.body.stages[1]).toMatchObject({ completedAt: null, completedBy: null, closingPhotoIds: [] });
    // The reopening stays visible on the stage itself, with its reason.
    expect(reopened.body.stages[1]).toMatchObject({
      eventCount: 2,
      lastEvent: { kind: "REOPENED", note: "Engineer asked for extra footing on the east side", by: { name: "Ada" } },
    });
    expect((await ada.post(`${stageUrl}/reopen`).send({ reason: "Again" })).status).toBe(409);

    expect((await ada.del(`/api/projects/${projectId}/entries/${entry.id}`)).status).toBe(204);
  });

  it("keeps every sign-off and reopening, readable by clients", async () => {
    const { ada, projectId, foundation } = await setup();
    const entry = await createEntry(ada, projectId, { stageId: foundation.id });
    const id = await photo(ada, entry.id);
    const stageUrl = `/api/projects/${projectId}/stages/${foundation.id}`;
    await ada.post(`${stageUrl}/complete`).send({ photoIds: [id], note: "Done" });
    await ada.post(`${stageUrl}/reopen`).send({ reason: "Cracks found" });
    await ada.post(`${stageUrl}/complete`).send({ photoIds: [id], note: "Repaired" });

    const invite = await ada.post(`/api/projects/${projectId}/invites`);
    const token = invite.body.invite.path.split("#invite=")[1];
    const started = await request(app)
      .post(`/api/invites/${token}/accept`)
      .send({ name: "Chidi", email: "chidi@client.test", password: "password123" });
    const accepted = await request(app)
      .post("/api/auth/web/challenge/verify")
      .send({ challengeId: started.body.challenge.id, code: lastCode("chidi@client.test") });
    const events = await request(app)
      .get(`${stageUrl}/events`)
      .set("Authorization", `Bearer ${accepted.body.accessToken}`);
    expect(events.status).toBe(200);
    expect(events.body.events.map((e: { kind: string; note: string }) => [e.kind, e.note])).toEqual([
      ["COMPLETED", "Done"],
      ["REOPENED", "Cracks found"],
      ["COMPLETED", "Repaired"],
    ]);
    // Clients can't sign off.
    const clientTry = await request(app)
      .post(`${stageUrl}/reopen`)
      .set("Authorization", `Bearer ${accepted.body.accessToken}`)
      .send({ reason: "I disagree" });
    expect(clientTry.status).toBe(403);
  });

  it("only one of two simultaneous sign-offs wins", async () => {
    const { ada, projectId, foundation } = await setup();
    const entry = await createEntry(ada, projectId, { stageId: foundation.id });
    const id = await photo(ada, entry.id);
    const url = `/api/projects/${projectId}/stages/${foundation.id}/complete`;
    const statuses = (await Promise.all([ada.post(url).send({ photoIds: [id] }), ada.post(url).send({ photoIds: [id] })]))
      .map((r) => r.status)
      .sort();
    expect(statuses).toEqual([200, 409]);
    expect(await prisma.stageEvent.count()).toBe(1);
  });
});
