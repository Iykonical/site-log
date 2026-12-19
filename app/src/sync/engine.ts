import type { Db } from "./db.ts";
import { notifyLocalChange, refreshStatus, removeEntry, replaceProjects, writeServerFields } from "./store.ts";
import type { EntryRow, MaterialLine, OutboxItem, PhotoRow, ServerEntry, ServerProject } from "./types.ts";

// How the engine talks to the server. The app passes its real API client; tests pass
// one that calls a real test server.
export interface Transport {
  // Throws an error with `status` (0 = no connection) and optional `body` on failure.
  request<T>(path: string, options?: { method?: string; body?: unknown }): Promise<T>;
  uploadPhoto(entryId: string, photoId: string, localUri: string): Promise<void>;
  // Called with local photo files that are no longer needed.
  deleteFiles?(uris: string[]): void;
}

type HttpFailure = { status: number; body?: Record<string, unknown>; message?: string };
const failure = (err: unknown): HttpFailure =>
  typeof err === "object" && err !== null && "status" in err ? (err as HttpFailure) : { status: -1, message: String(err) };

// Worth retrying later (connection, server trouble, expired session) rather than
// treating the change itself as wrong.
const isTransient = (f: HttpFailure) => f.status === 0 || f.status === 401 || f.status === 429 || f.status >= 500 || f.status === -1;

export type SyncResult = {
  pushed: number;
  pulled: number;
  // Set when sync stopped early; the remaining changes stay queued.
  stoppedBy?: "offline" | "error";
  error?: string;
};

// One full sync: send queued changes, then fetch everyone else's.
// Sending first means our own changes are on the server before we read it back.
export async function syncOnce(db: Db, transport: Transport, options: { pageSize?: number } = {}): Promise<SyncResult> {
  const result: SyncResult = { pushed: 0, pulled: 0 };
  try {
    result.pushed = await push(db, transport);
    result.pulled = await pull(db, transport, options.pageSize ?? 200);
  } catch (err) {
    const f = failure(err);
    result.stoppedBy = f.status === 0 ? "offline" : "error";
    result.error = f.message ?? `Sync failed (${f.status})`;
  }
  notifyLocalChange();
  return result;
}

// ---- Push ----------------------------------------------------------------------

async function push(db: Db, transport: Transport): Promise<number> {
  const items = await db.all<OutboxItem>("SELECT * FROM outbox ORDER BY seq");
  // Entries whose earlier queued change couldn't go: their later changes wait too,
  // so a photo never arrives before its entry. Other entries carry on.
  const blocked = new Set<string>();
  let sent = 0;

  for (const item of items) {
    if (blocked.has(item.entryId)) continue;
    try {
      const outcome = await pushItem(db, transport, item);
      if (outcome === "blocked") blocked.add(item.entryId);
      else sent++;
    } catch (err) {
      const f = failure(err);
      await db.run("UPDATE outbox SET attempts = attempts + 1, lastError = ? WHERE seq = ?", [
        f.message ?? String(f.status),
        item.seq,
      ]);
      if (isTransient(f)) throw err; // stop; everything stays queued for next time
      // The server refused this change (e.g. no permission any more). Retrying won't
      // help: drop it and show the reason on the entry.
      await db.transaction(async (tx) => {
        await tx.run("DELETE FROM outbox WHERE seq = ?", [item.seq]);
        await tx.run("UPDATE entries SET status = 'failed', error = ? WHERE id = ?", [
          f.message ?? `Rejected by the server (${f.status})`,
          item.entryId,
        ]);
      });
      blocked.add(item.entryId);
    }
  }
  return sent;
}

