import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { prisma } from "../src/db.ts";
import { resetDb } from "./helpers.ts";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("rate limiting", () => {
  it("blocks an IP after 10 failed logins", async () => {
    const app = createApp({ rateLimit: true });
    await request(app).post("/api/auth/signup").send({ name: "Ada", email: "ada@example.com", password: "password123" });
    for (let i = 0; i < 10; i++) {
      expect((await request(app).post("/api/auth/login").send({ email: "ada@example.com", password: "wrong" })).status).toBe(401);
    }
    const blocked = await request(app).post("/api/auth/login").send({ email: "ada@example.com", password: "password123" });
    expect(blocked.status).toBe(429);
  });

  it("limits signups to 5 per IP per hour", async () => {
    const app = createApp({ rateLimit: true });
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post("/api/auth/signup")
        .send({ name: `U${i}`, email: `u${i}@example.com`, password: "password123" });
      expect(res.status).toBe(201);
    }
    const sixth = await request(app).post("/api/auth/signup").send({ name: "U6", email: "u6@example.com", password: "password123" });
    expect(sixth.status).toBe(429);
  });
});
