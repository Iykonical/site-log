import { beforeEach, describe, expect, it } from "vitest";
import { getEntry, getProject } from "../../../app/src/sync/store.ts";
import { linesOf, materialsOf } from "../../../app/src/sync/types.ts";
import { prisma } from "../../src/db.ts";
import { addClient, addMember, createProject, resetDb, signUp, type TestUser } from "../helpers.ts";
import { phone } from "./phone.ts";

// Deliveries on the phone: recorded offline on an entry, sent with it, received by others.

describe("materials on phones", () => {
  let manager: TestUser;
  let supervisor: TestUser;
  let projectId: string;
  beforeEach(async () => {
    await resetDb();
    manager = await signUp("Ada");
    supervisor = await signUp("Jean");
    projectId = await createProject(manager);
    await addMember(manager, projectId, supervisor);
  });

  it("the project's list arrives with the project, and deliveries travel with the entry", async () => {
    const jean = await phone(supervisor);
    await jean.sync();
    const materials = materialsOf((await getProject(jean.db, projectId))!);
    expect(materials.map((m) => m.name)).toContain("Cement");
    const cement = materials.find((m) => m.name === "Cement")!.id;

    // Logged with no signal; sent on the next sync.
    jean.sw.offline = true;
    const draft = jean.draft(projectId, { materials: [{ materialId: cement, quantity: 120 }] });
    await jean.save(draft);
    jean.sw.offline = false;
    await jean.sync();
    expect(await prisma.entryMaterial.findMany({ where: { entryId: draft.id }, select: { quantity: true } })).toEqual([{ quantity: 120 }]);

    // A client's phone sees the delivery on the entry.
    const chidi = await phone(await addClient(manager, projectId));
    await chidi.sync();
    expect(linesOf((await getEntry(chidi.db, draft.id))!)).toEqual([{ materialId: cement, quantity: 120 }]);

    // Corrected on the phone: the server keeps the earlier figure in the entry's history.
    await jean.save({ ...draft, materials: [{ materialId: cement, quantity: 100 }] });
    await jean.sync();
    const versions = await prisma.entryVersion.findMany({ where: { entryId: draft.id } });
    expect(versions.map((v) => v.materials)).toEqual([[{ materialId: cement, quantity: 120 }]]);
  });

  it("an entry the phone got before materials existed keeps its server lines when edited", async () => {
    const jean = await phone(supervisor);
    await jean.sync();
    const cement = materialsOf((await getProject(jean.db, projectId))!).find((m) => m.name === "Cement")!.id;
    const draft = jean.draft(projectId, { materials: [{ materialId: cement, quantity: 50 }] });
    await jean.save(draft);
    await jean.sync();
    // As if this phone's copy came from an older app version: no lines known.
    await jean.db.run("UPDATE entries SET materialsJson = NULL WHERE id = ?", [draft.id]);
    const entry = (await getEntry(jean.db, draft.id))!;
    await jean.save({ ...draft, note: "Edited on an old phone", materials: linesOf(entry) });
    // saveEntry always writes the lines it's given; the engine only leaves them out when NULL.
    await jean.db.run("UPDATE entries SET materialsJson = NULL WHERE id = ?", [draft.id]);
    await jean.sync();
    expect(await prisma.entryMaterial.count({ where: { entryId: draft.id } })).toBe(1);
    expect((await prisma.entry.findUniqueOrThrow({ where: { id: draft.id } })).note).toBe("Edited on an old phone");
  });
});
