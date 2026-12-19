import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { ActivityIndicator, Platform } from "react-native";
import { useUser } from "../auth";
import { Banner, Centered, colors } from "../ui";
import type { Db } from "./db.ts";
import { OpenInAnotherTabError, openLocalDb } from "./expo-db";
import { deleteAllPhotoFiles } from "./photo-files";
import { claimForUser, onLocalChange } from "./store.ts";
import { startSync, stopSync, syncStatus } from "./sync-service";

const DbContext = createContext<Db | null>(null);

// Opens the phone's database for the signed-in user and runs sync while mounted.
export function LocalDataProvider({ children }: { children: ReactNode }) {
  const user = useUser();
  const [db, setDb] = useState<Db | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const database = await openLocalDb();
      const { wiped } = await claimForUser(database, user.id);
      if (wiped) deleteAllPhotoFiles();
      if (cancelled) return;
      setDb(database);
      startSync(database);
    })().catch((err: unknown) =>
      setError(
        err instanceof OpenInAnotherTabError
          ? err.message
          : `Couldn't open the data ${Platform.OS === "web" ? "in this browser" : "on this phone"}: ${String(err)}`,
      ),
    );
    return () => {
      cancelled = true;
      stopSync();
    };
  }, [user.id]);

  if (error) {
    return (
      <Centered>
        <Banner>{error}</Banner>
      </Centered>
    );
  }
  if (!db) {
    return (
      <Centered>
        <ActivityIndicator color={colors.accent} />
      </Centered>
    );
  }
  return <DbContext.Provider value={db}>{children}</DbContext.Provider>;
}

export function useDb(): Db {
  const db = useContext(DbContext);
  if (!db) throw new Error("useDb must be used inside LocalDataProvider");
  return db;
}

// Reads from the phone's database and reads again whenever local data changes.
export function useLocalQuery<T>(read: (db: Db) => Promise<T>, deps: unknown[]): T | undefined {
  const db = useDb();
  const [data, setData] = useState<T>();
  useEffect(() => {
    let alive = true;
    let version = 0;
    const load = () => {
      const mine = ++version;
      read(db).then(
        (result) => {
          if (alive && mine === version) setData(result);
        },
        () => {},
      );
    };
    load();
    const unsubscribe = onLocalChange(load);
    return () => {
      alive = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` is recreated each render; deps say when it changes
  }, [db, ...deps]);
  return data;
}

export function useSyncStatus() {
  return useSyncExternalStore(syncStatus.subscribe, syncStatus.get);
}
