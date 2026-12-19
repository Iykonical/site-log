import { MemoryPushSender, setPushSender } from "../src/lib/push.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import request from "supertest";
import { MemoryMailer, setMailer } from "../src/lib/mailer.ts";
import { createApp } from "../src/app.ts";
import { prisma } from "../src/db.ts";
import { env } from "../src/env.ts";
import type { Plan } from "../generated/prisma/client.ts";

export const app = createApp();

// Empties every table and the test upload folder, so tests don't affect each other.
export async function resetDb() {
  await prisma.$executeRawUnsafe('TRUNCATE "Photo", "Entry", "ProjectMember", "Project", "Session", "User", "Organization" CASCADE');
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

// Emails sent while tests run (sign-in codes among them), so tests can read the codes.
export const testMailer = new MemoryMailer();
setMailer(testMailer);

// Pushes sent while tests run; nothing goes to Expo.
export const testPush = new MemoryPushSender();
setPushSender(testPush);

// The 6-digit code in the latest email to this address.
export function lastCode(email: string): string {
  const mail = testMailer.sent.findLast((m) => m.to === email);
  const code = mail && /\b(\d{6})\b/.exec(mail.text)?.[1];
  if (!code) throw new Error(`no code emailed to ${email}`);
  return code;
}

// Gives a firm or a person a plan with no end date. Most tests aren't about plans, so
// signUp gives every new user an unlimited one; plan tests pass plan: null to stay Free.
export async function givePlan(account: { orgId: string } | { userId: string }, plan: Plan, siteLimit: number | null = null) {
  const where = "orgId" in account ? { orgId: account.orgId } : { userId: account.userId };
  await prisma.subscription.upsert({ where, create: { ...where, plan, siteLimit }, update: { plan, siteLimit, paidUntil: null } });
}

// Signs up and enters the emailed code, as a new user does.
export async function signUp(
  name: string,
  email = `${name.toLowerCase()}@example.com`,
  { plan = "ENTERPRISE" }: { plan?: Plan | null } = {},
): Promise<TestUser> {
  const started = await request(app).post("/api/auth/signup").send({ name, email, password: "password123" });
  if (started.status !== 201) throw new Error(`signup failed: ${started.status} ${JSON.stringify(started.body)}`);
  const res = await request(app)
    .post("/api/auth/challenge/verify")
    .send({ challengeId: started.body.challenge.id, code: lastCode(email) });
  if (res.status !== 200) throw new Error(`verify failed: ${res.status} ${JSON.stringify(res.body)}`);
  if (plan) await givePlan({ userId: res.body.user.id }, plan);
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

// The client invite code in the latest invite email to this address.
export function lastInviteCode(email: string): string {
  const mail = testMailer.sent.findLast((m) => m.to === email && m.subject.includes("invited you"));
  const code = mail && /Your code: ([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})/.exec(mail.text)?.[1];
  if (!code) throw new Error(`no invite code emailed to ${email}`);
  return code;
}

// A manager invites a client by email; returns the code that was emailed.
export async function inviteClient(manager: TestUser, projectId: string, name = "Chidi", email = `${name.toLowerCase()}@client.test`) {
  const res = await manager.post(`/api/projects/${projectId}/invites`).send({ name, email });
  if (res.status !== 201) throw new Error(`invite failed: ${res.status} ${JSON.stringify(res.body)}`);
  return lastInviteCode(email);
}

// Invites a new client and accepts in the app, as they would. Returns their helpers.
export async function addClient(manager: TestUser, projectId: string, name = "Chidi"): Promise<TestUser> {
  const email = `${name.toLowerCase()}@client.test`;
  const code = await inviteClient(manager, projectId, name, email);
  const res = await request(app).post("/api/client-invites/accept").send({ code, password: "password123" });
  if (res.status !== 200 || !res.body.accessToken) throw new Error(`accept failed: ${res.status} ${JSON.stringify(res.body)}`);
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
