// The small database interface the sync code uses. On the phone it's backed by
// expo-sqlite (expo-db.ts); in tests by Node's built-in SQLite (tests/node-db.ts).
// Both run the same SQL, so tests exercise the real queries.
export type Param = string | number | null;

export interface Db {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: Param[]): Promise<void>;
  all<T>(sql: string, params?: Param[]): Promise<T[]>;
  first<T>(sql: string, params?: Param[]): Promise<T | null>;
  // Runs fn atomically. Use only the `tx` handle inside: other work waits until it ends.
  transaction(fn: (tx: Db) => Promise<void>): Promise<void>;
}

// A promise-chain lock, shared by both Db implementations: one transaction (or
// statement) at a time, so a background sync and a save from the UI can't interleave.
export function createLock() {
  let tail: Promise<unknown> = Promise.resolve();
  return function withLock<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(fn, fn);
    tail = result.catch(() => {});
    return result;
  };
}

// Each step upgrades the database by one version. Phones already installed run only
// the steps after their current version; a fresh install runs them all.
const MIGRATIONS: string[] = [
  // 1: the original schema
  `
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      role TEXT NOT NULL,
      position INTEGER NOT NULL,
      cursor INTEGER NOT NULL DEFAULT 0       -- change feed position already pulled
    );
    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL,
      date TEXT NOT NULL,
      note TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      accuracyM REAL,
      recordedAt TEXT NOT NULL,
      authorId TEXT NOT NULL,
      authorName TEXT NOT NULL,
      serverVersion INTEGER,                  -- NULL: not on the server yet
      localRev INTEGER NOT NULL DEFAULT 0,    -- bumped on every local edit
      deleted INTEGER NOT NULL DEFAULT 0,     -- deleted here, server not told yet
      status TEXT NOT NULL DEFAULT 'synced',  -- synced | pending | conflict | failed
      error TEXT,
      conflictJson TEXT                       -- the server's copy, when status = conflict
    );
    CREATE INDEX IF NOT EXISTS entries_by_project ON entries (projectId, date);
    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      entryId TEXT NOT NULL,
      localUri TEXT,                          -- file on this phone, if we have one
      uploaded INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS photos_by_entry ON photos (entryId);
    -- Changes waiting to be sent, oldest first. Items name what to send, not the data:
    -- the latest state is read at send time, so several edits go out as one request.
    CREATE TABLE IF NOT EXISTS outbox (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,                     -- saveEntry | uploadPhoto | deleteEntry
      entryId TEXT NOT NULL,
      photoId TEXT,
      projectId TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      lastError TEXT
    );`,
  // 2: evidence checks. The site location comes from the server; receivedAt is when
  // the server first got the entry (NULL until it has).
  `
    ALTER TABLE projects ADD COLUMN siteLatitude REAL;
    ALTER TABLE projects ADD COLUMN siteLongitude REAL;
    ALTER TABLE projects ADD COLUMN siteRadiusM INTEGER;
    ALTER TABLE entries ADD COLUMN mockedLocation INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE entries ADD COLUMN receivedAt TEXT;`,
  // 3: building stages. A project's stages are small and always read together, so they
  // are kept as JSON on the project row.
  `
    ALTER TABLE projects ADD COLUMN stagesJson TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE entries ADD COLUMN stageId TEXT;`,
  // 4: the firm a project belongs to (its name), shown on the projects screen.
  `
    ALTER TABLE projects ADD COLUMN firm TEXT;`,
  // 5: materials. The project's list comes from the server like its stages; an entry's
  // deliveries are [{ materialId, quantity }] (NULL: from before materials existed).
  `
    ALTER TABLE projects ADD COLUMN materialsJson TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE entries ADD COLUMN materialsJson TEXT;`,
];

// `target` is for tests that need a phone stuck on an older version.
export async function migrate(db: Db, target = MIGRATIONS.length): Promise<void> {
  const row = await db.first<{ user_version: number }>("PRAGMA user_version");
  const current = row?.user_version ?? 0;
  for (let version = current + 1; version <= target; version++) {
    // Each step and its version number change in one transaction: a failed step leaves neither.
    await db.transaction((tx) => tx.exec(`${MIGRATIONS[version - 1]}\n    PRAGMA user_version = ${version};`));
  }
}
