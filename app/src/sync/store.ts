import type { Db } from "./db.ts";
import type { EntryRow, EntryStatus, Material, MaterialLine, PhotoRow, ProjectRow, ServerEntry, ServerProject, Stage } from "./types.ts";

// Everything the app reads and writes locally. Screens call these; the sync engine
// moves the changes to and from the server.

// ---- Change notifications --------------------------------------------------
// Screens re-read when local data changes (see useLocalQuery in the app).
type Listener = () => void;
const listeners = new Set<Listener>();
export function onLocalChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function notifyLocalChange() {
  for (const l of listeners) l();
}

// ---- Whose data this is ---------------------------------------------------------
// One database per phone. If someone else logs in, the previous user's data goes.

export async function claimForUser(db: Db, userId: string): Promise<{ wiped: boolean }> {
  const row = await db.first<{ value: string }>("SELECT value FROM meta WHERE key = 'owner'");
  if (row?.value === userId) return { wiped: false };
  await wipeLocalData(db);
  await db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('owner', ?)", [userId]);
  return { wiped: row !== null };
}

export async function wipeLocalData(db: Db) {
  await db.transaction(async (tx) => {
    for (const table of ["outbox", "photos", "entries", "projects", "meta"]) await tx.run(`DELETE FROM ${table}`);
  });
  notifyLocalChange();
}

// ---- Projects ------------------------------------------------------------------

export type ProjectListItem = ProjectRow & {
  entryCount: number;
  pendingCount: number;
  lastEntryAt: string | null;
  // The newest photo, for the project's card (a local file if taken on this phone).
  coverPhotoId: string | null;
  coverLocalUri: string | null;
};

export function listProjects(db: Db) {
  const cover = `FROM photos ph JOIN entries e ON e.id = ph.entryId
    WHERE e.projectId = p.id AND e.deleted = 0 ORDER BY e.recordedAt DESC, ph.position LIMIT 1`;
  return db.all<ProjectListItem>(`
    SELECT p.*,
      (SELECT COUNT(*) FROM entries e WHERE e.projectId = p.id AND e.deleted = 0) AS entryCount,
      (SELECT COUNT(DISTINCT o.entryId) FROM outbox o WHERE o.projectId = p.id) AS pendingCount,
      (SELECT MAX(e.recordedAt) FROM entries e WHERE e.projectId = p.id AND e.deleted = 0) AS lastEntryAt,
      (SELECT ph.id ${cover}) AS coverPhotoId,
      (SELECT ph.localUri ${cover}) AS coverLocalUri
    FROM projects p ORDER BY p.position`);
}

// Every live entry's project, day and stage: enough to place each project's current stage.
export function listEntryDays(db: Db) {
  return db.all<{ projectId: string; date: string; stageId: string | null }>(
    "SELECT projectId, date, stageId FROM entries WHERE deleted = 0",
  );
}

export function getProject(db: Db, id: string) {
  return db.first<ProjectRow>("SELECT * FROM projects WHERE id = ?", [id]);
}

