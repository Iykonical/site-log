import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import { MemoryMailer, setMailer } from "../src/lib/mailer.ts";
import { photoLink, unsubscribeLink } from "../src/lib/signed-links.ts";
import { sendWeeklyEmails, weekOf } from "../src/lib/weekly.ts";
import { addMember, app, testMailer, createEntry, createProject, fakeJpeg, resetDb, signUp, type TestUser } from "./helpers.ts";

// Week 4: the Monday summary email to clients.

beforeEach(resetDb);
afterEach(() => setMailer(testMailer));
afterAll(() => prisma.$disconnect());

// Monday 14 Dec 2026, 07:00 in Lagos: the job summarises Mon 7 – Sun 13 Dec.
const MONDAY = new Date("2026-12-14T06:00:00Z");

async function addPhoto(user: TestUser, entryId: string) {
  const id = crypto.randomUUID();
  const res = await user.put(`/api/entries/${entryId}/photos/${id}`).set("Content-Type", "image/jpeg").send(fakeJpeg());
  expect(res.status).toBe(201);
  return id;
}

async function setup() {
  const ada = await signUp("Ada"); // manager
  const bola = await signUp("Bola"); // supervisor
  const chi = await signUp("Chi"); // client
  const dayo = await signUp("Dayo"); // client
  const projectId = await createProject(ada, "Lekki <Villas>");
  await addMember(ada, projectId, bola);
  await addMember(ada, projectId, chi, "CLIENT");
  await addMember(ada, projectId, dayo, "CLIENT");
  const stages = (await ada.get(`/api/projects/${projectId}/stages`)).body.stages as { id: string; name: string }[];
  return { ada, bola, chi, dayo, projectId, foundation: stages[1]! };
}

describe("weekOf", () => {
  it("runs Monday to Sunday in Nigerian time", () => {
    expect(weekOf(MONDAY, "last")).toEqual({
      start: "2026-12-07",
      end: "2026-12-13",
    });
    expect(weekOf(MONDAY, "current")).toEqual({
      start: "2026-12-14",
      end: "2026-12-20",
    });
    // 23:30 UTC on Sunday is already 00:30 Monday in Lagos.
    expect(weekOf(new Date("2026-12-13T23:30:00Z"), "last")).toEqual({
      start: "2026-12-07",
      end: "2026-12-13",
    });
    // 22:30 UTC on Sunday is still Sunday in Lagos.
    expect(weekOf(new Date("2026-12-13T22:30:00Z"), "last")).toEqual({
      start: "2026-11-30",
      end: "2026-12-06",
    });
  });
});

