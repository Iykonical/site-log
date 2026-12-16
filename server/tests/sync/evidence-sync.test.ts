import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../../../app/src/sync/db.ts";
import { getEntry, getProject } from "../../../app/src/sync/store.ts";
import { siteOf } from "../../../app/src/sync/types.ts";
import { addMember, createProject, resetDb, signUp, type TestUser } from "../helpers.ts";
import { openNodeDb } from "./node-db.ts";
import { phone } from "./phone.ts";

// Week 1 evidence fields on the phone: the local database upgrade, and site location,
// fake-GPS flag, received time and duplicate photos through a real sync.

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

describe("local database upgrade", () => {
  it("upgrades a phone on the first schema without losing its unsent entries", async () => {
    const db = openNodeDb();
    await migrate(db, 1);
    await db.run(
      `INSERT INTO entries (id, projectId, date, note, recordedAt, authorId, authorName, status)
       VALUES ('e1', 'p1', '2026-12-10', 'Logged before the update', '2026-12-10T08:00:00Z', 'u1', 'Jean', 'pending')`,
    );
    await db.run("INSERT INTO outbox (kind, entryId, projectId) VALUES ('saveEntry', 'e1', 'p1')");

    await migrate(db, 2);
    expect((await db.first<{ user_version: number }>("PRAGMA user_version"))!.user_version).toBe(2);
    const entry = await db.first<{ note: string; mockedLocation: number; receivedAt: string | null }>(
      "SELECT note, mockedLocation, receivedAt FROM entries WHERE id = 'e1'",
    );
    expect(entry).toEqual({ note: "Logged before the update", mockedLocation: 0, receivedAt: null });
    expect((await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM outbox"))!.n).toBe(1);

    await migrate(db, 2); // running again changes nothing
    expect((await db.first<{ user_version: number }>("PRAGMA user_version"))!.user_version).toBe(2);
  });
});

describe("evidence through sync", () => {
  it("brings the site location down to phones", async () => {
    const site = { latitude: 6.4474, longitude: 3.4723, radiusM: 150 };
    await manager.patch(`/api/projects/${projectId}`).send({ site });
    const p = await phone(supervisor);
    await p.sync();
    expect(siteOf((await getProject(p.db, projectId))!)).toEqual(site);

    await manager.patch(`/api/projects/${projectId}`).send({ site: null });
    await p.sync();
    expect(siteOf((await getProject(p.db, projectId))!)).toBeNull();
  });

  it("sends the fake-GPS flag, and records when the server received the entry", async () => {
    const p = await phone(supervisor);
    await p.sync();
    const draft = p.draft(projectId, { mockedLocation: true, recordedAt: "2026-01-01T08:00:00.000Z" });
    await p.save(draft);
    expect((await getEntry(p.db, draft.id))!.receivedAt).toBeNull();

    await p.sync();
    const mine = (await getEntry(p.db, draft.id))!;
    expect(mine.receivedAt).not.toBeNull();
    expect(new Date(mine.receivedAt!).getFullYear()).toBeGreaterThan(2026 - 1);
    expect(mine.receivedAt).not.toBe(mine.recordedAt);

    // Another phone pulls both.
    const other = await phone(manager);
    await other.sync();
    const theirs = (await getEntry(other.db, draft.id))!;
    expect(theirs.mockedLocation).toBe(1);
    expect(theirs.receivedAt).toBe(mine.receivedAt);
  });

  it("marks an entry failed, with the reason, when its photo was already uploaded", async () => {
    const p = await phone(supervisor);
    await p.sync();
    const photo = p.takePhoto();
    await p.save(p.draft(projectId), [photo]);
    await p.sync();

    // The same file attached to a later entry, as a gallery re-upload would.
    const reused = p.draft(projectId);
    await p.save(reused, [{ id: randomUUID(), localUri: photo.localUri }]);
    await p.sync();

    const entry = (await getEntry(p.db, reused.id))!;
    expect(entry.status).toBe("failed");
    expect(entry.error).toMatch(/already uploaded/);
  });
});