// Replaces the project list with the server's. Projects the user no longer belongs to
// are removed with their entries: the server won't accept their queued changes anyway.
export async function replaceProjects(db: Db, projects: ServerProject[]): Promise<string[]> {
  const orphanedFiles: string[] = [];
  await db.transaction(async (tx) => {
    const keep = new Set(projects.map((p) => p.id));
    const existing = await tx.all<{ id: string }>("SELECT id FROM projects");
    for (const { id } of existing) {
      if (keep.has(id)) continue;
      const photos = await tx.all<{ localUri: string }>(
        "SELECT localUri FROM photos WHERE localUri IS NOT NULL AND entryId IN (SELECT id FROM entries WHERE projectId = ?)",
        [id],
      );
      orphanedFiles.push(...photos.map((p) => p.localUri));
      await tx.run("DELETE FROM photos WHERE entryId IN (SELECT id FROM entries WHERE projectId = ?)", [id]);
      await tx.run("DELETE FROM entries WHERE projectId = ?", [id]);
      await tx.run("DELETE FROM outbox WHERE projectId = ?", [id]);
      await tx.run("DELETE FROM projects WHERE id = ?", [id]);
    }
    for (const [position, p] of projects.entries()) {
      await tx.run(
        `INSERT INTO projects (id, name, address, role, position, siteLatitude, siteLongitude, siteRadiusM, stagesJson, firm,
           materialsJson)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, address = excluded.address,
           role = excluded.role, position = excluded.position, siteLatitude = excluded.siteLatitude,
           siteLongitude = excluded.siteLongitude, siteRadiusM = excluded.siteRadiusM, stagesJson = excluded.stagesJson,
           firm = excluded.firm, materialsJson = excluded.materialsJson`,
        [
          p.id,
          p.name,
          p.address,
          p.role,
          position,
          p.site?.latitude ?? null,
          p.site?.longitude ?? null,
          p.site?.radiusM ?? null,
          JSON.stringify(p.stages ?? []),
          p.firm ?? null,
          JSON.stringify(p.materials ?? []),
        ],
      );
    }
  });
  return orphanedFiles;
}

// After a stage change on the server, show it at once instead of waiting for a sync.
export async function setLocalStages(db: Db, projectId: string, stages: Stage[]) {
  await db.run("UPDATE projects SET stagesJson = ? WHERE id = ?", [JSON.stringify(stages), projectId]);
  notifyLocalChange();
}

// After a materials change on the server, show it at once instead of waiting for a sync.
export async function setLocalMaterials(db: Db, projectId: string, materials: Material[]) {
  await db.run("UPDATE projects SET materialsJson = ? WHERE id = ?", [JSON.stringify(materials), projectId]);
  notifyLocalChange();
}

// ---- Entries ---------------------------------------------------------------------

export type EntryView = EntryRow & { photos: PhotoRow[] };

export async function listEntries(db: Db, projectId: string): Promise<EntryView[]> {
  const entries = await db.all<EntryRow>(
    "SELECT * FROM entries WHERE projectId = ? AND deleted = 0 ORDER BY date DESC, recordedAt DESC",
    [projectId],
  );
  const photos = await db.all<PhotoRow>(
    "SELECT * FROM photos WHERE entryId IN (SELECT id FROM entries WHERE projectId = ?) ORDER BY position",
    [projectId],
  );
  return entries.map((e) => ({ ...e, photos: photos.filter((p) => p.entryId === e.id) }));
}

export async function getEntry(db: Db, id: string): Promise<EntryView | null> {
  const entry = await db.first<EntryRow>("SELECT * FROM entries WHERE id = ?", [id]);
  if (!entry) return null;
  const photos = await db.all<PhotoRow>("SELECT * FROM photos WHERE entryId = ? ORDER BY position", [id]);
  return { ...entry, photos };
}

export type Draft = {
  id: string;
  projectId: string;
  date: string;
  note: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  mockedLocation: boolean;
  stageId: string | null;
  recordedAt: string;
  author: { id: string; name: string };
  // Materials delivered; empty for none.
  materials: MaterialLine[];
};