describe("the weekly email", () => {
  it("goes to each client with last week's entries, stages, warnings and deletions", async () => {
    const { ada, bola, chi, dayo, projectId, foundation } = await setup();
    const inWeek = await createEntry(bola, projectId, {
      date: "2026-12-08",
      stageId: foundation.id,
      note: "Footings poured <script>alert(1)</script>",
      mockedLocation: true,
    });
    const photoId = await addPhoto(bola, inWeek.id);
    await createEntry(bola, projectId, {
      date: "2026-12-14",
      note: "This week, not last week",
    });
    const removed = await createEntry(bola, projectId, {
      date: "2026-12-09",
      note: "Gone",
    });
    expect((await bola.del(`/api/projects/${projectId}/entries/${removed.id}`)).status).toBe(204);
    await prisma.entry.update({
      where: { id: removed.id },
      data: { deletedAt: new Date("2026-12-10T10:00:00Z") },
    });
    expect(
      (
        await ada
          .post(`/api/projects/${projectId}/stages/${foundation.id}/complete`)
          .send({ photoIds: [photoId], note: "Done" })
      ).status,
    ).toBe(200);
    await prisma.stageEvent.updateMany({
      data: { at: new Date("2026-12-11T12:00:00Z") },
    });

    const mailer = new MemoryMailer();
    const result = await sendWeeklyEmails(MONDAY, mailer);
    expect(result).toEqual({
      week: { start: "2026-12-07", end: "2026-12-13" },
      sent: 2,
      skipped: 0,
      failed: 0,
    });
    expect(mailer.sent.map((m) => m.to).sort()).toEqual([chi.user.email, dayo.user.email]);

    const toChi = mailer.sent.find((m) => m.to === chi.user.email)!;
    expect(toChi.subject).toBe("Lekki <Villas>: week of 7 Dec – 13 Dec");
    expect(toChi.idempotencyKey).toBe(`weekly-${projectId}-${chi.user.id}-2026-12-07`);
    expect(toChi.headers?.["List-Unsubscribe"]).toContain("/api/email/unsubscribe?");
    expect(toChi.text).toContain("1 update logged on 1 day this week.");
    expect(toChi.text).toContain("Foundation signed off by Ada: Done");
    expect(toChi.text).toContain("Fake GPS");
    expect(toChi.text).toContain("was deleted by Bola");
    expect(toChi.text).not.toContain("This week, not last week");
    expect(toChi.text).not.toContain("Gone");
    // Everything typed on site is escaped in the HTML.
    expect(toChi.html).toContain("Footings poured &lt;script&gt;");
    expect(toChi.html).toContain("Lekki &lt;Villas&gt;");
    expect(toChi.html).not.toContain("<script>");
    expect(toChi.html).toContain(`/api/email/photos/${photoId}?exp=`);
    expect(toChi.html).toContain("Hello Chi,");
  });

  it("skips clients who turned it off, and is sent once per week however often the job runs", async () => {
    const { chi, dayo, projectId } = await setup();
    expect((await dayo.patch(`/api/projects/${projectId}/membership`).send({ weeklyEmail: false })).status).toBe(200);

    const mailer = new MemoryMailer();
    expect(await sendWeeklyEmails(MONDAY, mailer)).toMatchObject({
      sent: 1,
      skipped: 0,
      failed: 0,
    });
    expect(await sendWeeklyEmails(MONDAY, mailer)).toMatchObject({
      sent: 0,
      skipped: 1,
      failed: 0,
    });
    expect(mailer.sent.map((m) => m.to)).toEqual([chi.user.email]);
    expect(mailer.sent[0]!.text).toContain("No updates were logged this week.");
  });

  it("retries a failed send on the next run without resending the ones that worked", async () => {
    const { chi, dayo } = await setup();
    const mailer = new MemoryMailer();
    mailer.failFor.add(dayo.user.email);
    expect(await sendWeeklyEmails(MONDAY, mailer)).toMatchObject({
      sent: 1,
      failed: 1,
    });
    const failed = await prisma.weeklyEmail.findFirstOrThrow({
      where: { userId: dayo.user.id },
    });
    expect(failed).toMatchObject({
      status: "failed",
      error: expect.stringContaining("Simulated failure"),
    });

    mailer.failFor.clear();
    expect(await sendWeeklyEmails(MONDAY, mailer)).toMatchObject({
      sent: 1,
      skipped: 1,
      failed: 0,
    });
    expect(mailer.sent.map((m) => m.to)).toEqual([chi.user.email, dayo.user.email]);
  });

  it("is sent once when two runs overlap", async () => {
    await setup();
    const mailer = new MemoryMailer();
    const results = await Promise.all([sendWeeklyEmails(MONDAY, mailer), sendWeeklyEmails(MONDAY, mailer)]);
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(2);
    expect(mailer.sent).toHaveLength(2);
  });
});

