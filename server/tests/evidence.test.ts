import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import { addMember, createEntry, createProject, fakeJpeg, resetDb, signUp, type TestUser } from "./helpers.ts";

// Week 1 of the trust layer: site location, fake-GPS flag, server-received time,
// and photo fingerprints.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const SITE = { latitude: 6.4474, longitude: 3.4723, radiusM: 150 };
const upload = (user: TestUser, entryId: string, photoId: string, data: Buffer) =>
  user.put(`/api/entries/${entryId}/photos/${photoId}`).set("Content-Type", "image/jpeg").send(data);

describe("site location", () => {
  it("is set by a manager and returned in the project list and detail", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);

    expect((await ada.get("/api/projects")).body.projects[0].site).toBeNull();
    const res = await ada.patch(`/api/projects/${projectId}`).send({ site: SITE });
    expect(res.status).toBe(200);
    expect(res.body.project.site).toEqual(SITE);

    expect((await ada.get("/api/projects")).body.projects[0].site).toEqual(SITE);
    expect((await ada.get(`/api/projects/${projectId}`)).body.project.site).toEqual(SITE);
  });

  it("can be cleared, and isn't touched by a rename", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    await ada.patch(`/api/projects/${projectId}`).send({ site: SITE });

    const renamed = await ada.patch(`/api/projects/${projectId}`).send({ name: "Lekki Phase 2" });
    expect(renamed.body.project.site).toEqual(SITE);

    const cleared = await ada.patch(`/api/projects/${projectId}`).send({ site: null });
    expect(cleared.body.project.site).toBeNull();
  });

  it("can't be set by a supervisor", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob);
    expect((await bob.patch(`/api/projects/${projectId}`).send({ site: SITE })).status).toBe(403);
  });

  it("rejects impossible coordinates and radii", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    for (const site of [
      { ...SITE, latitude: 91 },
      { ...SITE, longitude: -181 },
      { ...SITE, radiusM: 10 },
      { ...SITE, radiusM: 50_000 },
      { latitude: SITE.latitude, longitude: SITE.longitude },
    ]) {
      expect((await ada.patch(`/api/projects/${projectId}`).send({ site })).status).toBe(400);
    }
  });
});

describe("entry evidence fields", () => {
  it("stores the fake-GPS flag, which older app versions leave out", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const faked = await createEntry(ada, projectId, { mockedLocation: true });
    const older = await createEntry(ada, projectId);

    const { body } = await ada.get(`/api/projects/${projectId}/changes`);
    const byId = new Map(body.entries.map((e: { id: string; mockedLocation: boolean }) => [e.id, e.mockedLocation]));
    expect(byId.get(faked.id)).toBe(true);
    expect(byId.get(older.id)).toBe(false);
  });

  it("returns when the server received the entry, separate from the phone's time", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    // A phone claiming a time months ago: the server's own time still shows today.
    const before = Date.now();
    await createEntry(ada, projectId, { recordedAt: "2026-01-01T08:00:00Z" });
    const [entry] = (await ada.get(`/api/projects/${projectId}/changes`)).body.entries;
    expect(entry.recordedAt).toBe("2026-01-01T08:00:00.000Z");
    expect(new Date(entry.createdAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("keeps the first received time when the entry is edited", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    const first = (await ada.get(`/api/projects/${projectId}/changes`)).body.entries[0].createdAt;

    const edit = await ada
      .put(`/api/projects/${projectId}/entries/${entry.id}`)
      .send({ ...{ date: "2026-12-15", note: "Edited", recordedAt: "2026-12-15T09:30:00Z" }, baseVersion: 1 });
    expect(edit.status).toBe(200);
    expect(edit.body.entry.createdAt).toBe(first);
  });
});

describe("photo fingerprints", () => {
  async function setup() {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    return { ada, projectId, entry };
  }

  it("rejects the same image uploaded again as a new photo, leaving no file behind", async () => {
    const { ada, projectId, entry } = await setup();
    const bytes = fakeJpeg();
    expect((await upload(ada, entry.id, randomUUID(), bytes)).status).toBe(201);

    const later = await createEntry(ada, projectId);
    const copyId = randomUUID();
    const res = await upload(ada, later.id, copyId, bytes);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/already uploaded/);
    expect(await prisma.photo.count()).toBe(1);
    expect(existsSync(join(env.UPLOAD_DIR, copyId))).toBe(false);
  });

  it("rejects it on another project too, even from another account", async () => {
    const { ada, entry } = await setup();
    const bytes = fakeJpeg();
    await upload(ada, entry.id, randomUUID(), bytes);

    const bob = await signUp("Bob");
    const otherProject = await createProject(bob, "Other site");
    const otherEntry = await createEntry(bob, otherProject);
    expect((await upload(bob, otherEntry.id, randomUUID(), bytes)).status).toBe(422);
  });

  it("still treats a retry of the same upload as success", async () => {
    const { ada, entry } = await setup();
    const photoId = randomUUID();
    const bytes = fakeJpeg();
    expect((await upload(ada, entry.id, photoId, bytes)).status).toBe(201);
    expect((await upload(ada, entry.id, photoId, bytes)).status).toBe(200);
  });

  it("lets only one of two copies arriving at once under different ids through", async () => {
    const { ada, entry } = await setup();
    const bytes = fakeJpeg();
    const ids = [randomUUID(), randomUUID()];
    const results = await Promise.all(ids.map((id) => upload(ada, entry.id, id, bytes)));

    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await prisma.photo.count()).toBe(1);
    // The winner's file is kept; the loser's is removed.
    const kept = ids.filter((id) => existsSync(join(env.UPLOAD_DIR, id)));
    expect(kept).toHaveLength(1);
    expect((await prisma.photo.findFirstOrThrow()).id).toBe(kept[0]);
  });

  it("frees a deleted entry's photos for reuse, as when keeping my version after a conflict", async () => {
    const { ada, projectId, entry } = await setup();
    const bytes = fakeJpeg();
    await upload(ada, entry.id, randomUUID(), bytes);
    expect((await ada.del(`/api/projects/${projectId}/entries/${entry.id}`)).status).toBe(204);

    const replacement = await createEntry(ada, projectId);
    expect((await upload(ada, replacement.id, randomUUID(), bytes)).status).toBe(201);
  });

  it("stores the fingerprint", async () => {
    const { ada, entry } = await setup();
    const photoId = randomUUID();
    await upload(ada, entry.id, photoId, fakeJpeg());
    expect((await prisma.photo.findUniqueOrThrow({ where: { id: photoId } })).sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