async function pushItem(db: Db, transport: Transport, item: OutboxItem): Promise<"done" | "blocked"> {
  const done = async () => {
    await db.transaction(async (tx) => {
      await tx.run("DELETE FROM outbox WHERE seq = ?", [item.seq]);
      await refreshStatus(tx, item.entryId);
    });
    return "done" as const;
  };

  const entry = await db.first<EntryRow>("SELECT * FROM entries WHERE id = ?", [item.entryId]);

  if (item.kind === "deleteEntry") {
    try {
      await transport.request(`/projects/${item.projectId}/entries/${item.entryId}`, { method: "DELETE" });
    } catch (err) {
      if (failure(err).status !== 404) throw err; // 404: already gone, which is the goal
    }
    await db.transaction(async (tx) => {
      await tx.run("DELETE FROM outbox WHERE seq = ?", [item.seq]);
      await removeEntry(tx, item.entryId);
    });
    return "done";
  }

  if (!entry) return done(); // deleted locally since it was queued
  if (entry.status === "conflict") return "blocked";

  if (item.kind === "saveEntry") return pushEntry(db, transport, item, entry);

  // uploadPhoto
  const photo = await db.first<PhotoRow>("SELECT * FROM photos WHERE id = ?", [item.photoId]);
  if (!photo || photo.uploaded || !photo.localUri) return done();
  if (entry.serverVersion === null) return "blocked"; // its entry hasn't reached the server yet
  try {
    await transport.uploadPhoto(entry.id, photo.id, photo.localUri);
  } catch (err) {
    // 409: the entry was deleted on the server meanwhile; the next pull removes it here.
    if (failure(err).status === 409) return done();
    throw err;
  }
  await db.run("UPDATE photos SET uploaded = 1 WHERE id = ?", [photo.id]);
  return done();
}

async function pushEntry(db: Db, transport: Transport, item: OutboxItem, entry: EntryRow): Promise<"done" | "blocked"> {
  const sentRev = entry.localRev;
  let saved: ServerEntry;
  try {
    const res = await transport.request<{ entry: ServerEntry }>(`/projects/${entry.projectId}/entries/${entry.id}`, {
      method: "PUT",
      body: {
        date: entry.date,
        note: entry.note,
        latitude: entry.latitude,
        longitude: entry.longitude,
        accuracyM: entry.accuracyM,
        mockedLocation: entry.mockedLocation === 1,
        stageId: entry.stageId,
        recordedAt: entry.recordedAt,
        // Only when this phone knows the lines: an entry from before materials keeps the server's.
        ...(entry.materialsJson !== null && { materials: JSON.parse(entry.materialsJson) as MaterialLine[] }),
        ...(entry.serverVersion !== null && { baseVersion: entry.serverVersion }),
      },
    });
    saved = res.entry;
  } catch (err) {
    const f = failure(err);
    const server = f.body?.entry as ServerEntry | undefined;
    if (f.status !== 409 || !server) throw err;

    // A 409 whose server copy already matches ours isn't a real conflict: an earlier
    // attempt succeeded but its response was lost. Adopt the server's version.
    if (!server.deletedAt && sameContent(server, entry)) {
      saved = server;
    } else {
      await db.transaction(async (tx) => {
        await tx.run("DELETE FROM outbox WHERE seq = ?", [item.seq]);
        await tx.run("UPDATE entries SET status = 'conflict', conflictJson = ? WHERE id = ?", [
          JSON.stringify(server),
          entry.id,
        ]);
      });
      return "blocked";
    }
  }

  await db.transaction(async (tx) => {
    await tx.run("UPDATE entries SET serverVersion = ?, receivedAt = ? WHERE id = ?", [saved.version, saved.createdAt, entry.id]);
    const now = await tx.first<{ localRev: number }>("SELECT localRev FROM entries WHERE id = ?", [entry.id]);
    // Edited again while this request was in flight: keep the queue item so the newer
    // edit is sent next, on top of the version we just got.
    if (now?.localRev === sentRev) await tx.run("DELETE FROM outbox WHERE seq = ?", [item.seq]);
    await refreshStatus(tx, entry.id);
  });
  return "done";
}

function sameContent(server: ServerEntry, local: EntryRow): boolean {
  return (
    server.date === local.date &&
    server.note === local.note.trim() &&
    server.latitude === local.latitude &&
    server.longitude === local.longitude &&
    server.accuracyM === local.accuracyM
  );
}

// ---- Pull ------------------------------------------------------------------------

