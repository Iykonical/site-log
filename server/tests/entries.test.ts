import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { addMember, createEntry, createProject, entryBody, resetDb, signUp } from "./helpers.ts";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("saving entries", () => {
  it("creates an entry with the phone's id", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const id = randomUUID();

    const res = await ada.put(`/api/projects/${projectId}/entries/${id}`).send(entryBody());
    expect(res.status).toBe(201);
    expect(res.body.entry).toMatchObject({
      id,
      projectId,
      date: "2026-12-15",
      version: 1,
      seq: 1,
      deletedAt: null,
      latitude: -1.9441,
      author: { id: ada.user.id, name: "Ada" },
      photos: [],
    });
    expect(res.body.entry.recordedAt).toBe("2026-12-15T07:30:00.000Z");
  });

  it("never duplicates an entry when the phone retries the create", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const id = randomUUID();
    await ada.put(`/api/projects/${projectId}/entries/${id}`).send(entryBody());

    // The first response was lost; the phone sends it again, with an edit made meanwhile.
    const retry = await ada.put(`/api/projects/${projectId}/entries/${id}`).send(entryBody({ note: "Slab poured." }));
    expect(retry.status).toBe(200);
    expect(retry.body.entry).toMatchObject({ note: "Slab poured.", version: 2 });
    expect(await prisma.entry.count()).toBe(1);
  });

  it("updates when the phone saw the latest version, and returns a conflict when it didn't", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    const url = `/api/projects/${projectId}/entries/${entry.id}`;

    const edit = await ada.put(url).send(entryBody({ note: "Edited on phone A", baseVersion: 1 }));
    expect(edit.status).toBe(200);
    expect(edit.body.entry.version).toBe(2);

    // Phone B still has version 1.
    const stale = await ada.put(url).send(entryBody({ note: "Edited on phone B", baseVersion: 1 }));
    expect(stale.status).toBe(409);
    expect(stale.body.entry).toMatchObject({ note: "Edited on phone A", version: 2 });
  });

  it("lets only one of several simultaneous edits of the same version win", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    const url = `/api/projects/${projectId}/entries/${entry.id}`;

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => ada.put(url).send(entryBody({ note: `Edit ${n}`, baseVersion: 1 }))),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
  });

  it("validates input", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const url = `/api/projects/${projectId}/entries/${randomUUID()}`;

    expect((await ada.put(url).send(entryBody({ note: "  " }))).status).toBe(400);
    expect((await ada.put(url).send(entryBody({ date: "2026-02-30" }))).status).toBe(400);
    expect((await ada.put(url).send(entryBody({ longitude: null }))).status).toBe(400);
    expect((await ada.put(url).send(entryBody({ latitude: 95 }))).status).toBe(400);
    expect((await ada.put(url).send(entryBody({ recordedAt: "yesterday" }))).status).toBe(400);
    // No location is fine (no GPS fix indoors).
    const noGps = await ada.put(url).send(entryBody({ latitude: null, longitude: null, accuracyM: null }));
    expect(noGps.status).toBe(201);
  });

  it("returns 404 when the phone edits an entry the server never had", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const res = await ada.put(`/api/projects/${projectId}/entries/${randomUUID()}`).send(entryBody({ baseVersion: 3 }));
    expect(res.status).toBe(404);
  });
});

describe("who can change entries", () => {
  it("lets supervisors edit only their own entries, and managers edit any", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const cy = await signUp("Cy");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob);
    await addMember(ada, projectId, cy);
    const bobs = await createEntry(bob, projectId);
    const url = `/api/projects/${projectId}/entries/${bobs.id}`;

    expect((await cy.put(url).send(entryBody({ baseVersion: 1 }))).status).toBe(403);
    expect((await cy.del(url)).status).toBe(403);
    expect((await ada.put(url).send(entryBody({ note: "Corrected by manager", baseVersion: 1 }))).status).toBe(200);
  });

  it("hides entries from non-members", async () => {
    const ada = await signUp("Ada");
    const eve = await signUp("Eve");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);

    expect((await eve.put(`/api/projects/${projectId}/entries/${randomUUID()}`).send(entryBody())).status).toBe(404);
    expect((await eve.del(`/api/projects/${projectId}/entries/${entry.id}`)).status).toBe(404);
    expect((await eve.get(`/api/projects/${projectId}/changes`)).status).toBe(404);
  });
});

