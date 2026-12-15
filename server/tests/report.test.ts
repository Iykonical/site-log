import { inflateSync } from "node:zlib";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { addMember, app, createEntry, createProject, resetDb, signUp, type TestUser } from "./helpers.ts";

// A real 1x1 PNG (with alpha), so pdfkit actually embeds it.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// The PDF's drawing instructions, decompressed.
function pdfContent(pdf: Buffer): string {
  const raw = pdf.toString("latin1");
  let out = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    try {
      out += inflateSync(pdf.subarray(start, end)).toString("latin1");
    } catch {
      // not compressed, or not deflate (e.g. JPEG data)
    }
  }
  return out;
}
// The text the PDF draws. pdfkit writes each line as a TJ array of hex strings split at
// kerning points ([<466f> 20 <726d>] TJ), so join each array's pieces back together.
function pdfText(pdf: Buffer): string {
  const lines = [...pdfContent(pdf).matchAll(/\[([^\]]*)\]\s*TJ/g)].map((m) =>
    [...m[1]!.matchAll(/<([0-9a-f]*)>/gi)].map((h) => Buffer.from(h[1]!, "hex").toString("latin1")).join(""),
  );
  return lines.join("\n");
}
const has = (pdf: Buffer, text: string) => pdfText(pdf).includes(text);

let manager: TestUser;
let projectId: string;
const report = (user: TestUser, query: string) =>
  user.get(`/api/projects/${projectId}/report?${query}`).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

beforeEach(async () => {
  await resetDb();
  manager = await signUp("Amaka");
  projectId = await createProject(manager, "Kacyiru Block");
});

describe("GET /projects/:id/report", () => {
  it("returns a PDF of the period's entries with their photos, in the requested time zone", async () => {
    const supervisor = await signUp("Jean");
    await addMember(manager, projectId, supervisor);
    const inRange = await createEntry(supervisor, projectId, {
      date: "2026-12-14",
      note: "Formwork done",
      recordedAt: "2026-12-14T08:30:00Z",
    });
    await supervisor.put(`/api/entries/${inRange.id}/photos/${crypto.randomUUID()}`).set("Content-Type", "image/png").send(PNG).expect(201);
    await createEntry(manager, projectId, { date: "2026-11-20", note: "Outside range" });
    const deleted = await createEntry(manager, projectId, { date: "2026-12-10", note: "Deleted one" });
    await manager.del(`/api/projects/${projectId}/entries/${deleted.id}`).expect(204);

    const res = await report(manager, "from=2026-12-01&to=2026-12-15&tz=Africa/Kigali");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="Kacyiru-Block-2026-12-01-to-2026-12-15.pdf"');
    const pdf = res.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(has(pdf, "Formwork done")).toBe(true);
    expect(has(pdf, "Kacyiru Block")).toBe(true);
    expect(has(pdf, "10:30")).toBe(true); // 08:30 UTC in Kigali
    expect(has(pdf, "Outside range")).toBe(false);
    expect(has(pdf, "Deleted one")).toBe(false);
    // The PNG and its transparency mask.
    expect(pdfContent(pdf).match(/\/Subtype \/Image/g)).toHaveLength(2);
  });

  it("works for a period with no entries", async () => {
    const res = await report(manager, "from=2026-12-01&to=2026-12-02");
    expect(res.status).toBe(200);
    expect(has(res.body as Buffer, "No entries in this period.")).toBe(true);
  });

  it("shows a placeholder when a photo's file is missing", async () => {
    const entry = await createEntry(manager, projectId, { date: "2026-12-14" });
    const photoId = crypto.randomUUID();
    await manager.put(`/api/entries/${entry.id}/photos/${photoId}`).set("Content-Type", "image/png").send(PNG).expect(201);
    const { storage } = await import("../src/lib/storage.ts");
    await storage.delete(photoId);
    const res = await report(manager, "from=2026-12-14&to=2026-12-14");
    expect(res.status).toBe(200);
    expect(has(res.body as Buffer, "Photo file missing")).toBe(true);
  });

  it("validates the period and time zone", async () => {
    for (const query of [
      "from=2026-12-15&to=2026-12-01", // backwards
      "from=2026-11-01&to=2026-12-15", // over 31 days
      "from=2026-12-01", // no end
      "from=2026-12-01&to=2026-12-02&tz=Mars/Olympus",
    ]) {
      const res = await manager.get(`/api/projects/${projectId}/report?${query}`);
      expect(res.status, query).toBe(400);
    }
  });

  it("is only for project members", async () => {
    const outsider = await signUp("Eve");
    expect((await outsider.get(`/api/projects/${projectId}/report?from=2026-12-01&to=2026-12-02`)).status).toBe(404);
    expect((await request(app).get(`/api/projects/${projectId}/report?from=2026-12-01&to=2026-12-02`)).status).toBe(401);
  });
});
