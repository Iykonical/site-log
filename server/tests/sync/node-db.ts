import { DatabaseSync } from "node:sqlite";
import { createLock, type Db, type Param } from "../../../app/src/sync/db.ts";

// The app's Db interface on Node's built-in SQLite, so the sync engine's real SQL runs
// in tests. Mirrors app/src/sync/expo-db.ts.
export function openNodeDb(): Db {
  const raw = new DatabaseSync(":memory:");
  const withLock = createLock();

  const direct: Db = {
    exec: async (sql) => void raw.exec(sql),
    run: async (sql, params: Param[] = []) => void raw.prepare(sql).run(...params),
    all: async <T>(sql: string, params: Param[] = []) => raw.prepare(sql).all(...params) as T[],
    first: async <T>(sql: string, params: Param[] = []) => (raw.prepare(sql).get(...params) as T | undefined) ?? null,
    transaction: async (fn) => fn(direct),
  };

  return {
    exec: (sql) => withLock(() => direct.exec(sql)),
    run: (sql, params) => withLock(() => direct.run(sql, params)),
    all: (sql, params) => withLock(() => direct.all(sql, params)),
    first: (sql, params) => withLock(() => direct.first(sql, params)),
    transaction: (fn) =>
      withLock(async () => {
        raw.exec("BEGIN");
        try {
          await fn(direct);
          raw.exec("COMMIT");
        } catch (err) {
          raw.exec("ROLLBACK");
          throw err;
        }
      }),
  };
}
