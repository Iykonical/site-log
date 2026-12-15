import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "./helpers.ts";

// .env.test sets no CORS_ORIGINS, as in production.
describe("CORS", () => {
  it("is off unless configured", async () => {
    const res = await request(app).get("/api/health").set("Origin", "http://localhost:8081");
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
