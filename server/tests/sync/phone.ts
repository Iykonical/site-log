import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { migrate } from "../../../app/src/sync/db.ts";
import { syncOnce, type Transport } from "../../../app/src/sync/engine.ts";
import { saveEntry, type Draft } from "../../../app/src/sync/store.ts";
import { app, fakeJpeg, type TestUser } from "../helpers.ts";
import { openNodeDb } from "./node-db.ts";

// A simulated phone: its own local database, talking to the real API in-process.
// Switches let a test cut the connection or lose a response after the server acted.
export async function phone(user: TestUser) {
  const db = openNodeDb();
  await migrate(db);
  const dir = mkdtempSync(join(tmpdir(), "sitelog-phone-"));
  const sw = {
    offline: false,
    // Let the next matching request reach the server, then report "no connection".
    loseResponseOf: null as null | RegExp,
    // Answer the next matching request with this status, without reaching the server.
    failWith: null as null | { match: RegExp; status: number },
  };
  const log: string[] = [];
  const deletedFiles: string[] = [];

  const offline = () => Object.assign(new Error("No connection"), { status: 0 });

  async function call<T>(label: string, send: () => request.Test): Promise<T> {
    if (sw.offline) throw offline();
    if (sw.failWith?.match.test(label)) {
      const { status } = sw.failWith;
      sw.failWith = null;
      throw Object.assign(new Error(`Injected ${status}`), { status });
    }
    log.push(label);
    const res = await send().set("Authorization", `Bearer ${user.accessToken}`);
    if (sw.loseResponseOf?.test(label)) {
      sw.loseResponseOf = null;
      throw offline();
    }
    if (res.status >= 400) {
      throw Object.assign(new Error(res.body?.error ?? `HTTP ${res.status}`), { status: res.status, body: res.body });
    }
    return res.body as T;
  }

  const transport: Transport = {
    request: (path, { method = "GET", body } = {}) => {
      const url = `/api${path}`;
      const label = `${method} ${path}`;
      return call(label, () => {
        const t = request(app)[method.toLowerCase() as "get" | "put" | "delete"](url);
        return body === undefined ? t : t.send(body as object);
      });
    },
    uploadPhoto: async (entryId, photoId, localUri) => {
      await call(`UPLOAD ${photoId}`, () =>
        request(app)
          .put(`/api/entries/${entryId}/photos/${photoId}`)
          .set("Content-Type", "image/jpeg")
          .send(readFileSync(localUri)),
      );
    },
    deleteFiles: (uris) => deletedFiles.push(...uris),
  };

  return {
    db,
    sw,
    log,
    deletedFiles,
    sync: (pageSize?: number) => syncOnce(db, transport, { pageSize }),
    // A photo "taken" on this phone: a file in its own temp folder.
    takePhoto() {
      const id = randomUUID();
      const localUri = join(dir, `${id}.jpg`);
      writeFileSync(localUri, fakeJpeg(200));
      return { id, localUri };
    },
    draft(projectId: string, overrides: Partial<Draft> = {}): Draft {
      return {
        id: randomUUID(),
        projectId,
        date: "2026-12-15",
        note: "Slab poured on level 2.",
        latitude: -1.9441,
        longitude: 30.0619,
        accuracyM: 10,
        mockedLocation: false,
        stageId: null,
        recordedAt: new Date().toISOString(),
        author: { id: user.user.id, name: user.user.name },
        materials: [],
        ...overrides,
      };
    },
    save: (draft: Draft, photos: { id: string; localUri: string }[] = []) => saveEntry(db, draft, photos),
  };
}
