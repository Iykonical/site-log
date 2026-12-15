import * as SQLite from "expo-sqlite";
import { createLock, migrate, type Db, type Param } from "./db.ts";

// The app's database on expo-sqlite. One connection; every statement and transaction
// goes through one lock so a background sync and a save from the UI never interleave
// (expo-sqlite's own transactions don't isolate concurrent work on one connection).
// Mirrors server/tests/sync/node-db.ts, which the sync tests use.
let opening: Promise<Db> | null = null;

export function openLocalDb(): Promise<Db> {
  opening ??= (async () => {
    const raw = await SQLite.openDatabaseAsync("sitelog.db");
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
