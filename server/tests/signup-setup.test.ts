import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { app, lastCode, resetDb, signUp, testMailer } from "./helpers.ts";

// The welcome screen's choice: set up a firm, join one with a code, or work alone. The
// firm step happens once the email is confirmed, never before.

beforeEach(async () => {
  await resetDb();
  testMailer.sent = [];
});
afterAll(() => prisma.$disconnect());

const post = (url: string, body: object) => request(app).post(url).send(body);
const signup = (name: string, extra: object = {}) =>
  post("/api/auth/signup", { name, email: `${name.toLowerCase()}@example.com`, password: "password123", ...extra });
const confirm = (challengeId: string, name: string) =>
  post("/api/auth/challenge/verify", { challengeId, code: lastCode(`${name.toLowerCase()}@example.com`) });

async function ownerWithCode(role = "SUPERVISOR") {
  const ada = await signUp("Ada");
  const firm = await ada.post("/api/firms").send({ name: "Giant Designs" });
  const invite = await ada.post(`/api/firms/${firm.body.firm.id}/invites`).send({ role });
  return invite.body.invite.code as string;
}

describe("signing up as a firm", () => {
  it("creates the firm with you as owner once the email is confirmed", async () => {
    const res = await signup("Ada", { firmName: "Giant Designs" });
    expect(res.status).toBe(201);
    expect(await prisma.organization.count()).toBe(0); // not before the email is confirmed

    const done = await confirm(res.body.challenge.id, "Ada");
    expect(done.status).toBe(200);
    expect(done.body.firm).toMatchObject({ name: "Giant Designs", role: "OWNER" });
    expect(done.body.accessToken).toBeTruthy();
    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${done.body.accessToken}`);
    expect(me.body.security.twoFactorRequiredBy).toBe("owners of Giant Designs");
  });
});

describe("signing up with an invite code", () => {
  it("shows the firm and role, checks the code before the account exists, and joins after confirming", async () => {
    const code = await ownerWithCode("MANAGER");
    expect((await post("/api/auth/firm-code", { code: code.toLowerCase() })).body).toEqual({
      firm: { name: "Giant Designs" },
      role: "MANAGER",
    });
    expect((await post("/api/auth/firm-code", { code: "AAAA-BBBB-CCCC" })).status).toBe(410);

    const bad = await signup("Bola", { inviteCode: "AAAA-BBBB-CCCC" });
    expect(bad.status).toBe(410);
    expect(await prisma.user.count({ where: { email: "bola@example.com" } })).toBe(0);

    const res = await signup("Bola", { inviteCode: code });
    expect(res.status).toBe(201);
    // Not used until the email is confirmed: a mistyped address can't spend it.
    expect(await prisma.orgInvite.count({ where: { usedAt: null } })).toBe(1);
    const done = await confirm(res.body.challenge.id, "Bola");
    expect(done.body.firm).toMatchObject({ name: "Giant Designs", role: "MANAGER" });
    expect(await prisma.orgInvite.count({ where: { usedAt: null } })).toBe(0);
  });

  it("still signs you in when the code was used meanwhile, and says why you're not in the firm", async () => {
    const code = await ownerWithCode();
    const res = await signup("Bola", { inviteCode: code });
    const chi = await signUp("Chi");
    expect((await chi.post("/api/firms/join").send({ code })).status).toBe(200);

    const done = await confirm(res.body.challenge.id, "Bola");
    expect(done.status).toBe(200);
    expect(done.body.accessToken).toBeTruthy();
    expect(done.body.firm).toBeUndefined();
    expect(done.body.setupError).toMatch(/doesn't work/);
  });

  it("refuses a firm name and a code together", async () => {
    expect((await signup("Bola", { firmName: "X Ltd", inviteCode: "AAAA-BBBB-CCCC" })).status).toBe(400);
  });
});

describe("signing up on your own", () => {
  it("joins no firm", async () => {
    const res = await signup("Eze");
    const done = await confirm(res.body.challenge.id, "Eze");
    expect(done.body.firm).toBeUndefined();
    expect(done.body.setupError).toBeUndefined();
    expect(await prisma.orgMember.count()).toBe(0);
  });
});
