import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  deleteEntry,
  discardFailed,
  getEntry,
  keepMine,
  listEntries,
  listProjects,
  retryFailed,
  takeTheirs,
} from "../../../app/src/sync/store.ts";
import { addMember, createProject, resetDb, signUp, type TestUser } from "../helpers.ts";
import { phone } from "./phone.ts";

let manager: TestUser;
let supervisor: TestUser;
let projectId: string;

beforeEach(async () => {
  await resetDb();
  manager = await signUp("Amaka");
  supervisor = await signUp("Jean");
  projectId = await createProject(manager);
  await addMember(manager, projectId, supervisor);
});

const serverEntries = async (user = manager) => {
  const res = await user.get(`/api/projects/${projectId}/changes?since=0&limit=500`);
  return res.body.entries as { id: string; note: string; version: number; deletedAt: string | null; photos: { id: string }[] }[];
};
const outboxSize = async (db: Awaited<ReturnType<typeof phone>>["db"]) =>
  (await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM outbox"))!.n;

describe("saving offline", () => {
  it("keeps the entry on the phone and sends it with its photos once back online", async () => {
    const p = await phone(supervisor);
    await p.sync(); // first sync loads the project list
    p.sw.offline = true;
    const draft = p.draft(projectId);
    const photos = [p.takePhoto(), p.takePhoto()];
    await p.save(draft, photos);

    const offline = await p.sync();
    expect(offline.stoppedBy).toBe("offline");
    expect((await getEntry(p.db, draft.id))?.status).toBe("pending");
    expect(await outboxSize(p.db)).toBe(3);
    expect(await serverEntries()).toHaveLength(0);

    p.sw.offline = false;
    const online = await p.sync();
    expect(online.stoppedBy).toBeUndefined();
    const [onServer] = await serverEntries();
    expect(onServer?.id).toBe(draft.id);
    expect(onServer?.photos.map((x) => x.id).sort()).toEqual(photos.map((x) => x.id).sort());
    const local = await getEntry(p.db, draft.id);
    expect(local).toMatchObject({ status: "synced", serverVersion: 1 });
    expect(local?.photos.every((x) => x.uploaded === 1)).toBe(true);
    expect(await outboxSize(p.db)).toBe(0);
    // The entry went before its photos.
    expect(p.log.findIndex((l) => l.startsWith("PUT"))).toBeLessThan(p.log.findIndex((l) => l.startsWith("UPLOAD")));
  });

  it("sends several offline edits of one entry as a single request", async () => {
    const p = await phone(supervisor);
    await p.sync();
    p.sw.offline = true;
    const draft = p.draft(projectId);
    await p.save(draft);
    await p.save({ ...draft, note: "Edit 1" });
    await p.save({ ...draft, note: "Edit 2" });
    p.sw.offline = false;
    p.log.length = 0;
    await p.sync();
    expect(p.log.filter((l) => l.startsWith("PUT"))).toHaveLength(1);
    expect((await serverEntries())[0]).toMatchObject({ note: "Edit 2", version: 1 });
  });

  it("shows the project list and timeline from the phone's copy while offline", async () => {
    const p = await phone(supervisor);
    await p.save(p.draft(projectId)); // project unknown locally yet; still saved
    await p.sync();
    p.sw.offline = true;
    expect((await listProjects(p.db)).map((x) => x.id)).toEqual([projectId]);
    expect(await listEntries(p.db, projectId)).toHaveLength(1);
  });
});

describe("lost responses (the server acted, the phone never heard back)", () => {
  it("doesn't duplicate an entry when the create's response is lost", async () => {
    const p = await phone(supervisor);
    await p.sync();
    const draft = p.draft(projectId);
    await p.save(draft, [p.takePhoto()]);
    p.sw.loseResponseOf = /^PUT /;
    expect((await p.sync()).stoppedBy).toBe("offline");
    await p.sync();
    const entries = await serverEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.photos).toHaveLength(1);
    expect((await getEntry(p.db, draft.id))?.status).toBe("synced");
  });

  it("doesn't report a conflict when an edit's response is lost", async () => {
    const p = await phone(supervisor);
    const draft = p.draft(projectId);
    await p.save(draft);
    await p.sync();
    await p.save({ ...draft, note: "Corrected: slab poured on level 3." });
    p.sw.loseResponseOf = /^PUT /;
    await p.sync(); // server now v2, phone still thinks v1
    await p.sync(); // resend with baseVersion 1 -> 409 whose copy matches ours
    const local = await getEntry(p.db, draft.id);
    expect(local).toMatchObject({ status: "synced", serverVersion: 2, note: "Corrected: slab poured on level 3." });
  });

  it("doesn't re-upload a photo whose upload response was lost", async () => {
    const p = await phone(supervisor);
    await p.sync();
    await p.save(p.draft(projectId), [p.takePhoto()]);
    p.sw.loseResponseOf = /^UPLOAD /;
    await p.sync();
    await p.sync();
    expect((await serverEntries())[0]?.photos).toHaveLength(1);
    expect(await outboxSize(p.db)).toBe(0);
  });
});