describe("deleting entries", () => {
  it("leaves a tombstone, can be repeated, and blocks later edits", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    const url = `/api/projects/${projectId}/entries/${entry.id}`;

    expect((await ada.del(url)).status).toBe(204);
    expect((await ada.del(url)).status).toBe(204);

    const edit = await ada.put(url).send(entryBody({ baseVersion: 2 }));
    expect(edit.status).toBe(409);
    expect(edit.body.entry.deletedAt).not.toBeNull();
    expect((await ada.get("/api/projects")).body.projects[0].entryCount).toBe(0);
  });

  it("refuses to delete over an edit the phone hasn't seen", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const entry = await createEntry(ada, projectId);
    const url = `/api/projects/${projectId}/entries/${entry.id}`;
    await ada.put(url).send(entryBody({ note: "Newer", baseVersion: 1 }));

    expect((await ada.del(`${url}?baseVersion=1`)).status).toBe(409);
    expect((await ada.del(`${url}?baseVersion=2`)).status).toBe(204);
  });
});

describe("change feed", () => {
  it("returns changes after a cursor, in order, with deletions", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    const a = await createEntry(ada, projectId, { note: "A" });
    const b = await createEntry(ada, projectId, { note: "B" });

    const first = await ada.get(`/api/projects/${projectId}/changes`);
    expect(first.body.entries.map((e: { note: string }) => e.note)).toEqual(["A", "B"]);
    expect(first.body).toMatchObject({ cursor: 2, hasMore: false });

    // Nothing new since the cursor.
    const none = await ada.get(`/api/projects/${projectId}/changes?since=2`);
    expect(none.body).toEqual({ entries: [], cursor: 2, hasMore: false });

    await ada.put(`/api/projects/${projectId}/entries/${a.id}`).send(entryBody({ note: "A2", baseVersion: 1 }));
    await ada.del(`/api/projects/${projectId}/entries/${b.id}`);

    const next = await ada.get(`/api/projects/${projectId}/changes?since=2`);
    expect(next.body.entries.map((e: { id: string; deletedAt: string | null }) => [e.id, e.deletedAt !== null])).toEqual([
      [a.id, false],
      [b.id, true],
    ]);
    expect(next.body.cursor).toBe(4);
  });

  it("pages with limit and hasMore", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    for (let i = 0; i < 5; i++) await createEntry(ada, projectId, { note: `Entry ${i}` });

    const page1 = await ada.get(`/api/projects/${projectId}/changes?limit=2`);
    expect(page1.body).toMatchObject({ cursor: 2, hasMore: true });
    const page2 = await ada.get(`/api/projects/${projectId}/changes?since=2&limit=2`);
    const page3 = await ada.get(`/api/projects/${projectId}/changes?since=4&limit=2`);
    expect(page3.body).toMatchObject({ cursor: 5, hasMore: false });
    expect([...page1.body.entries, ...page2.body.entries, ...page3.body.entries]).toHaveLength(5);
  });

  it("numbers simultaneous changes without gaps or duplicates", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob);

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? ada : bob).put(`/api/projects/${projectId}/entries/${randomUUID()}`).send(entryBody()),
      ),
    );
    const res = await ada.get(`/api/projects/${projectId}/changes`);
    expect(res.body.entries.map((e: { seq: number }) => e.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("keeps each project's numbering separate", async () => {
    const ada = await signUp("Ada");
    const p1 = await createProject(ada, "One");
    const p2 = await createProject(ada, "Two");
    await createEntry(ada, p1);
    const inP2 = await createEntry(ada, p2);
    expect(inP2.seq).toBe(1);
  });
});
