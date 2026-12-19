import NetInfo from "@react-native-community/netinfo";
import { AppState, Platform } from "react-native";
import { api, ApiError } from "../lib/api";
import { API_URL } from "../lib/config";
import { uploadPhoto } from "../lib/upload";
import type { Db } from "./db.ts";
import { syncOnce, type Transport } from "./engine.ts";
import { deletePhotoFiles, photoFileExists } from "./photo-files";
import { needsAttentionCount, onLocalChange, pendingChangeCount } from "./store.ts";

// In a browser NetInfo checks the connection by requesting "/" and wants a 200; the
// API has nothing there, so point it at the health check instead.
if (Platform.OS === "web") NetInfo.configure({ reachabilityUrl: `${API_URL}/api/health` });

// Runs the sync engine in the background: at start, after saves (requestSync), when
// the connection comes back, when the app returns to the foreground, every minute
// while open, and with growing delays after failures.

export type SyncStatus = {
  state: "idle" | "syncing" | "offline" | "error";
  lastSyncedAt: number | null;
  error: string | null;
  pending: number; // entries with changes not yet on the server
  attention: number; // entries with a conflict or a refused change
};

const transport: Transport = {
  request: (path, options) => api(path, options),
  uploadPhoto: async (entryId, photoId, localUri) => {
    // A photo file that vanished can never upload; report it instead of retrying forever.
    if (!photoFileExists(localUri)) throw new ApiError(410, "The photo file is missing from this phone.");
    await uploadPhoto(entryId, photoId, localUri);
  },
  deleteFiles: deletePhotoFiles,
};

const PERIOD_MS = 60_000;
const backoffMs = (failures: number) => Math.min(5_000 * 2 ** (failures - 1), 5 * 60_000);

let db: Db | null = null;
let status: SyncStatus = { state: "idle", lastSyncedAt: null, error: null, pending: 0, attention: 0 };
const listeners = new Set<() => void>();
let running: Promise<void> | null = null;
let again = false;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let stopFns: (() => void)[] = [];

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  for (const l of listeners) l();
}

export const syncStatus = {
  get: () => status,
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

async function refreshCounts() {
  if (!db) return;
  const current = db;
  const [pending, attention] = await Promise.all([pendingChangeCount(current), needsAttentionCount(current)]);
  if (db === current) setStatus({ pending, attention });
}

// Starts a sync, or if one is running, makes it go round once more when it ends.
// Resolves when the sync this call asked for has finished.
export function requestSync(): Promise<void> {
  if (!db) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      const current: Db | null = db;
      if (!current) break;
      setStatus({ state: "syncing" });
      const result = await syncOnce(current, transport);
      if (db !== current) break; // stopped (signed out) meanwhile
      if (!result.stoppedBy) {
        failures = 0;
        setStatus({ state: "idle", lastSyncedAt: Date.now(), error: null });
      } else {
        failures++;
        setStatus({ state: result.stoppedBy, error: result.error ?? null });
        retryTimer = setTimeout(() => void requestSync(), backoffMs(failures));
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

export function startSync(database: Db) {
  stopSync();
  db = database;
  status = { state: "idle", lastSyncedAt: null, error: null, pending: 0, attention: 0 };
  void refreshCounts();

  let wasOffline = false;
  const interval = setInterval(() => {
    if (AppState.currentState === "active") void requestSync();
  }, PERIOD_MS);
  const net = NetInfo.addEventListener((s) => {
    const online = s.isConnected === true && s.isInternetReachable !== false;
    if (online && wasOffline) void requestSync();
    wasOffline = !online;
  });
  const app = AppState.addEventListener("change", (s) => {
    if (s === "active") void requestSync();
  });
  const local = onLocalChange(() => void refreshCounts());
  stopFns = [() => clearInterval(interval), net, () => app.remove(), local];
  void requestSync();
}

export function stopSync() {
  for (const fn of stopFns) fn();
  stopFns = [];
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  db = null;
  failures = 0;
}