describe("the job endpoint", () => {
  const saved = env.JOBS_SECRET;
  afterEach(() => {
    env.JOBS_SECRET = saved;
  });

  it("needs the shared secret", async () => {
    env.JOBS_SECRET = undefined;
    expect((await request(app).post("/api/jobs/weekly-email")).status).toBe(503);

    env.JOBS_SECRET = "s".repeat(40);
    setMailer(new MemoryMailer());
    expect((await request(app).post("/api/jobs/weekly-email")).status).toBe(401);
    expect(
      (
        await request(app)
          .post("/api/jobs/weekly-email")
          .set("Authorization", `Bearer ${"x".repeat(40)}`)
      ).status,
    ).toBe(401);
    const ok = await request(app)
      .post("/api/jobs/weekly-email")
      .set("Authorization", `Bearer ${"s".repeat(40)}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ sent: 0, failed: 0 });
  });
});

describe("links in the email", () => {
  it("show a photo only with a valid, unexpired signature, and not once its entry is deleted", async () => {
    const { bola, projectId } = await setup();
    const entry = await createEntry(bola, projectId);
    const photoId = await addPhoto(bola, entry.id);
    const path = new URL(photoLink(photoId)).pathname + new URL(photoLink(photoId)).search;

    const ok = await request(app).get(path);
    expect(ok.status).toBe(200);
    expect(ok.headers["cross-origin-resource-policy"]).toBe("cross-origin");

    expect((await request(app).get(path.replace(/sig=[\w-]+/, "sig=" + "A".repeat(43)))).status).toBe(404);
    const expired = new URL(photoLink(photoId, Date.now() - 61 * 24 * 3600 * 1000));
    expect((await request(app).get(expired.pathname + expired.search)).status).toBe(404);
    // A signature for one photo doesn't open another.
    const other = await addPhoto(bola, entry.id);
    expect((await request(app).get(path.replace(photoId, other))).status).toBe(404);

    await prisma.entry.update({
      where: { id: entry.id },
      data: { deletedAt: new Date() },
    });
    expect((await request(app).get(path)).status).toBe(404);
  });

  it("unsubscribe only on a POST, and the client can turn it back on", async () => {
    const { chi, projectId } = await setup();
    const url = new URL(unsubscribeLink(projectId, chi.user.id));
    const path = url.pathname + url.search;
    const member = () =>
      prisma.projectMember.findUniqueOrThrow({
        where: { projectId_userId: { projectId, userId: chi.user.id } },
      });

    const page = await request(app).get(path);
    expect(page.status).toBe(200);
    expect(page.text).toContain("Stop the weekly summary emails");
    expect((await member()).weeklyEmail).toBe(true); // opening the link changes nothing

    expect((await request(app).post(path.replace(/sig=[\w-]+/, "sig=" + "A".repeat(43)))).status).toBe(404);
    expect((await request(app).post(path)).status).toBe(200);
    expect((await member()).weeklyEmail).toBe(false);

    expect((await chi.patch(`/api/projects/${projectId}/membership`).send({ weeklyEmail: true })).status).toBe(200);
    expect((await member()).weeklyEmail).toBe(true);
  });
});

describe("the preview", () => {
  it("is for managers", async () => {
    const { ada, chi, projectId } = await setup();
    const res = await ada.get(`/api/projects/${projectId}/weekly-email/preview?week=last`);
    expect(res.status).toBe(200);
    expect(res.body.subject).toMatch(/^Lekki <Villas>: week of /);
    expect(res.body.html).toContain("Hello [client name],");
    expect((await chi.get(`/api/projects/${projectId}/weekly-email/preview`)).status).toBe(403);
  });
});

describe("deleting a project", () => {
  it("is refused while clients follow it, and allowed once they are removed", async () => {
    const { ada, chi, dayo, projectId } = await setup();
    const res = await ada.del(`/api/projects/${projectId}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("2 clients follow this project. Remove them from the team before deleting it.");
    expect(await prisma.project.count()).toBe(1);

    expect((await ada.del(`/api/projects/${projectId}/members/${chi.user.id}`)).status).toBe(204);
    expect((await ada.del(`/api/projects/${projectId}`)).body.error).toMatch(/^A client follows this project/);
    expect((await ada.del(`/api/projects/${projectId}/members/${dayo.user.id}`)).status).toBe(204);
    expect((await ada.del(`/api/projects/${projectId}`)).status).toBe(204);
  });
});

describe("the privacy policy", () => {
  it("is a public page", async () => {
    const res = await request(app).get("/privacy");
    expect(res.status).toBe(200);
    expect(res.type).toBe("text/html");
    expect(res.text).toContain("Privacy policy");
    expect(res.text).toContain("Limited Use");
  });
});
