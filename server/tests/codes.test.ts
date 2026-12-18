import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { app, lastCode, resetDb, signUp, testMailer } from "./helpers.ts";

// Email codes: confirming an email at signup, password reset, and optional 2FA.

beforeEach(async () => {
  await resetDb();
  testMailer.sent = [];
});
afterAll(() => prisma.$disconnect());

const post = (url: string, body: object) => request(app).post(url).send(body);
const login = (email: string, password = "password123") => post("/api/auth/login", { email, password });
const verify = (challengeId: string, code: string) => post("/api/auth/challenge/verify", { challengeId, code });
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("signing up", () => {
  it("signs in only after the emailed code is entered", async () => {
    const res = await post("/api/auth/signup", { name: "Ada", email: "ada@example.com", password: "password123" });
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeUndefined();
    expect(res.body.challenge).toMatchObject({ purpose: "VERIFY_EMAIL", email: "a**@example.com" });
    const mail = testMailer.sent.at(-1)!;
    expect(mail.to).toBe("ada@example.com");
    expect(mail.subject).toMatch(/^Site Log: confirm your email \(\d{6}\)$/);

    // Logging in before confirming sends a fresh code instead of a session.
    const early = await login("ada@example.com");
    expect(early.body.challenge.purpose).toBe("VERIFY_EMAIL");
    expect(early.body.accessToken).toBeUndefined();
    // Only the newest code works.
    expect((await verify(res.body.challenge.id, lastCode("ada@example.com"))).status).toBe(410);

    const code = lastCode("ada@example.com");
    expect((await verify(early.body.challenge.id, wrong(code))).status).toBe(400);
    const ok = await verify(early.body.challenge.id, code);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ user: { email: "ada@example.com" }, accessToken: expect.any(String) });
    expect((await verify(early.body.challenge.id, code)).status).toBe(410); // used up

    // From now on the password alone signs in.
    expect((await login("ada@example.com")).body.accessToken).toEqual(expect.any(String));
  });

  it("allows five wrong codes, then refuses even the right one", async () => {
    const res = await post("/api/auth/signup", { name: "Ada", email: "ada@example.com", password: "password123" });
    const code = lastCode("ada@example.com");
    for (let i = 0; i < 4; i++) expect((await verify(res.body.challenge.id, wrong(code))).status).toBe(400);
    expect((await verify(res.body.challenge.id, wrong(code))).body.error).toMatch(/Too many wrong codes/);
    expect((await verify(res.body.challenge.id, code)).status).toBe(410);
  });

  it("lets one of two simultaneous right codes through", async () => {
    const res = await post("/api/auth/signup", { name: "Ada", email: "ada@example.com", password: "password123" });
    const code = lastCode("ada@example.com");
    const both = await Promise.all([verify(res.body.challenge.id, code), verify(res.body.challenge.id, code)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
  });

  it("resends a new code at most once a minute, and the old code stops working", async () => {
    const res = await post("/api/auth/signup", { name: "Ada", email: "ada@example.com", password: "password123" });
    const first = lastCode("ada@example.com");
    const resend = () => post("/api/auth/challenge/resend", { challengeId: res.body.challenge.id });
    expect((await resend()).status).toBe(429);

    await prisma.authChallenge.update({ where: { id: res.body.challenge.id }, data: { lastSentAt: new Date(Date.now() - 61_000) } });
    expect((await resend()).status).toBe(200);
    const second = lastCode("ada@example.com");
    expect(testMailer.sent).toHaveLength(2);
    if (second !== first) expect((await verify(res.body.challenge.id, first)).status).toBe(400);
    expect((await verify(res.body.challenge.id, second)).status).toBe(200);
  });
});

describe("forgot password", () => {
  it("answers the same for unknown emails, and sends nothing", async () => {
    await signUp("Ada");
    testMailer.sent = [];
    const known = await post("/api/auth/password/forgot", { email: "ada@example.com" });
    const unknown = await post("/api/auth/password/forgot", { email: "who@example.com" });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(Object.keys(unknown.body.challenge).sort()).toEqual(Object.keys(known.body.challenge).sort());
    expect(unknown.body.challenge).toMatchObject({ purpose: "RESET_PASSWORD", email: "w**@example.com" });
    expect(testMailer.sent.map((m) => m.to)).toEqual(["ada@example.com"]);
    const reset = await post("/api/auth/password/reset", {
      challengeId: unknown.body.challenge.id,
      code: "123456",
      password: "new-password-1",
    });
    expect(reset.status).toBe(400);
  });

  it("sets a new password with the code and signs out every device", async () => {
    const ada = await signUp("Ada");
    const started = await post("/api/auth/password/forgot", { email: "ada@example.com" });
    const code = lastCode("ada@example.com");
    // A sign-in code can't be used to reset, and a reset code can't sign in.
    expect((await verify(started.body.challenge.id, code)).status).toBe(400);

    const reset = await post("/api/auth/password/reset", { challengeId: started.body.challenge.id, code, password: "new-password-1" });
    expect(reset.status).toBe(204);
    expect((await post("/api/auth/refresh", { refreshToken: ada.refreshToken })).status).toBe(401);
    expect((await login("ada@example.com")).status).toBe(401);
    expect((await login("ada@example.com", "new-password-1")).body.accessToken).toEqual(expect.any(String));
  });
});

describe("sign-in codes (2FA)", () => {
  it("can be turned on with the password, and then every sign-in needs a code", async () => {
    const ada = await signUp("Ada");
    expect((await ada.get("/api/auth/me")).body.security).toEqual({ twoFactorEnabled: false, twoFactorRequiredBy: null });
    expect((await ada.post("/api/auth/two-factor").send({ enabled: true, password: "wrong-one" })).status).toBe(401);
    expect((await ada.post("/api/auth/two-factor").send({ enabled: true, password: "password123" })).status).toBe(200);

    const started = await login("ada@example.com");
    expect(started.body).toEqual({ challenge: expect.objectContaining({ purpose: "LOGIN" }) });
    expect(testMailer.sent.at(-1)!.subject).toMatch(/your sign-in code/);
    const web = await post("/api/auth/web/challenge/verify", { challengeId: started.body.challenge.id, code: lastCode("ada@example.com") });
    expect(web.status).toBe(200);
    expect(web.body.refreshToken).toBeUndefined(); // the web gets it as a cookie
    expect(String(web.headers["set-cookie"])).toContain("sl_refresh=");

    expect((await ada.post("/api/auth/two-factor").send({ enabled: false, password: "password123" })).status).toBe(200);
    expect((await login("ada@example.com")).body.accessToken).toEqual(expect.any(String));
  });

  it("needs the right password before the code", async () => {
    const ada = await signUp("Ada");
    await ada.post("/api/auth/two-factor").send({ enabled: true, password: "password123" });
    testMailer.sent = [];
    expect((await login("ada@example.com", "wrong-one")).status).toBe(401);
    expect(testMailer.sent).toHaveLength(0);
  });
});
