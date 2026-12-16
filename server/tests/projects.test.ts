import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { addMember, createEntry, createProject, resetDb, signUp } from "./helpers.ts";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("projects", () => {
  it("makes the creator a manager and lists projects with role and entry count", async () => {
    const ada = await signUp("Ada");
    const projectId = await createProject(ada);
    await createEntry(ada, projectId);

    const res = await ada.get("/api/projects");
    expect(res.status).toBe(200);
    expect(res.body.projects).toEqual([
      {
        id: projectId,
        name: "Riverside Apartments",
        address: "12 KN 5 Rd, Kigali",
        site: null,
        role: "MANAGER",
        entryCount: 1,
        stages: expect.any(Array),
      },
    ]);
    expect(res.body.projects[0].stages).toHaveLength(11);
  });

  it("hides projects from non-members, and treats bad ids as not found", async () => {
    const ada = await signUp("Ada");
    const eve = await signUp("Eve");
    const projectId = await createProject(ada);
    expect((await eve.get(`/api/projects/${projectId}`)).status).toBe(404);
    expect((await eve.get("/api/projects")).body.projects).toEqual([]);
    expect((await ada.get("/api/projects/not-a-uuid")).status).toBe(404);
  });

  it("lets managers add people by email and shows members", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob);

    const res = await bob.get(`/api/projects/${projectId}`);
    expect(res.status).toBe(200);
    expect(res.body.project.role).toBe("SUPERVISOR");
    expect(res.body.project.members.map((m: { name: string; role: string }) => [m.name, m.role])).toEqual([
      ["Ada", "MANAGER"],
      ["Bob", "SUPERVISOR"],
    ]);

    const again = await ada.post(`/api/projects/${projectId}/members`).send({ email: "bob@example.com" });
    expect(again.status).toBe(409);
    const unknown = await ada.post(`/api/projects/${projectId}/members`).send({ email: "nobody@example.com" });
    expect(unknown.status).toBe(404);
  });

  it("stops supervisors from managing the project", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const cy = await signUp("Cy");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob);

    expect((await bob.patch(`/api/projects/${projectId}`).send({ name: "Mine now" })).status).toBe(403);
    expect((await bob.post(`/api/projects/${projectId}/members`).send({ email: cy.user.email })).status).toBe(403);
    expect((await bob.del(`/api/projects/${projectId}/members/${ada.user.id}`)).status).toBe(403);
    expect((await bob.del(`/api/projects/${projectId}`)).status).toBe(403);
  });

  it("always keeps at least one manager", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob);

    expect((await ada.del(`/api/projects/${projectId}/members/${ada.user.id}`)).status).toBe(400);
    expect((await ada.patch(`/api/projects/${projectId}/members/${ada.user.id}`).send({ role: "SUPERVISOR" })).status).toBe(400);

    // With a second manager, the first can step down.
    expect((await ada.patch(`/api/projects/${projectId}/members/${bob.user.id}`).send({ role: "MANAGER" })).status).toBe(200);
    expect((await ada.del(`/api/projects/${projectId}/members/${ada.user.id}`)).status).toBe(204);
    expect((await ada.get(`/api/projects/${projectId}`)).status).toBe(404);
  });

  it("can't end up with no manager when two managers demote each other at once", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob, "MANAGER");

    const results = await Promise.all([
      ada.patch(`/api/projects/${projectId}/members/${bob.user.id}`).send({ role: "SUPERVISOR" }),
      bob.patch(`/api/projects/${projectId}/members/${ada.user.id}`).send({ role: "SUPERVISOR" }),
    ]);
    const managers = await prisma.projectMember.count({ where: { projectId, role: "MANAGER" } });
    expect(managers).toBe(1);
    // One wins. The other is refused: 400 (would leave no manager) or 403 (no longer a manager).
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400 || r.status === 403)).toHaveLength(1);
  });

  it("lets a supervisor leave", async () => {
    const ada = await signUp("Ada");
    const bob = await signUp("Bob");
    const projectId = await createProject(ada);
    await addMember(ada, projectId, bob);
    expect((await bob.del(`/api/projects/${projectId}/members/${bob.user.id}`)).status).toBe(204);
    expect((await bob.get(`/api/projects/${projectId}`)).status).toBe(404);
  });
});
