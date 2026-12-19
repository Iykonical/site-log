import * as SQLite from "expo-sqlite";
import { Platform } from "react-native";
import { createLock, migrate, type Db, type Param } from "./db.ts";

// The app's database on expo-sqlite. One connection; every statement and transaction
// goes through one lock so a background sync and a save from the UI never interleave
// (expo-sqlite's own transactions don't isolate concurrent work on one connection).
// Mirrors server/tests/sync/node-db.ts, which the sync tests use.
let opening: Promise<Db> | null = null;

// In a browser the database is one file that only one tab can hold open.
export class OpenInAnotherTabError extends Error {
  constructor() {
    super("Site Log is open in another tab. Close that tab, then reload this one.");
  }
}

type LockManager = {
  request(name: string, options: { ifAvailable: boolean }, callback: (lock: object | null) => Promise<void> | void): Promise<unknown>;
};

// Web only: claims the database for this tab until the page closes. A second tab finds
// the claim taken and says so, instead of failing on the locked file.
function claimTab(): Promise<void> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (Platform.OS !== "web" || !locks) return Promise.resolve();
  return new Promise((resolve, reject) => {
    void locks.request("site-log-database", { ifAvailable: true }, (lock) => {
      if (!lock) return reject(new OpenInAnotherTabError());
      resolve();
      return new Promise<void>(() => {}); // held for the page's lifetime
    });
  });
}

// After a reload the old page can take a moment to let go of the file: retry briefly.
async function openRaw(): Promise<SQLite.SQLiteDatabase> {
  for (let attempt = 1; ; attempt++) {
    try {
      const raw = await SQLite.openDatabaseAsync("sitelog.db");
      await raw.getFirstAsync("SELECT 1");
      return raw;
    } catch (err) {
      const busy = Platform.OS === "web" && /Access Handle/i.test(String(err));
      if (!busy || attempt >= 12) throw busy ? new OpenInAnotherTabError() : err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

export function openLocalDb(): Promise<Db> {
  opening ??= (async () => {
    await claimTab();
    const raw = await openRaw();
    const withLock = createLock();
    const direct: Db = {
      exec: (sql) => raw.execAsync(sql),
      run: async (sql, params: Param[] = []) => void (await raw.runAsync(sql, params)),
      all: <T,>(sql: string, params: Param[] = []) => raw.getAllAsync<T>(sql, params),
      first: async <T,>(sql: string, params: Param[] = []) => (await raw.getFirstAsync<T>(sql, params)) ?? null,
      transaction: (fn) => fn(direct),
    };
    const db: Db = {
      exec: (sql) => withLock(() => direct.exec(sql)),
      run: (sql, params) => withLock(() => direct.run(sql, params)),
      all: (sql, params) => withLock(() => direct.all(sql, params)),
      first: (sql, params) => withLock(() => direct.first(sql, params)),
      transaction: (fn) =>
        withLock(async () => {
          await raw.execAsync("BEGIN");
          try {
            await fn(direct);
            await raw.execAsync("COMMIT");
          } catch (err) {
            await raw.execAsync("ROLLBACK");
            throw err;
          }
        }),
    };
    await migrate(db);
    return db;
  })();
  return opening;
}