async function pull(db: Db, transport: Transport, pageSize: number): Promise<number> {
  const { projects } = await transport.request<{ projects: ServerProject[] }>("/projects");
  const orphaned = await replaceProjects(db, projects);
  if (orphaned.length) transport.deleteFiles?.(orphaned);

  let pulled = 0;
  for (const project of projects) {
    for (;;) {
      const row = await db.first<{ cursor: number }>("SELECT cursor FROM projects WHERE id = ?", [project.id]);
      const since = row?.cursor ?? 0;
      const page = await transport.request<{ entries: ServerEntry[]; cursor: number; hasMore: boolean }>(
        `/projects/${project.id}/changes?since=${since}&limit=${pageSize}`,
      );
      const files: string[] = [];
      await db.transaction(async (tx) => {
        for (const e of page.entries) files.push(...(await applyServerEntry(tx, e)));
        await tx.run("UPDATE projects SET cursor = ? WHERE id = ?", [page.cursor, project.id]);
      });
      if (files.length) transport.deleteFiles?.(files);
      pulled += page.entries.length;
      if (!page.hasMore) break;
    }
  }
  return pulled;
}

// Merges one changed entry from the server. Returns local files no longer needed.
async function applyServerEntry(tx: Db, e: ServerEntry): Promise<string[]> {
  const local = await tx.first<EntryRow>("SELECT * FROM entries WHERE id = ?", [e.id]);

  const queued = await tx.first("SELECT seq FROM outbox WHERE entryId = ?", [e.id]);

  if (e.deletedAt) {
    const unsentEdits = local && !local.deleted && (queued || local.status === "conflict" || local.status === "failed");
    if (local && unsentEdits) {
      // Deleted on the server while this phone has edits it hasn't sent: don't lose them
      // silently. Show a conflict; the user keeps them (as a new entry) or lets them go.
      await tx.run("DELETE FROM outbox WHERE entryId = ? AND kind = 'saveEntry'", [e.id]);
      await tx.run("UPDATE entries SET status = 'conflict', conflictJson = ? WHERE id = ?", [JSON.stringify(e), e.id]);
      return [];
    }
    const files = (await tx.all<{ localUri: string }>(
      "SELECT localUri FROM photos WHERE entryId = ? AND localUri IS NOT NULL",
      [e.id],
    )).map((p) => p.localUri);
    await tx.run("DELETE FROM outbox WHERE entryId = ?", [e.id]);
    await removeEntry(tx, e.id);
    return files;
  }
  if (!local || (!queued && local.status === "synced")) {
    // Nothing unsent here: take the server's version.
    await writeServerFields(tx, e);
  } else if (local.status === "conflict" && local.conflictJson) {
    // Keep the conflict up to date with the server's latest version.
    const shown = JSON.parse(local.conflictJson) as ServerEntry;
    if (e.version > shown.version) {
      await tx.run("UPDATE entries SET conflictJson = ? WHERE id = ?", [JSON.stringify(e), e.id]);
    }
  }
  // Otherwise there are unsent local edits: keep them. If the server version moved on,
  // sending them will return a 409 and the user chooses.

  // Photos: add ones uploaded elsewhere; drop uploaded ones the server no longer has.
  const serverIds = new Set(e.photos.map((p) => p.id));
  const localPhotos = await tx.all<PhotoRow>("SELECT * FROM photos WHERE entryId = ?", [e.id]);
  const files: string[] = [];
  for (const p of localPhotos) {
    if (p.uploaded && !serverIds.has(p.id)) {
      if (p.localUri) files.push(p.localUri);
      await tx.run("DELETE FROM photos WHERE id = ?", [p.id]);
    }
  }
  const known = new Set(localPhotos.map((p) => p.id));
  for (const [position, p] of e.photos.entries()) {
    if (!known.has(p.id)) {
      await tx.run("INSERT INTO photos (id, entryId, localUri, uploaded, position) VALUES (?, ?, NULL, 1, ?)", [
        p.id,
        e.id,
        position,
      ]);
    }
  }
  return files;
}