describe("pulling other people's changes", () => {
  it("receives new, edited and deleted entries, in pages", async () => {
    const mine = await phone(manager);
    const theirs = await phone(supervisor);
    const drafts = [0, 1, 2].map((i) => theirs.draft(projectId, { note: `Note ${i}` }));
    for (const d of drafts) await theirs.save(d, [theirs.takePhoto()]);
    await theirs.sync();

    expect((await mine.sync(2)).pulled).toBe(3);
    const pulled = await listEntries(mine.db, projectId);
    expect(pulled).toHaveLength(3);
    // Photos are known by id; the file is on the server, not this phone.
    expect(pulled[0]?.photos[0]).toMatchObject({ uploaded: 1, localUri: null });

    await theirs.save({ ...drafts[0]!, note: "Note 0, edited" });
    await deleteEntry(theirs.db, drafts[1]!.id);
    await theirs.sync();
    await mine.sync(2);
    const after = await listEntries(mine.db, projectId);
    expect(after.map((e) => e.note).sort()).toEqual(["Note 0, edited", "Note 2"]);
  });

  it("drops a project (and its queued changes) when the user is removed from it", async () => {
    const p = await phone(supervisor);
    await p.sync();
    expect(await listProjects(p.db)).toHaveLength(1);
    await manager.del(`/api/projects/${projectId}/members/${supervisor.user.id}`).expect(204);
    await p.sync();
    expect(await listProjects(p.db)).toHaveLength(0);
  });
});

describe("conflicts", () => {
  async function editedOnBothPhones() {
    const a = await phone(manager);
    const b = await phone(manager); // same user, second device
    const draft = a.draft(projectId, { note: "Original" });
    const photo = a.takePhoto();
    await a.save(draft);
    await a.sync();
    await b.sync();
    await b.save({ ...draft, note: "Edited on tablet" });
    await b.sync(); // server v2
    a.sw.offline = true;
    await a.save({ ...draft, note: "Edited on phone" }, [photo]);
    a.sw.offline = false;
    await a.sync();
    return { a, draft, photo };
  }

  it("detects it, keeps both versions, and holds the entry's photo uploads", async () => {
    const { a, draft, photo } = await editedOnBothPhones();
    const local = await getEntry(a.db, draft.id);
    expect(local?.status).toBe("conflict");
    expect(local?.note).toBe("Edited on phone");
    expect(JSON.parse(local!.conflictJson!)).toMatchObject({ note: "Edited on tablet", version: 2 });
    expect((await serverEntries())[0]?.photos).toHaveLength(0);
    expect(await a.db.first("SELECT seq FROM outbox WHERE photoId = ?", [photo.id])).not.toBeNull();
  });

  it("keep mine: sends my version on top of theirs, then the photo", async () => {
    const { a, draft } = await editedOnBothPhones();
    await keepMine(a.db, draft.id, randomUUID);
    await a.sync();
    const [onServer] = await serverEntries();
    expect(onServer).toMatchObject({ note: "Edited on phone", version: 3 });
    expect(onServer?.photos).toHaveLength(1);
    expect((await getEntry(a.db, draft.id))?.status).toBe("synced");
  });

  it("use theirs: takes the server's version and drops my edit", async () => {
    const { a, draft } = await editedOnBothPhones();
    await takeTheirs(a.db, draft.id);
    await a.sync();
    expect(await getEntry(a.db, draft.id)).toMatchObject({ status: "synced", note: "Edited on tablet", serverVersion: 2 });
    expect((await serverEntries())[0]).toMatchObject({ note: "Edited on tablet", version: 2 });
  });

  it("an entry deleted on the server while I edited it: keep mine saves it as a new entry", async () => {
    const a = await phone(supervisor);
    const draft = a.draft(projectId);
    await a.save(draft);
    await a.sync();
    a.sw.offline = true;
    const photo = a.takePhoto();
    await a.save({ ...draft, note: "Rebar delivered" }, [photo]);
    await manager.del(`/api/projects/${projectId}/entries/${draft.id}`).expect(204);
    a.sw.offline = false;
    await a.sync();

    const local = await getEntry(a.db, draft.id);
    expect(local?.status).toBe("conflict"); // not silently lost
    expect(JSON.parse(local!.conflictJson!).deletedAt).not.toBeNull();

    await keepMine(a.db, draft.id, randomUUID);
    await a.sync();
    const live = (await serverEntries()).filter((e) => !e.deletedAt);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ note: "Rebar delivered" });
    expect(live[0]?.id).not.toBe(draft.id);
    expect(live[0]?.photos).toHaveLength(1);
    expect(await getEntry(a.db, draft.id)).toBeNull();
    expect(await listEntries(a.db, projectId)).toHaveLength(1);
  });
});

