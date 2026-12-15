import { randomBytes, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";

export const app = createApp();

// Empties every table and the test upload folder, so tests don't affect each other.
export async function resetDb() {
  await prisma.$executeRawUnsafe('TRUNCATE "Photo", "Entry", "ProjectMember", "Project", "Session", "User" CASCADE');
  await rm(env.UPLOAD_DIR, { recursive: true, force: true });
}

export type TestUser = {
  user: { id: string; email: string; name: string };
  accessToken: string;
  refreshToken: string;
  // Request helpers that send this user's access token.
  get: (url: string) => request.Test;
  post: (url: string) => request.Test;
  put: (url: string) => request.Test;
  patch: (url: string) => request.Test;
  del: (url: string) => request.Test;
};

export async function signUp(name: string, email = `${name.toLowerCase()}@example.com`): Promise<TestUser> {
  const res = await request(app).post("/api/auth/signup").send({ name, email, password: "password123" });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  const auth = (t: request.Test) => t.set("Authorization", `Bearer ${res.body.accessToken}`);
  return {
    user: res.body.user,
    accessToken: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    get: (url) => auth(request(app).get(url)),
    post: (url) => auth(request(app).post(url)),
    put: (url) => auth(request(app).put(url)),
    patch: (url) => auth(request(app).patch(url)),
    del: (url) => auth(request(app).delete(url)),
  };
}

export async function createProject(owner: TestUser, name = "Riverside Apartments") {
  const res = await owner.post("/api/projects").send({ name, address: "12 KN 5 Rd, Kigali" });
  if (res.status !== 201) throw new Error(`create project failed: ${res.status}`);
  return res.body.project.id as string;
}

export async function addMember(manager: TestUser, projectId: string, member: TestUser, role = "SUPERVISOR") {
  const res = await manager.post(`/api/projects/${projectId}/members`).send({ email: member.user.email, role });
  if (res.status !== 201) throw new Error(`add member failed: ${res.status}`);
}

export function entryBody(overrides: Record<string, unknown> = {}) {
  return {
    date: "2026-12-15",
    note: "Poured the ground floor slab. Formwork for columns started.",
    latitude: -1.9441,
    longitude: 30.0619,
    accuracyM: 12,
    recordedAt: "2026-12-15T09:30:00+02:00",
    ...overrides,
  };
}

export async function createEntry(user: TestUser, projectId: string, overrides: Record<string, unknown> = {}) {
  const id = randomUUID();
  const res = await user.put(`/api/projects/${projectId}/entries/${id}`).send(entryBody(overrides));
  if (res.status !== 201) throw new Error(`create entry failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.entry as { id: string; version: number; seq: number };
}

// Smallest byte sequences that pass the format checks; the server never decodes images.
// Random bodies, so each call is a different photo (the server rejects exact duplicates).
export const fakeJpeg = (size = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(size)]);
export const fakePng = () =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(32)]);
