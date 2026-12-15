import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import { addMember, createEntry, createProject, fakeJpeg, fakePng, resetDb, signUp, type TestUser } from "./helpers.ts";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const fileFor = (photoId: string) => join(env.UPLOAD_DIR, photoId);
const upload = (user: TestUser, entryId: string, photoId: string, data: Buffer, type = "image/jpeg") =>
  user.put(`/api/entries/${entryId}/photos/${photoId}`).set("Content-Type", type).send(data);

async function setup() {
  const ada = await signUp("Ada");
  const projectId = await createProject(ada);
  const entry = await createEntry(ada, projectId);
  return { ada, projectId, entry };
}

describe("photos", () => {
  it("uploads and downloads the same bytes, cacheable", async () => {
    const { ada, entry } = await setup();
    const photoId = randomUUID();
    const bytes = fakeJpeg();

    const up = await upload(ada, entry.id, photoId, bytes);
    expect(up.status).toBe(201);
    expect(up.body.photo).toEqual({ id: photoId, contentType: "image/jpeg", sizeBytes: bytes.length });

    const down = await ada.get(`/api/photos/${photoId}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(down.status).toBe(200);
    expect(down.headers["content-type"]).toBe("image/jpeg");
    expect(down.headers["cache-control"]).toContain("immutable");
    expect(Buffer.compare(down.body, bytes)).toBe(0);
  });

  it("treats a retried upload as a success without storing it twice", async () => {
    const { ada, entry } = await setup();
    const photoId = randomUUID();
    expect((await upload(ada, entry.id, photoId, fakeJpeg())).status).toBe(201);
    expect((await upload(ada, entry.id, photoId, fakeJpeg())).status).toBe(200);
    expect(await prisma.photo.count()).toBe(1);
  });

  it("survives two copies of the same upload arriving at once", async () => {
    const { ada, entry } = await setup();
    const photoId = randomUUID();
    const results = await Promise.all([upload(ada, entry.id, photoId, fakeJpeg()), upload(ada, entry.id, photoId, fakeJpeg())]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await prisma.photo.count()).toBe(1);
    // Whichever request lost, the stored file is still there.
    expect(existsSync(fileFor(photoId))).toBe(true);
  });

  it("rejects files that aren't the image type they claim", async () => {
    const { ada, entry } = await setup();
    expect((await upload(ada, entry.id, randomUUID(), Buffer.from("not an image at all"))).status).toBe(415);
    expect((await upload(ada, entry.id, randomUUID(), fakePng(), "image/jpeg")).status).toBe(415);
    expect((await upload(ada, entry.id, randomUUID(), fakePng(), "image/png")).status).toBe(201);
    const asJson = await ada.put(`/api/entries/${entry.id}/photos/${randomUUID()}`).send({ a: 1 });
    expect(asJson.status).toBe(415);
  });

  it("rejects photos over 8 MB", async () => {
    const { ada, entry } = await setup();
    const res = await upload(ada, entry.id, randomUUID(), fakeJpeg(9 * 1024 * 1024));
    expect(res.status).toBe(413);
  });

  it("shows up in the change feed with the entry", async () => {
    const { ada, projectId, entry } = await setup();
    const photoId = randomUUID();
    await upload(ada, entry.id, photoId, fakeJpeg());

    const res = await ada.get(`/api/projects/${projectId}/changes?since=${entry.seq}`);
    expect(res.body.entries).toHaveLength(1);
    expect(res.body.entries[0].photos.map((p: { id: string }) => p.id)).toEqual([photoId]);
    // A photo isn't an edit of the note, so it doesn't cause note conflicts.
    expect(res.body.entries[0].version).toBe(1);
  });

  it("keeps photos private to project members, and edits to the entry's author or a manager", async () => {
    const { ada, projectId, entry } = await setup();
    const bob = await signUp("Bob");
    const eve = await signUp("Eve");
    await addMember(ada, projectId, bob);
    const photoId = randomUUID();
    await upload(ada, entry.id, photoId, fakeJpeg());

    expect((await eve.get(`/api/photos/${photoId}`)).status).toBe(404);
    expect((await upload(eve, entry.id, randomUUID(), fakeJpeg())).status).toBe(404);
    expect((await bob.get(`/api/photos/${photoId}`)).status).toBe(200);
    expect((await upload(bob, entry.id, randomUUID(), fakeJpeg())).status).toBe(403);
    expect((await bob.del(`/api/photos/${photoId}`)).status).toBe(403);
  });

  it("deletes the file with the photo, and repeat deletes succeed", async () => {
    const { ada, entry } = await setup();
    const photoId = randomUUID();
    await upload(ada, entry.id, photoId, fakeJpeg());
    expect(existsSync(fileFor(photoId))).toBe(true);

    expect((await ada.del(`/api/photos/${photoId}`)).status).toBe(204);
    expect(existsSync(fileFor(photoId))).toBe(false);
    expect((await ada.del(`/api/photos/${photoId}`)).status).toBe(204);
  });

  it("deletes a project's photo files with the project", async () => {
    const { ada, projectId, entry } = await setup();
    const photoId = randomUUID();
    await upload(ada, entry.id, photoId, fakeJpeg());

    expect((await ada.del(`/api/projects/${projectId}`)).status).toBe(204);
    expect(existsSync(fileFor(photoId))).toBe(false);
    expect(await prisma.photo.count()).toBe(0);
  });

  it("won't add photos to a deleted entry", async () => {
    const { ada, projectId, entry } = await setup();
    await ada.del(`/api/projects/${projectId}/entries/${entry.id}`);
    expect((await upload(ada, entry.id, randomUUID(), fakeJpeg())).status).toBe(409);
  });
});
