import { api, isOffline } from "./lib/api";
import { setLocalStages } from "./sync/store";
import type { Db } from "./sync/db";
import { requestSync } from "./sync/sync-service";
import type { Stage } from "./sync/types";

// Stage changes go straight to the server (they need a connection), then the phone
// shows the server's new stage list at once.
export async function changeStages(
  db: Db,
  projectId: string,
  path: string,
  options: { method: "POST" | "PATCH" | "DELETE"; body?: unknown },
) {
  const { stages } = await api<{ stages: Stage[] }>(
    `/projects/${projectId}/stages${path}`,
    options,
  );
  await setLocalStages(db, projectId, stages);
  void requestSync();
}

export const stageError = (err: unknown) =>
  isOffline(err)
    ? "Changing stages needs a connection."
    : err instanceof Error
      ? err.message
      : "Something went wrong.";