// Saves a new or edited entry on the phone and queues it for upload. Works offline.
export async function saveEntry(db: Db, draft: Draft, newPhotos: { id: string; localUri: string }[] = []) {
  await db.transaction(async (tx) => {
    const existing = await tx.first<EntryRow>("SELECT * FROM entries WHERE id = ?", [draft.id]);
    if (existing) {
      // An edit made while a conflict is shown would be ambiguous; resolve it first.
      if (existing.status === "conflict") throw new Error("Resolve the conflict on this entry first.");
      await tx.run(
        `UPDATE entries SET date = ?, note = ?, stageId = ?, latitude = ?, longitude = ?, accuracyM = ?,
           materialsJson = ?, localRev = localRev + 1, status = 'pending', error = NULL WHERE id = ?`,
        [
          draft.date,
          draft.note,
          draft.stageId,
          draft.latitude,
          draft.longitude,
          draft.accuracyM,
          JSON.stringify(draft.materials),
          draft.id,
        ],
      );
    } else {
      await tx.run(
        `INSERT INTO entries (id, projectId, date, note, stageId, latitude, longitude, accuracyM, mockedLocation,
           recordedAt, authorId, authorName, materialsJson, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
        [
          draft.id,
          draft.projectId,
          draft.date,
          draft.note,
          draft.stageId,
          draft.latitude,
          draft.longitude,
          draft.accuracyM,
          draft.mockedLocation ? 1 : 0,
          draft.recordedAt,
          draft.author.id,
          draft.author.name,
          JSON.stringify(draft.materials),
        ],
      );
    }
    await enqueue(tx, "saveEntry", draft.id, draft.projectId);

    const count = await tx.first<{ n: number }>("SELECT COUNT(*) AS n FROM photos WHERE entryId = ?", [draft.id]);
    for (const [i, photo] of newPhotos.entries()) {
      await tx.run("INSERT INTO photos (id, entryId, localUri, uploaded, position) VALUES (?, ?, ?, 0, ?)", [
        photo.id,
        draft.id,
        photo.localUri,
        (count?.n ?? 0) + i,
      ]);
      await enqueue(tx, "uploadPhoto", draft.id, draft.projectId, photo.id);
    }
  });
  notifyLocalChange();
}

// Deletes an entry. One the server never saw just disappears; otherwise it's hidden
// now and the deletion is queued. Returns local photo files the caller can delete.
export async function deleteEntry(db: Db, id: string): Promise<string[]> {
  let files: string[] = [];
  await db.transaction(async (tx) => {
    const entry = await tx.first<EntryRow>("SELECT * FROM entries WHERE id = ?", [id]);
    if (!entry) return;
    files = await localFiles(tx, id);
    // Queued uploads for it are pointless now.
    await tx.run("DELETE FROM outbox WHERE entryId = ?", [id]);
    if (entry.serverVersion === null) {
      await removeEntry(tx, id);
    } else {
      await tx.run("UPDATE entries SET deleted = 1, status = 'pending', error = NULL, conflictJson = NULL WHERE id = ?", [id]);
      await tx.run("DELETE FROM photos WHERE entryId = ?", [id]);
      await enqueue(tx, "deleteEntry", id, entry.projectId);
    }
  });
  notifyLocalChange();
  return files;
}

// Conflict: send my version again, this time on top of the server's current version.
// If the server deleted the entry (it won't accept edits to deleted entries), my version
// is saved as a new entry instead, with new ids for it and its photos.
export async function keepMine(db: Db, id: string, newId: () => string) {
  await db.transaction(async (tx) => {
    const entry = await tx.first<EntryRow>("SELECT * FROM entries WHERE id = ?", [id]);
    if (!entry || entry.status !== "conflict" || !entry.conflictJson) return;
    const server = JSON.parse(entry.conflictJson) as ServerEntry;
    if (!server.deletedAt) {
      await tx.run(
        "UPDATE entries SET serverVersion = ?, status = 'pending', conflictJson = NULL, localRev = localRev + 1 WHERE id = ?",
        [server.version, id],
      );
      await enqueue(tx, "saveEntry", id, entry.projectId);
      // Photo uploads waiting behind the conflict are still queued and go next.
      return;
    }
    const copyId = newId();
    await tx.run(
      `INSERT INTO entries (id, projectId, date, note, stageId, latitude, longitude, accuracyM, mockedLocation,
         recordedAt, authorId, authorName, materialsJson, status)
       SELECT ?, projectId, date, note, stageId, latitude, longitude, accuracyM, mockedLocation, recordedAt,
         authorId, authorName, materialsJson, 'pending'
       FROM entries WHERE id = ?`,
      [copyId, id],
    );
    await enqueue(tx, "saveEntry", copyId, entry.projectId);
    // Photos taken on this phone move to the copy. Photos we only know from the server
    // went with the deleted entry.
    const photos = await tx.all<PhotoRow>(
      "SELECT * FROM photos WHERE entryId = ? AND localUri IS NOT NULL ORDER BY position",
      [id],
    );
    for (const [position, photo] of photos.entries()) {
      const photoId = newId();
      await tx.run("INSERT INTO photos (id, entryId, localUri, uploaded, position) VALUES (?, ?, ?, 0, ?)", [
        photoId,
        copyId,
        photo.localUri,
        position,
      ]);
      await enqueue(tx, "uploadPhoto", copyId, entry.projectId, photoId);
    }
    await tx.run("DELETE FROM outbox WHERE entryId = ?", [id]);
    await removeEntry(tx, id);
  });
  notifyLocalChange();
}

// Conflict: drop my change and take the server's version. Returns local photo files
// that are no longer needed.
export async function takeTheirs(db: Db, id: string): Promise<string[]> {
  let files: string[] = [];
  await db.transaction(async (tx) => {
    const entry = await tx.first<EntryRow>("SELECT * FROM entries WHERE id = ?", [id]);
    if (!entry?.conflictJson) return;
    const server = JSON.parse(entry.conflictJson) as ServerEntry;
    if (server.deletedAt) {
      files = await localFiles(tx, id);
      await tx.run("DELETE FROM outbox WHERE entryId = ?", [id]);
      await removeEntry(tx, id);
      return;
    }
    await tx.run("DELETE FROM outbox WHERE entryId = ? AND kind = 'saveEntry'", [id]);
    await writeServerFields(tx, server);
    await tx.run("UPDATE entries SET conflictJson = NULL, status = 'synced' WHERE id = ?", [id]);
    await refreshStatus(tx, id);
  });
  notifyLocalChange();
  return files;
}

// A change the server refused (status failed): try sending it again.
export async function retryFailed(db: Db, id: string) {
  await db.transaction(async (tx) => {
    const entry = await tx.first<EntryRow>("SELECT * FROM entries WHERE id = ? AND status = 'failed'", [id]);
    if (!entry) return;
    await tx.run("UPDATE entries SET status = 'pending', error = NULL WHERE id = ?", [id]);
    if (entry.deleted) await enqueue(tx, "deleteEntry", id, entry.projectId);
    else {
      // Queue the save, then its photos behind it (they need the entry on the server first).
      await tx.run("DELETE FROM outbox WHERE entryId = ?", [id]);
      await enqueue(tx, "saveEntry", id, entry.projectId);
      const photos = await tx.all<{ id: string }>(
        "SELECT id FROM photos WHERE entryId = ? AND uploaded = 0 ORDER BY position",
        [id],
      );
      for (const p of photos) await enqueue(tx, "uploadPhoto", id, entry.projectId, p.id);
    }
  });
  notifyLocalChange();
}

// A change the server refused: give up on it. An entry the server never had is removed;
// otherwise the server's copy is fetched again on the next sync.
export async function discardFailed(db: Db, id: string): Promise<string[]> {
  let files: string[] = [];
  await db.transaction(async (tx) => {
    const entry = await tx.first<EntryRow>("SELECT * FROM entries WHERE id = ? AND status = 'failed'", [id]);
    if (!entry) return;
    await tx.run("DELETE FROM outbox WHERE entryId = ?", [id]);
    if (entry.serverVersion === null) {
      files = await localFiles(tx, id);
      await removeEntry(tx, id);
    } else {
      files = await localFiles(tx, id, true);
      await tx.run("DELETE FROM photos WHERE entryId = ? AND uploaded = 0", [id]);
      await tx.run("UPDATE entries SET status = 'synced', error = NULL, deleted = 0 WHERE id = ?", [id]);
      // Re-read the whole project on the next pull, which restores the server's copy.
      await tx.run("UPDATE projects SET cursor = 0 WHERE id = ?", [entry.projectId]);
    }
  });
  notifyLocalChange();
  return files;
}

async function localFiles(tx: Db, entryId: string, notUploadedOnly = false): Promise<string[]> {
  const rows = await tx.all<{ localUri: string }>(
    `SELECT localUri FROM photos WHERE entryId = ? AND localUri IS NOT NULL${notUploadedOnly ? " AND uploaded = 0" : ""}`,
    [entryId],
  );
  return rows.map((r) => r.localUri);
}

export async function pendingChangeCount(db: Db): Promise<number> {
  const row = await db.first<{ n: number }>("SELECT COUNT(DISTINCT entryId) AS n FROM outbox");
  return row?.n ?? 0;
}

export async function needsAttentionCount(db: Db): Promise<number> {
  const row = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM entries WHERE status IN ('conflict', 'failed')");
  return row?.n ?? 0;
}

// ---- Used by the sync engine -------------------------------------------------------

export async function enqueue(tx: Db, kind: string, entryId: string, projectId: string, photoId: string | null = null) {
  // One queued save per entry is enough: it sends whatever the entry holds at send time.
  if (kind === "saveEntry") {
    const queued = await tx.first("SELECT seq FROM outbox WHERE kind = 'saveEntry' AND entryId = ?", [entryId]);
    if (queued) return;
  }
  await tx.run("INSERT INTO outbox (kind, entryId, photoId, projectId) VALUES (?, ?, ?, ?)", [
    kind,
    entryId,
    photoId,
    projectId,
  ]);
}

export async function removeEntry(tx: Db, id: string) {
  await tx.run("DELETE FROM photos WHERE entryId = ?", [id]);
  await tx.run("DELETE FROM entries WHERE id = ?", [id]);
}

// Copies the server's fields into the local row.
export async function writeServerFields(tx: Db, e: ServerEntry) {
  await tx.run(
    `INSERT INTO entries (id, projectId, date, note, stageId, latitude, longitude, accuracyM, mockedLocation,
       recordedAt, receivedAt, authorId, authorName, serverVersion, materialsJson, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
     ON CONFLICT (id) DO UPDATE SET date = excluded.date, note = excluded.note, stageId = excluded.stageId,
       materialsJson = excluded.materialsJson,
       latitude = excluded.latitude, longitude = excluded.longitude, accuracyM = excluded.accuracyM,
       mockedLocation = excluded.mockedLocation, recordedAt = excluded.recordedAt,
       receivedAt = excluded.receivedAt, authorId = excluded.authorId, authorName = excluded.authorName,
       serverVersion = excluded.serverVersion, error = NULL`,
    [
      e.id,
      e.projectId,
      e.date,
      e.note,
      e.stageId ?? null,
      e.latitude,
      e.longitude,
      e.accuracyM,
      e.mockedLocation ? 1 : 0,
      e.recordedAt,
      e.createdAt,
      e.author.id,
      e.author.name,
      e.version,
      e.materials ? JSON.stringify(e.materials) : null,
    ],
  );
}

// pending while anything is queued for the entry; otherwise synced. Conflicts and
// failures stay until the user acts.
export async function refreshStatus(tx: Db, entryId: string) {
  const entry = await tx.first<{ status: EntryStatus; conflictJson: string | null }>(
    "SELECT status, conflictJson FROM entries WHERE id = ?",
    [entryId],
  );
  if (!entry || entry.conflictJson) return;
  const queued = await tx.first("SELECT seq FROM outbox WHERE entryId = ?", [entryId]);
  if (queued) await tx.run("UPDATE entries SET status = 'pending' WHERE id = ? AND status != 'failed'", [entryId]);
  else if (entry.status !== "failed") await tx.run("UPDATE entries SET status = 'synced' WHERE id = ?", [entryId]);
}