describe("deleting", () => {
  it("removes an entry that never reached the server without contacting it", async () => {
    const p = await phone(supervisor);
    p.sw.offline = true;
    const draft = p.draft(projectId);
    const photo = p.takePhoto();
    await p.save(draft, [photo]);
    const files = await deleteEntry(p.db, draft.id);
    expect(files).toEqual([photo.localUri]);
    expect(await outboxSize(p.db)).toBe(0);
  });

  it("hides a synced entry at once and deletes it on the server at the next sync", async () => {
    const p = await phone(supervisor);
    const draft = p.draft(projectId);
    await p.save(draft);
    await p.sync();
    p.sw.offline = true;
    await deleteEntry(p.db, draft.id);
    expect(await listEntries(p.db, projectId)).toHaveLength(0);
    p.sw.offline = false;
    await p.sync();
    expect((await serverEntries())[0]?.deletedAt).not.toBeNull();
    expect(await getEntry(p.db, draft.id)).toBeNull();
  });
});

describe("errors", () => {
  it("keeps changes queued through server errors and retries them later", async () => {
    const p = await phone(supervisor);
    await p.sync();
    await p.save(p.draft(projectId));
    p.sw.failWith = { match: /^PUT /, status: 503 };
    const result = await p.sync();
    expect(result.stoppedBy).toBe("error");
    const [item] = await p.db.all<{ attempts: number }>("SELECT attempts FROM outbox");
    expect(item?.attempts).toBe(1);
    await p.sync();
    expect(await serverEntries()).toHaveLength(1);
  });

  it("retrying a refused new entry sends it before its photos", async () => {
    const p = await phone(supervisor);
    await p.sync();
    const draft = p.draft(projectId);
    await p.save(draft, [p.takePhoto()]);
    p.sw.failWith = { match: /^PUT /, status: 422 };
    await p.sync();
    expect(await getEntry(p.db, draft.id)).toMatchObject({ status: "failed", serverVersion: null });

    await retryFailed(p.db, draft.id);
    p.log.length = 0;
    await p.sync();
    expect(p.log.filter((l) => !l.startsWith("GET")).map((l) => l.split(" ")[0])).toEqual(["PUT", "UPLOAD"]);
    expect((await serverEntries())[0]?.photos).toHaveLength(1);
    expect((await getEntry(p.db, draft.id))?.status).toBe("synced");
  });

  it("marks a change the server refuses as failed, without blocking other entries", async () => {
    const managerPhone = await phone(manager);
    const supPhone = await phone(supervisor);
    const managersEntry = managerPhone.draft(projectId, { note: "Manager's entry" });
    await managerPhone.save(managersEntry);
    await managerPhone.sync();
    await supPhone.sync();

    // A supervisor may only edit their own entries: the server answers 403.
    await supPhone.save({ ...managersEntry, note: "Supervisor's edit" });
    const own = supPhone.draft(projectId, { note: "Supervisor's own" });
    await supPhone.save(own);
    await supPhone.sync();

    expect(await getEntry(supPhone.db, managersEntry.id)).toMatchObject({ status: "failed" });
    expect((await getEntry(supPhone.db, managersEntry.id))?.error).toBeTruthy();
    expect(await getEntry(supPhone.db, own.id)).toMatchObject({ status: "synced" });

    // Retrying fails the same way; discarding restores the server's copy.
    await retryFailed(supPhone.db, managersEntry.id);
    await supPhone.sync();
    expect((await getEntry(supPhone.db, managersEntry.id))?.status).toBe("failed");
    await discardFailed(supPhone.db, managersEntry.id);
    await supPhone.sync();
    expect(await getEntry(supPhone.db, managersEntry.id)).toMatchObject({ status: "synced", note: "Manager's entry" });
  });
});
