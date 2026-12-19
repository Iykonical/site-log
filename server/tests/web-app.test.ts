import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { app, lastCode, resetDb } from "./helpers.ts";

// The office web app at /app (the phone app's web build), and the cookie sign-in it uses.

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("the office web app", () => {
  it("is served at /app with the isolation headers its local database needs", async () => {
    const res = await request(app).get("/app");
    expect(res.status).toBe(200);
    expect(res.text).toContain('<div id="root">');
    expect(res.headers["cross-origin-embedder-policy"]).toBe("credentialless");
    expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res.headers["content-security-policy"]).toContain("'wasm-unsafe-eval'");
    expect(res.headers["cache-control"]).toBe("no-cache");
  });

  it("answers any screen's address with the app, so a reload or a link works", async () => {
    const res = await request(app).get("/app/project/1234/snags");
    expect(res.status).toBe(200);
    expect(res.text).toContain('<div id="root">');
    // Its files are real files, kept for a week (their names change with every build).
    const page = await request(app).get("/app/favicon.ico");
    expect(page.headers["cache-control"]).toContain("immutable");
  });

  it("a firm created on the web signs in with a cookie and gets its welcome", async () => {
    const started = await request(app)
      .post("/api/auth/signup")
      .send({ name: "Ada", email: "ada@giant.test", password: "password123", firmName: "Giant Designs" });
    const res = await request(app)
      .post("/api/auth/web/challenge/verify")
      .send({ challengeId: started.body.challenge.id, code: lastCode("ada@giant.test") });
    expect(res.status).toBe(200);
    expect(res.body.firm).toMatchObject({ name: "Giant Designs" });
    expect(res.body.refreshToken).toBeUndefined();
    expect(res.headers["set-cookie"]?.[0]).toMatch(/^sl_refresh=.*HttpOnly/i);
  });
});
