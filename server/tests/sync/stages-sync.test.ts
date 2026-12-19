import { beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../../../app/src/sync/db.ts";
import { currentStage, progressText, stageProgress } from "../../../app/src/sync/stage-progress.ts";
import { getProject, listEntries, listEntryDays, listProjects } from "../../../app/src/sync/store.ts";
import { prisma } from "../../src/db.ts";
import { materialsOf, stagesOf, type Stage } from "../../../app/src/sync/types.ts";
import { addMember, createProject, resetDb, signUp, type TestUser } from "../helpers.ts";
import { openNodeDb } from "./node-db.ts";
import { phone } from "./phone.ts";

// Week 3 on the phone: the local database upgrade, stages through sync, and the
// shared progress rules.

const stage = (over: Partial<Stage> = {}): Stage => ({
  id: "s1",
  name: "Blockwork",
  position: 4,
  plannedDays: 21,
  completedAt: null,
  completedBy: null,
  completionNote: "",
  closingPhotoIds: [],
  ...over,
});
const on = (date: string, stageId: string | null = "s1") => ({ stageId, date });

describe("stage progress", () => {
  it("is not started until something is logged against the stage", () => {
    const p = stageProgress(stage(), [on("2026-12-01", "other"), on("2026-12-02", null)], "2026-12-10");
    expect(p).toEqual({ kind: "not-started" });
    expect(progressText(p)).toBe("Not started");
  });

  it("counts days from the first entry, inclusively, against the plan", () => {
    const entries = [on("2026-12-05"), on("2026-12-01"), on("2026-12-09")];
    const p = stageProgress(stage(), entries, "2026-12-10");
    expect(p).toEqual({ kind: "in-progress", day: 10, plannedDays: 21, behindBy: 0, expectedFinish: "2026-12-21" });
    expect(progressText(p)).toBe("Day 10 of 21 · on track");
  });

  it("says how many days behind a stage is", () => {
    const p = stageProgress(stage({ plannedDays: 7 }), [on("2026-12-01")], "2026-12-10");
    expect(p).toMatchObject({ day: 10, behindBy: 3 });
    expect(progressText(p)).toBe("Day 10 of 7 · 3 days behind");
    expect(progressText(stageProgress(stage({ plannedDays: 9 }), [on("2026-12-01")], "2026-12-10"))).toBe(
      "Day 10 of 9 · 1 day behind",
    );
  });

  it("without a plan, just counts days", () => {
    expect(progressText(stageProgress(stage({ plannedDays: null }), [on("2026-12-10")], "2026-12-10"))).toBe(
      "In progress · day 1",
    );
  });

  it("reports how long a signed-off stage took", () => {
    // Noon UTC is the same calendar day in Lagos and Kigali.
    const done = stage({ completedAt: "2026-12-12T12:00:00Z" });
    const p = stageProgress(done, [on("2026-12-01")], "2026-12-20");
    expect(p).toEqual({ kind: "complete", tookDays: 12, plannedDays: 21 });
    expect(progressText(p)).toBe("Complete · took 12 days (21 planned)");
    expect(progressText(stageProgress(done, [], "2026-12-20"))).toBe("Complete");
  });

  it("ends a stage on the day of its sign-off photos, not when the button was pressed", () => {
    const late = stage({ completedAt: "2026-12-30T12:00:00Z", closingPhotoIds: ["ph1"] });
    const entries = [
      { stageId: "s1", date: "2026-12-01" },
      { stageId: "s1", date: "2026-12-08", photos: [{ id: "ph1" }] },
    ];
    expect(stageProgress(late, entries, "2026-12-31")).toMatchObject({ kind: "complete", tookDays: 8 });
  });

  it("suggests the earliest stage in progress, else the first not signed off", () => {
    const stages = [
      stage({ id: "a", completedAt: "2026-12-01T12:00:00Z" }),
      stage({ id: "b" }),
      stage({ id: "c" }),
    ];
    expect(currentStage(stages, [])?.id).toBe("b");
    expect(currentStage(stages, [on("2026-12-02", "c")])?.id).toBe("c");
    expect(currentStage([stages[0]!], [])).toBeNull();
  });
});

describe("stages on the phone", () => {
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

  it("upgrades a phone from the previous schema without losing unsent entries", async () => {
    const db = openNodeDb();
    await migrate(db, 2);
    await db.run(
      `INSERT INTO projects (id, name, address, role, position) VALUES ('p1', 'Lekki', '', 'SUPERVISOR', 0)`,
    );
    await db.run(
      `INSERT INTO entries (id, projectId, date, note, recordedAt, authorId, authorName, status)
       VALUES ('e1', 'p1', '2026-12-10', 'Before the update', '2026-12-10T08:00:00Z', 'u1', 'Jean', 'pending')`,
    );
    await db.run("INSERT INTO outbox (kind, entryId, projectId) VALUES ('saveEntry', 'e1', 'p1')");

    await migrate(db);
    expect((await db.first<{ user_version: number }>("PRAGMA user_version"))!.user_version).toBe(5);
    expect(await db.first("SELECT stageId, materialsJson FROM entries WHERE id = 'e1'")).toEqual({ stageId: null, materialsJson: null });
    expect(materialsOf((await getProject(db, "p1"))!)).toEqual([]);
    expect(await db.first("SELECT firm FROM projects WHERE id = 'p1'")).toEqual({ firm: null });
    expect(stagesOf((await getProject(db, "p1"))!)).toEqual([]);
    expect((await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM outbox"))!.n).toBe(1);
  });

  it("lists each project with its firm, newest photo and last entry for the home screen", async () => {
    const jean = await phone(manager);
    await jean.sync();
    const older = jean.takePhoto();
    const newer = jean.takePhoto();
    await jean.save(jean.draft(projectId, { recordedAt: "2026-12-14T08:00:00Z" }), [older]);
    await jean.save(jean.draft(projectId, { recordedAt: "2026-12-15T08:00:00Z" }), [newer]);
    let [item] = await listProjects(jean.db);
    // Before upload the cover is the newest local file.
    expect(item).toMatchObject({ firm: null, coverPhotoId: newer.id, coverLocalUri: newer.localUri, lastEntryAt: "2026-12-15T08:00:00Z" });

    // A firm's name arrives with the project list.
    const firm = await manager.post("/api/firms").send({ name: "Giant Designs" });
    await prisma.project.update({ where: { id: projectId }, data: { orgId: firm.body.firm.id } });
    await jean.sync();
    [item] = await listProjects(jean.db);
    expect(item!.firm).toBe("Giant Designs");
    expect(await listEntryDays(jean.db)).toHaveLength(2);
  });

  it("brings stages and sign-offs down, and sends each entry's stage up", async () => {
    const jean = await phone(supervisor);
    await jean.sync();
    const stages = stagesOf((await getProject(jean.db, projectId))!);
    expect(stages).toHaveLength(11);
    const foundation = stages[1]!;

    await jean.save(jean.draft(projectId, { stageId: foundation.id, note: "Footings dug" }));
    await jean.sync();
    const onServer = await manager.get(`/api/projects/${projectId}/changes?since=0`);
    expect(onServer.body.entries[0].stageId).toBe(foundation.id);

    // The manager's phone gets the entry with its stage.
    const amaka = await phone(manager);
    await amaka.sync();
    expect((await listEntries(amaka.db, projectId))[0]!.stageId).toBe(foundation.id);

    // A manager's plan change reaches the supervisor's phone on the next sync.
    await manager.patch(`/api/projects/${projectId}/stages/${foundation.id}`).send({ plannedDays: 14 });
    await jean.sync();
    expect(stagesOf((await getProject(jean.db, projectId))!)[1]!.plannedDays).toBe(14);
  });
});
