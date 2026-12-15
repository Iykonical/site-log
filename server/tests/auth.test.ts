import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { hashRefreshToken } from "../src/lib/auth.ts";
import { app, resetDb, signUp } from "./helpers.ts";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const refresh = (refreshToken: string) => request(app).post("/api/auth/refresh").send({ refreshToken });

describe("signup and login", () => {
  it("returns tokens that authenticate requests", async () => {
    const ada = await signUp("Ada");
    expect(ada.accessToken).toBeTruthy();
    expect(ada.refreshToken).toBeTruthy();
    const me = await ada.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user).toEqual({ id: ada.user.id, email: "ada@example.com", name: "Ada" });
  });

  it("never stores the refresh token itself", async () => {
    const ada = await signUp("Ada");
    const session = await prisma.session.findFirstOrThrow({ where: { userId: ada.user.id } });
    expect(session.tokenHash).toBe(hashRefreshToken(ada.refreshToken));
    expect(session.tokenHash).not.toContain(ada.refreshToken);
  });

  it("rejects missing, malformed and tampered access tokens", async () => {
    const ada = await signUp("Ada");
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    expect((await request(app).get("/api/auth/me").set("Authorization", ada.accessToken)).status).toBe(401);
    const tampered = `${ada.accessToken.slice(0, -2)}xx`;
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${tampered}`)).status).toBe(401);
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    await signUp("Ada");
    const wrong = await request(app).post("/api/auth/login").send({ email: "ada@example.com", password: "nope-nope" });
    const unknown = await request(app).post("/api/auth/login").send({ email: "who@example.com", password: "nope-nope" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
  });

  it("logs in with any letter case in the email", async () => {
    await signUp("Ada");
    const res = await request(app).post("/api/auth/login").send({ email: " ADA@Example.com ", password: "password123" });
    expect(res.status).toBe(200);
    expect(res.body.refreshToken).toBeTruthy();
  });

  it("refuses a second account with the same email", async () => {
    await signUp("Ada");
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ name: "Ada 2", email: "ada@example.com", password: "password123" });
    expect(res.status).toBe(409);
  });
});

describe("refresh tokens", () => {
  it("swap a refresh token for a new pair, once", async () => {
    const ada = await signUp("Ada");
    const first = await refresh(ada.refreshToken);
    expect(first.status).toBe(200);
    expect(first.body.refreshToken).not.toBe(ada.refreshToken);
    expect(first.body.accessTokenExpiresIn).toBe(900);

    // The old one no longer works...
    expect((await refresh(ada.refreshToken)).status).toBe(401);
    // ...and a quick repeat (a phone retrying) doesn't log the user out.
    expect((await refresh(first.body.refreshToken)).status).toBe(200);
  });

  it("revoke every session when an old refresh token is reused later (likely stolen)", async () => {
    const ada = await signUp("Ada");
    const phone = await refresh(ada.refreshToken);
    // Pretend the original token was replaced a minute ago, past the retry window.
    await prisma.session.update({
      where: { tokenHash: hashRefreshToken(ada.refreshToken) },
      data: { replacedAt: new Date(Date.now() - 60_000) },
    });

    expect((await refresh(ada.refreshToken)).status).toBe(401);
    // The legitimate phone's current token is now revoked too.
    expect((await refresh(phone.body.refreshToken)).status).toBe(401);
  });

  it("only lets one of two simultaneous refreshes through", async () => {
    const ada = await signUp("Ada");
    const results = await Promise.all([refresh(ada.refreshToken), refresh(ada.refreshToken)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("reject expired refresh tokens", async () => {
    const ada = await signUp("Ada");
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await refresh(ada.refreshToken)).status).toBe(401);
  });

  it("stop working after logout, and logout can be repeated", async () => {
    const ada = await signUp("Ada");
    const out = await request(app).post("/api/auth/logout").send({ refreshToken: ada.refreshToken });
    expect(out.status).toBe(204);
    expect((await refresh(ada.refreshToken)).status).toBe(401);
    expect((await request(app).post("/api/auth/logout").send({ refreshToken: ada.refreshToken })).status).toBe(204);
  });
});
